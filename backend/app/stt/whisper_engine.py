from __future__ import annotations

import difflib
import importlib.util
import re
from dataclasses import dataclass

import numpy as np

from app.config import get_settings
from app.utils.logger import get_logger

logger = get_logger("stt.whisper")


def _has_whisper() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


@dataclass
class STTResult:
    text: str
    language: str
    engine: str
    available: bool
    message: str = ""


class FasterWhisperEngine:
    """Speech-to-Text service powered by Faster-Whisper with overlap deduplication."""

    def __init__(self):
        self._model = None
        self._loaded_size = ""

    def status(self) -> dict[str, object]:
        settings = get_settings()
        installed = _has_whisper()
        return {
            "installed": installed,
            "loaded": self._model is not None,
            "model_size": settings.whisper_model_size,
            "device": settings.whisper_device,
            "engine": "faster-whisper" if installed else "unavailable",
        }

    def _get_model(self):
        if not _has_whisper():
            return None
        settings = get_settings()
        if self._model is not None and self._loaded_size == settings.whisper_model_size:
            return self._model
        from faster_whisper import WhisperModel  # type: ignore

        self._model = WhisperModel(
            settings.whisper_model_size,
            device=settings.whisper_device,
            compute_type=settings.whisper_compute_type,
            download_root=str(settings.resolved_storage_dir / "models"),
        )
        self._loaded_size = settings.whisper_model_size
        return self._model

    def transcribe(
        self,
        samples: np.ndarray,
        sample_rate: int = 16000,
        language: str = "en",
        initial_prompt: str = "",
    ) -> STTResult:
        if not _has_whisper():
            return STTResult(
                text="",
                language=language,
                engine="faster-whisper",
                available=False,
                message="faster-whisper package is not installed. Install backend/requirements-ml.txt or submit transcript text directly.",
            )
        try:
            model = self._get_model()
            if model is None:
                return STTResult("", language, "faster-whisper", False, "Whisper model failed to load.")
            segments, info = model.transcribe(
                samples.astype(np.float32),
                language=language if language and language != "auto" else None,
                beam_size=1,
                best_of=1,
                condition_on_previous_text=False,
                vad_filter=True,
                initial_prompt=initial_prompt or "Academic university lecture with technical and mathematical terms.",
            )
            text = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
            detected_lang = getattr(info, "language", language) or language
            return STTResult(text=text, language=detected_lang, engine="faster-whisper", available=True)
        except Exception as exc:
            logger.warning("Faster-Whisper transcription error: %s", exc)
            return STTResult("", language, "faster-whisper", False, str(exc))


def deduplicate_overlap_transcript(previous_text: str, new_text: str) -> str:
    """
    Removes duplicate overlapping prefix words between consecutive 10s chunks
    (2s overlap window) without dropping unique technical terms.
    """
    prev = (previous_text or "").strip()
    curr = (new_text or "").strip()
    if not prev or not curr:
        return curr

    prev_words = prev.split()
    curr_words = curr.split()
    tail = [re.sub(r"[^\w]", "", w).lower() for w in prev_words[-16:]]
    head = [re.sub(r"[^\w]", "", w).lower() for w in curr_words[:16]]

    best_overlap = 0
    max_check = min(len(tail), len(head))
    for k in range(max_check, 1, -1):
        if tail[-k:] == head[:k]:
            best_overlap = k
            break

    if best_overlap > 0:
        return " ".join(curr_words[best_overlap:]).strip()

    # Check near-exact sentence duplicate
    ratio = difflib.SequenceMatcher(None, " ".join(tail[-8:]), " ".join(head[:8])).ratio()
    if ratio > 0.88 and len(curr_words) <= 10:
        return ""
    return curr


stt_engine = FasterWhisperEngine()
