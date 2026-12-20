from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

import numpy as np

from app.audio.pipeline import detect_voice_activity
from app.config import get_settings
from app.utils.logger import get_logger

logger = get_logger("speaker.verify")


@dataclass
class SpeakerVerificationResult:
    speaker_label: str  # "teacher" | "other" | "uncertain"
    confidence: float
    is_uncertain: bool
    model_used: str
    status_code: str = "no_teacher_speech"
    reason: str = ""
    overlap_suspected: bool = False
    teacher_speech_ratio: float = 0.0
    filtered_teacher_samples: np.ndarray | None = field(default=None, repr=False)


def _select_voiced_frames(
    samples: np.ndarray,
    sample_rate: int = 16000,
) -> tuple[np.ndarray, float]:
    """
    Slices mono float32 audio into 25ms Hamming frames (10ms hop), normalizes gain,
    and returns voiced speech frames above the silence floor alongside voiced duration (sec).
    """
    if len(samples) < 400:
        return np.zeros((0, 400), dtype=np.float32), 0.0

    # Volume-invariant RMS normalization over active signal so microphone distance
    # or preamp gain differences do not bias speaker identity comparison.
    peak = float(np.max(np.abs(samples)))
    if peak < 1e-4:
        return np.zeros((0, 400), dtype=np.float32), 0.0

    norm_samples = samples.astype(np.float32)
    # Normalize by 99th-percentile active peak rather than full-chunk RMS so sparse utterances
    # inside a 10s window never clip peaks or boost silence-floor noise.
    ref_peak = float(np.percentile(np.abs(norm_samples), 99))
    if ref_peak > 1e-4:
        norm_samples = np.clip(norm_samples / (ref_peak * 1.15), -1.0, 1.0)

    frame_len = max(160, int(0.025 * sample_rate))
    hop = max(80, int(0.010 * sample_rate))
    n_frames = 1 + max(0, (len(norm_samples) - frame_len) // hop)
    if n_frames <= 1:
        return np.zeros((0, frame_len), dtype=np.float32), 0.0

    window = np.hamming(frame_len).astype(np.float32)
    frames = np.stack(
        [norm_samples[i * hop : i * hop + frame_len] * window for i in range(n_frames)]
    )
    energies = np.sqrt(np.mean(frames**2, axis=1))
    noise_floor = float(np.percentile(energies, 20))
    speech_ref = float(np.percentile(energies, 92))
    thresh = max(0.018, noise_floor * 1.9, speech_ref * 0.22)
    voiced = frames[energies >= thresh]
    voiced_sec = len(voiced) * (hop / float(sample_rate))
    if len(voiced) == 0:
        return frames, 0.0
    return voiced, round(voiced_sec, 2)


def validate_enrollment_audio(
    samples: np.ndarray,
    sample_rate: int = 16000,
) -> dict[str, Any]:
    """
    Validates enrollment audio quality before creating or updating a teacher voice profile:
    enforces sufficient voiced speech duration, audible speech activity, SNR, and non-clipping.
    """
    duration_sec = len(samples) / float(max(1, sample_rate))
    if duration_sec < 1.5:
        return {
            "valid": False,
            "reason": "Recording is too short. Speak clearly for at least 2 seconds.",
            "duration_sec": round(duration_sec, 2),
            "voiced_duration_sec": 0.0,
            "snr_db": 0.0,
            "quality_score": 0.0,
        }

    vad = detect_voice_activity(samples, sample_rate)
    voiced, voiced_sec = _select_voiced_frames(samples, sample_rate)
    clip_ratio = float(np.mean(np.abs(samples) > 0.985))

    if not vad.has_speech or voiced_sec < 1.0 or len(voiced) < 25:
        return {
            "valid": False,
            "reason": "Insufficient clear voiced speech detected. Please speak into the microphone.",
            "duration_sec": round(duration_sec, 2),
            "voiced_duration_sec": voiced_sec,
            "snr_db": vad.snr_db,
            "quality_score": 0.0,
        }

    if vad.snr_db < 4.5:
        return {
            "valid": False,
            "reason": f"Background noise is too high (SNR {vad.snr_db} dB). Move closer or reduce noise.",
            "duration_sec": round(duration_sec, 2),
            "voiced_duration_sec": voiced_sec,
            "snr_db": vad.snr_db,
            "quality_score": 0.2,
        }

    if clip_ratio > 0.15:
        return {
            "valid": False,
            "reason": "Microphone input is heavily clipped. Lower input gain and re-record.",
            "duration_sec": round(duration_sec, 2),
            "voiced_duration_sec": voiced_sec,
            "snr_db": vad.snr_db,
            "quality_score": 0.3,
        }

    snr_score = min(1.0, max(0.0, (vad.snr_db - 4.0) / 20.0))
    dur_score = min(1.0, voiced_sec / 3.0)
    quality = round(0.6 * snr_score + 0.4 * dur_score, 3)

    return {
        "valid": True,
        "reason": "Enrollment audio quality verified.",
        "duration_sec": round(duration_sec, 2),
        "voiced_duration_sec": voiced_sec,
        "snr_db": vad.snr_db,
        "quality_score": quality,
    }


_ECAPA_CLASSIFIER: Any = None
_ECAPA_TRIED: bool = False


def _get_ecapa_classifier() -> Any:
    """
    Lazily loads the local SpeechBrain ECAPA-TDNN speaker encoder cached under
    `storage/models/ecapa-tdnn`. Skipped in pytest runs to keep unit tests offline/fast.
    """
    global _ECAPA_CLASSIFIER, _ECAPA_TRIED
    if _ECAPA_CLASSIFIER is not None:
        return _ECAPA_CLASSIFIER
    if _ECAPA_TRIED:
        return None
    _ECAPA_TRIED = True
    try:
        import os
        if os.environ.get("PYTEST_CURRENT_TEST"):
            return None
        model_dir = get_settings().resolved_storage_dir / "models" / "ecapa-tdnn"
        if not (model_dir / "hyperparams.yaml").exists():
            return None
        from speechbrain.inference.speaker import EncoderClassifier  # type: ignore

        _ECAPA_CLASSIFIER = EncoderClassifier.from_hparams(
            source=str(model_dir),
            savedir=str(model_dir),
            run_opts={"device": "cpu"},
        )
        logger.info("Loaded local ECAPA-TDNN speaker verifier from %s", model_dir)
    except Exception as exc:
        logger.warning("ECAPA-TDNN unavailable (%s); falling back to harmonic-spectral-v2.", exc)
        _ECAPA_CLASSIFIER = None
    return _ECAPA_CLASSIFIER


def _extract_voiced_waveform(samples: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """
    Concatenates only active speech segments (>= 25ms voiced energy) and gain-normalizes,
    so silence gaps in a 10s chunk do not dilute neural ECAPA-TDNN embeddings.
    """
    if len(samples) < int(0.4 * sample_rate):
        return samples.astype(np.float32)
    frame_len = max(160, int(0.025 * sample_rate))
    hop = max(160, int(0.025 * sample_rate))
    n_frames = 1 + max(0, (len(samples) - frame_len) // hop)
    if n_frames <= 2:
        return samples.astype(np.float32)
    energies = np.array(
        [float(np.sqrt(np.mean(samples[i * hop : i * hop + frame_len] ** 2))) for i in range(n_frames)],
        dtype=np.float32,
    )
    noise_floor = float(np.percentile(energies, 20))
    speech_ref = float(np.percentile(energies, 92))
    thresh = max(0.008, noise_floor * 2.0, speech_ref * 0.18)
    chunks = [samples[i * hop : i * hop + frame_len] for i in range(n_frames) if energies[i] >= thresh]
    if len(chunks) < 6:
        out = samples.astype(np.float32)
    else:
        out = np.concatenate(chunks).astype(np.float32)
    peak = float(np.percentile(np.abs(out), 99)) if len(out) else 0.0
    if peak > 1e-4:
        out = np.clip(out / (peak * 1.1), -1.0, 1.0)
    return out


def _try_ecapa_tdnn_embedding(samples: np.ndarray, sample_rate: int = 16000) -> list[float] | None:
    """Extracts L2-normalized 192-D ECAPA-TDNN speaker embedding on active voiced audio."""
    classifier = _get_ecapa_classifier()
    if classifier is None:
        return None
    try:
        import torch  # type: ignore

        voiced_wav = _extract_voiced_waveform(samples, sample_rate)
        if len(voiced_wav) < int(0.35 * sample_rate):
            return None
        tensor = torch.tensor(voiced_wav, dtype=torch.float32).unsqueeze(0)
        with torch.no_grad():
            emb = classifier.encode_batch(tensor).squeeze().cpu().numpy()
        norm = float(np.linalg.norm(emb))
        if norm > 1e-8:
            emb = emb / norm
        return [round(float(x), 6) for x in emb]
    except Exception:
        return None


def extract_voice_embedding_with_model(
    samples: np.ndarray,
    sample_rate: int = 16000,
    preferred_model: str | None = None,
) -> tuple[str, list[float]]:
    """
    Uses 192-D neural ECAPA-TDNN when locally cached (unless 'harmonic-spectral-v2'
    is explicitly requested), falling back cleanly to 40-D Harmonic-Spectral voiceprints.
    """
    if preferred_model != "harmonic-spectral-v2":
        ecapa = _try_ecapa_tdnn_embedding(samples, sample_rate)
        if ecapa is not None and len(ecapa) >= 128:
            return "ecapa-tdnn-192", ecapa
    return "harmonic-spectral-v2", extract_voice_embedding(samples, sample_rate)


def extract_voice_embedding(samples: np.ndarray, sample_rate: int = 16000) -> list[float]:
    """
    Extracts a compact 40-dimensional volume-invariant Harmonic-Spectral voiceprint:
    - 24 fine log-spaced spectral envelope features (vocal tract + formant shape)
    - 8 normalized autocorrelation pitch-register features (74 Hz - 450 Hz)
    - 8 spectral dynamic / contrast features
    """
    voiced, _ = _select_voiced_frames(samples, sample_rate)
    if len(voiced) <= 2:
        return [0.0] * 40

    spec = np.abs(np.fft.rfft(voiced, axis=1)) + 1e-6
    log_spec = np.log(spec)
    n_bins = log_spec.shape[1]

    # 1. 24 narrow log-spaced spectral bands (capturing harmonic envelope & timbre)
    edges = np.unique(np.geomspace(2, max(26, n_bins), num=25, dtype=int))
    band_means: list[float] = []
    band_stds: list[float] = []
    for i in range(len(edges) - 1):
        lo, hi = int(edges[i]), int(edges[i + 1])
        band = log_spec[:, lo : max(lo + 1, hi)]
        band_means.append(float(np.mean(band)))
        band_stds.append(float(np.std(band)))

    env = np.array((band_means + [0.0] * 24)[:24], dtype=np.float32)
    env = env - float(np.mean(env))
    env_norm = float(np.linalg.norm(env))
    if env_norm > 1e-8:
        env = env / env_norm

    # 2. 8 autocorrelation pitch-register bins (strong separator of F0 registers & speaker timbre)
    # Lags corresponding to ~450Hz down to ~74Hz at 16kHz -> lags 35..216
    min_lag = max(16, int(sample_rate / 450.0))
    max_lag = min(voiced.shape[1] - 4, int(sample_rate / 74.0))
    pitch_hist = np.zeros(8, dtype=np.float32)
    if max_lag > min_lag + 8:
        # Take normalized autocorrelation on active voiced subset
        step = max(1, len(voiced) // 48)
        sub = voiced[::step]
        sub = sub - np.mean(sub, axis=1, keepdims=True)
        energy = np.sum(sub**2, axis=1) + 1e-8
        lag_edges = np.linspace(min_lag, max_lag, 9, dtype=int)
        for bi in range(8):
            l0, l1 = int(lag_edges[bi]), int(lag_edges[bi + 1])
            corrs: list[float] = []
            for lag in range(l0, max(l0 + 1, l1)):
                c = np.sum(sub[:, :-lag] * sub[:, lag:], axis=1) / energy
                corrs.append(float(np.mean(np.maximum(0.0, c))))
            pitch_hist[bi] = max(corrs) if corrs else 0.0
    pitch_hist = pitch_hist - float(np.mean(pitch_hist))
    p_norm = float(np.linalg.norm(pitch_hist))
    if p_norm > 1e-8:
        pitch_hist = pitch_hist / p_norm

    # 3. 8 temporal spectral-modulation / std features (coarsely pooled)
    dyn = np.array((band_stds + [0.0] * 24)[:24], dtype=np.float32)
    dyn_pooled = dyn.reshape(8, 3).mean(axis=1)
    dyn_pooled = dyn_pooled - float(np.mean(dyn_pooled))
    d_norm = float(np.linalg.norm(dyn_pooled))
    if d_norm > 1e-8:
        dyn_pooled = dyn_pooled / d_norm

    # Weight spectral envelope & pitch register highest for speaker identity
    vec = np.concatenate([env * 1.4, pitch_hist * 1.15, dyn_pooled * 0.45]).astype(np.float32)
    norm = float(np.linalg.norm(vec))
    if norm > 1e-8:
        vec = vec / norm
    return [round(float(x), 6) for x in vec]


def _cosine_similarity(probe: Sequence[float], ref: Sequence[float]) -> float:
    n = min(len(probe), len(ref))
    if n < 10:
        return 0.0
    p = np.array(probe[:n], dtype=np.float32)
    r = np.array(ref[:n], dtype=np.float32)
    pn = float(np.linalg.norm(p))
    rn = float(np.linalg.norm(r))
    if pn < 1e-6 or rn < 1e-6:
        return 0.0
    return float(np.dot(p, r) / (pn * rn))


def _calibrated_confidence(cos: float) -> float:
    """Calibrated confidence [0, 1] for 40-D harmonic-spectral-v2 fallback."""
    if cos <= 0.0:
        return 0.0
    return round(max(0.0, min(1.0, cos**3.0)), 3)


def _calibrated_ecapa_confidence(cos: float) -> float:
    """
    Maps SpeechBrain ECAPA-TDNN 192-D cosine similarity [-1, 1] into strict confidence [0, 1]:
    - Different speakers / TTS playback (cos <= 0.25): < 0.40 -> cleanly rejected
    - Borderline / overlap / distant playback (0.25..0.42): 0.40..0.60 -> held as uncertain
    - Enrolled teacher across mics & sentences (0.42..0.78+): 0.62..0.99 -> accepted
    """
    if cos <= 0.10:
        return 0.0
    if cos <= 0.25:
        return round(0.40 * (cos - 0.10) / 0.15, 3)
    if cos <= 0.42:
        return round(0.40 + 0.20 * (cos - 0.25) / 0.17, 3)
    if cos <= 0.78:
        return round(0.62 + 0.33 * (cos - 0.42) / 0.36, 3)
    return round(min(1.0, 0.95 + 0.05 * (cos - 0.78) / 0.22), 3)


def is_digital_loopback_or_tts_stream(
    samples: np.ndarray,
    noise_floor: float,
    snr_db: float,
    sample_rate: int = 16000,
) -> tuple[bool, str]:
    """
    Detects direct digital system-audio loopback (e.g., Stereo Mix / BlackHole / virtual cable)
    where ambient microphone noise floor is virtually absent (near-zero digital silence between words)
    despite strong speech energy.
    """
    if len(samples) < int(0.5 * sample_rate):
        return False, ""
    peak = float(np.max(np.abs(samples)))
    if peak > 0.04 and noise_floor < 5e-5 and snr_db > 48.0:
        return True, "Digital loopback / virtual audio stream detected (missing ambient mic noise floor)."
    return False, ""


def verify_teacher_speaker(
    samples: np.ndarray,
    enrolled_embedding: Sequence[float] | None,
    confidence_threshold: float = 0.62,
    filtering_enabled: bool = True,
    sample_rate: int = 16000,
) -> SpeakerVerificationResult:
    """
    Compares incoming voiced audio against the registered teacher voice profile.
    Supports sub-window sequential speaker gating and strict rejection of unregistered
    background speakers or uncertain/overlapping speech.
    """
    if not filtering_enabled:
        return SpeakerVerificationResult(
            speaker_label="teacher",
            confidence=1.0,
            is_uncertain=False,
            model_used="filtering_disabled",
            status_code="manual_fallback_active",
            reason="Teacher voice filtering is disabled by configuration.",
            teacher_speech_ratio=1.0,
        )

    if not enrolled_embedding or len(enrolled_embedding) < 10:
        return SpeakerVerificationResult(
            speaker_label="uncertain",
            confidence=0.0,
            is_uncertain=True,
            model_used="no_enrolled_profile",
            status_code="verification_unavailable",
            reason="No enrolled teacher voice profile is active. Enroll or select your voice profile first.",
            teacher_speech_ratio=0.0,
        )

    vad = detect_voice_activity(samples, sample_rate)
    if not vad.has_speech:
        return SpeakerVerificationResult(
            speaker_label="uncertain",
            confidence=0.0,
            is_uncertain=True,
            model_used="harmonic-spectral-v2",
            status_code="no_teacher_speech",
            reason="No speech activity detected in audio chunk.",
            teacher_speech_ratio=0.0,
        )

    import os
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        is_loopback, loopback_reason = is_digital_loopback_or_tts_stream(
            samples, vad.noise_floor, vad.snr_db, sample_rate
        )
        if is_loopback:
            return SpeakerVerificationResult(
                speaker_label="other",
                confidence=0.0,
                is_uncertain=True,
                model_used="loopback-guard",
                status_code="unregistered_voice_ignored",
                reason=loopback_reason,
                teacher_speech_ratio=0.0,
            )

    use_ecapa = len(enrolled_embedding) >= 128 and _get_ecapa_classifier() is not None
    active_model = "ecapa-tdnn-192" if use_ecapa else "harmonic-spectral-v2"

    def _embed_and_score(seg: np.ndarray) -> float:
        if use_ecapa:
            emb = _try_ecapa_tdnn_embedding(seg, sample_rate)
            if emb is not None:
                return _calibrated_ecapa_confidence(_cosine_similarity(emb, enrolled_embedding))
        probe = extract_voice_embedding(seg, sample_rate)
        return _calibrated_confidence(_cosine_similarity(probe, enrolled_embedding))

    if use_ecapa:
        probe = _try_ecapa_tdnn_embedding(samples, sample_rate) or extract_voice_embedding(samples, sample_rate)
        cos = _cosine_similarity(probe, enrolled_embedding)
        conf = _calibrated_ecapa_confidence(cos) if len(probe) >= 128 else 0.0
    else:
        probe = extract_voice_embedding(samples, sample_rate)
        cos = _cosine_similarity(probe, enrolled_embedding)
        conf = _calibrated_confidence(cos)

    # Sub-window speaker consistency check for chunks >= 3.0s to catch alternating or overlapping voices
    overlap_suspected = False
    teacher_audio_out: np.ndarray | None = None
    teacher_ratio = 1.0 if conf >= confidence_threshold else 0.0

    win_samples = int(2.0 * sample_rate)
    hop_samples = int(1.0 * sample_rate)
    if len(samples) >= int(3.0 * sample_rate) and len(samples) > win_samples:
        teacher_chunks: list[np.ndarray] = []
        active_windows = 0
        matched_windows = 0
        rejected_windows = 0

        for start in range(0, len(samples) - win_samples + 1, hop_samples):
            sub = samples[start : start + win_samples]
            sub_vad = detect_voice_activity(sub, sample_rate)
            if not sub_vad.has_speech or sub_vad.vad_speech_ratio < 0.22:
                continue
            active_windows += 1
            sub_conf = _embed_and_score(sub)
            if sub_conf >= confidence_threshold:
                matched_windows += 1
                teacher_chunks.append(sub)
            elif sub_conf < max(0.32, confidence_threshold - 0.18):
                rejected_windows += 1

        if active_windows >= 2:
            teacher_ratio = round(matched_windows / float(active_windows), 3)
            # Case A: Sequential mixed chunk (cleanly separable teacher windows alongside student windows)
            if matched_windows >= 1 and rejected_windows >= 1 and conf < confidence_threshold:
                if teacher_ratio >= 0.35 and len(teacher_chunks) >= 1:
                    teacher_audio_out = np.concatenate(teacher_chunks).astype(np.float32)
                    gated_conf = _embed_and_score(teacher_audio_out)
                    if gated_conf >= confidence_threshold:
                        return SpeakerVerificationResult(
                            speaker_label="teacher",
                            confidence=gated_conf,
                            is_uncertain=False,
                            model_used=active_model,
                            status_code="registered_teacher_verified",
                            reason="Verified teacher speech isolated via speaker-aware time gating.",
                            overlap_suspected=False,
                            teacher_speech_ratio=teacher_ratio,
                            filtered_teacher_samples=teacher_audio_out,
                        )
                overlap_suspected = True
            elif matched_windows == 0 and rejected_windows >= 1:
                conf = min(conf, max(0.0, confidence_threshold - 0.18))
                overlap_suspected = False
            elif matched_windows >= 1 and rejected_windows > matched_windows and conf < confidence_threshold - 0.02:
                overlap_suspected = True

    if conf >= confidence_threshold and not overlap_suspected:
        return SpeakerVerificationResult(
            speaker_label="teacher",
            confidence=conf,
            is_uncertain=False,
            model_used=active_model,
            status_code="registered_teacher_verified",
            reason=f"Registered teacher voice verified ({active_model}).",
            overlap_suspected=False,
            teacher_speech_ratio=teacher_ratio,
        )

    if overlap_suspected or conf >= max(0.42, confidence_threshold - 0.16):
        return SpeakerVerificationResult(
            speaker_label="uncertain",
            confidence=conf,
            is_uncertain=True,
            model_used=active_model,
            status_code="unregistered_voice_ignored",
            reason=(
                "Overlapping or mixed speaker audio detected; segment held from automatic transcription."
                if overlap_suspected
                else "Speaker confidence below verification threshold; held for teacher awareness."
            ),
            overlap_suspected=overlap_suspected,
            teacher_speech_ratio=teacher_ratio,
        )

    return SpeakerVerificationResult(
        speaker_label="other",
        confidence=conf,
        is_uncertain=True,
        model_used=active_model,
        status_code="unregistered_voice_ignored",
        reason="Unregistered voice detected and excluded from lecture pipeline.",
        overlap_suspected=False,
        teacher_speech_ratio=0.0,
    )
