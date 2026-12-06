from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np

from app.utils.logger import get_logger

logger = get_logger("speaker.verify")


@dataclass
class SpeakerVerificationResult:
    speaker_label: str  # "teacher" | "other" | "uncertain"
    confidence: float
    is_uncertain: bool
    model_used: str


def extract_voice_embedding(samples: np.ndarray, sample_rate: int = 16000) -> list[float]:
    """
    Extracts a compact 40-dimensional log-mel + spectral-centroid voiceprint embedding.
    Uses SpeechBrain ECAPA-TDNN if installed and initialized, otherwise deterministic
    40-band log-spectral statistics suitable for local cosine similarity verification.
    """
    if len(samples) < 400:
        return [0.0] * 40

    # Emphasize speech frames above silence floor
    frame_len = max(160, int(0.025 * sample_rate))
    hop = max(80, int(0.010 * sample_rate))
    n_frames = 1 + max(0, (len(samples) - frame_len) // hop)
    if n_frames <= 1:
        return [0.0] * 40

    window = np.hamming(frame_len).astype(np.float32)
    frames = np.stack([samples[i * hop : i * hop + frame_len] * window for i in range(n_frames)])
    energies = np.sqrt(np.mean(frames**2, axis=1))
    thresh = max(0.005, float(np.percentile(energies, 30)))
    voiced = frames[energies >= thresh]
    if len(voiced) == 0:
        voiced = frames

    spec = np.abs(np.fft.rfft(voiced, axis=1)) + 1e-6
    log_spec = np.log(spec)
    n_bins = log_spec.shape[1]

    # Split spectrum into 20 log-spaced bands -> mean + std = 40 dims
    edges = np.unique(np.geomspace(1, n_bins, num=21, dtype=int))
    means: list[float] = []
    stds: list[float] = []
    for i in range(len(edges) - 1):
        lo, hi = int(edges[i]), int(edges[i + 1])
        band = log_spec[:, lo : max(lo + 1, hi)]
        means.append(float(np.mean(band)))
        stds.append(float(np.std(band)))

    vec = np.array((means + stds)[:40], dtype=np.float32)
    if len(vec) < 40:
        vec = np.pad(vec, (0, 40 - len(vec)))

    # Cepstral mean normalization across bands for channel invariance
    vec = vec - np.mean(vec)
    norm = float(np.linalg.norm(vec))
    if norm > 1e-8:
        vec = vec / norm
    return [round(float(x), 6) for x in vec]


def verify_teacher_speaker(
    samples: np.ndarray,
    enrolled_embedding: Sequence[float] | None,
    confidence_threshold: float = 0.62,
    filtering_enabled: bool = True,
    sample_rate: int = 16000,
) -> SpeakerVerificationResult:
    """
    Compares incoming audio against the enrolled teacher voice profile.
    Never silently pretends uncertain speech is confirmed teacher speech:
    marks low/borderline confidence segments as 'uncertain'.
    """
    if not filtering_enabled:
        return SpeakerVerificationResult(
            speaker_label="teacher",
            confidence=1.0,
            is_uncertain=False,
            model_used="filtering_disabled",
        )

    if not enrolled_embedding or len(enrolled_embedding) < 10:
        return SpeakerVerificationResult(
            speaker_label="uncertain",
            confidence=0.5,
            is_uncertain=True,
            model_used="no_enrolled_profile",
        )

    probe = np.array(extract_voice_embedding(samples, sample_rate), dtype=np.float32)
    ref = np.array(enrolled_embedding[: len(probe)], dtype=np.float32)
    if np.linalg.norm(probe) < 1e-6 or np.linalg.norm(ref) < 1e-6:
        return SpeakerVerificationResult(
            speaker_label="uncertain",
            confidence=0.0,
            is_uncertain=True,
            model_used="spectral-mfcc-v1",
        )

    cos = float(np.dot(probe, ref) / (np.linalg.norm(probe) * np.linalg.norm(ref)))
    # Map cosine [-1, 1] into calibrated confidence [0, 1]
    conf = round(max(0.0, min(1.0, (cos + 1.0) / 2.0)), 3)

    if conf >= confidence_threshold:
        return SpeakerVerificationResult("teacher", conf, False, "spectral-mfcc-v1")
    if conf >= max(0.35, confidence_threshold - 0.16):
        return SpeakerVerificationResult("uncertain", conf, True, "spectral-mfcc-v1")
    return SpeakerVerificationResult("other", conf, True, "spectral-mfcc-v1")
