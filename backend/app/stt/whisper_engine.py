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
    confidence: float = 0.0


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
            segments_iter, info = model.transcribe(
                samples.astype(np.float32),
                language=language if language and language != "auto" else None,
                beam_size=3,
                best_of=2,
                condition_on_previous_text=False,
                vad_filter=True,
                initial_prompt=initial_prompt or "Academic university lecture with technical and mathematical terms.",
            )
            seg_list = [seg for seg in segments_iter if getattr(seg, "text", "").strip()]
            text = " ".join(seg.text.strip() for seg in seg_list).strip()
            detected_lang = getattr(info, "language", language) or language
            if seg_list:
                confs: list[float] = []
                for seg in seg_list:
                    avg_lp = float(getattr(seg, "avg_logprob", -0.45))
                    no_sp = float(getattr(seg, "no_speech_prob", 0.0))
                    seg_conf = max(0.05, min(0.99, float(np.exp(avg_lp)) * (1.0 - min(0.9, no_sp))))
                    confs.append(seg_conf)
                stt_conf = round(sum(confs) / len(confs), 3)
            else:
                stt_conf = 0.0
            return STTResult(
                text=text,
                language=detected_lang,
                engine="faster-whisper",
                available=True,
                confidence=stt_conf,
            )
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


# Context-guarded phonetic corrections for common academic / CS / Web STT misrecognitions.
# Only triggered when the surrounding text, subject hint, or syllabus terms establish domain relevance.
_CONTEXTUAL_PHONETIC_RULES: tuple[tuple[re.Pattern[str], str, tuple[str, ...]], ...] = (
    (re.compile(r"\bbcss\b", re.IGNORECASE), "CSS", ("css", "style", "html", "web", "sheet")),
    (re.compile(r"\bgascaring style sheets?\b", re.IGNORECASE), "Cascading Style Sheets", ()),
    (re.compile(r"\bcascaring style sheets?\b", re.IGNORECASE), "Cascading Style Sheets", ()),
    (re.compile(r"\bcascading stylesheet\b", re.IGNORECASE), "Cascading Style Sheets", ()),
    (re.compile(r"\bhuman elements?\b", re.IGNORECASE), "HTML elements", ("css", "html", "style", "web", "tag", "attribute")),
    (re.compile(r"\bstyle at it\b", re.IGNORECASE), "style attribute", ("css", "html", "style", "tag", "element")),
    (re.compile(r"\bstyle atribute\b", re.IGNORECASE), "style attribute", ()),
    (re.compile(r"\bdock type\b", re.IGNORECASE), "DOCTYPE", ("html", "tag", "web", "document")),
    (re.compile(r"\bjava script\b", re.IGNORECASE), "JavaScript", ()),
    (re.compile(r"\bpie chart\b", re.IGNORECASE), "PyTorch", ("neural", "tensor", "deep learning", "model")),
)


def apply_contextual_vocabulary_correction(
    text: str,
    domain_terms: list[str] | None = None,
    subject_hint: str = "",
) -> tuple[str, bool, list[str]]:
    """
    Applies non-destructive contextual technical vocabulary correction using the
    session's subject, syllabus concept titles, and textbook keywords.
    Returns (corrected_text, was_corrected, applied_notes).
    Original transcription is preserved separately by the caller.
    """
    raw = (text or "").strip()
    if not raw:
        return "", False, []

    corrected = raw
    applied: list[str] = []
    domain_corpus = f"{subject_hint} {' '.join(domain_terms or [])} {raw}".lower()

    for pattern, replacement, cues in _CONTEXTUAL_PHONETIC_RULES:
        if cues and not any(c in domain_corpus for c in cues):
            continue
        if pattern.search(corrected):
            updated = pattern.sub(replacement, corrected)
            if updated != corrected:
                applied.append(f"{pattern.pattern} -> {replacement}")
                corrected = updated

    # Dynamic subject/syllabus n-gram fuzzy repair (works across any academic subject)
    clean_terms = [t.strip() for t in (domain_terms or []) if len(t.strip()) >= 4]
    if clean_terms:
        words = corrected.split()
        i = 0
        out_words: list[str] = []
        while i < len(words):
            matched_span = False
            for n in (3, 2):
                if i + n > len(words):
                    continue
                ngram = " ".join(words[i : i + n])
                ngram_alpha = re.sub(r"[^a-z0-9 ]", "", ngram.lower()).strip()
                if len(ngram_alpha) < 6:
                    continue
                for term in clean_terms:
                    term_alpha = re.sub(r"[^a-z0-9 ]", "", term.lower()).strip()
                    if abs(len(term_alpha) - len(ngram_alpha)) > 5:
                        continue
                    sim = difflib.SequenceMatcher(None, ngram_alpha, term_alpha).ratio()
                    if 0.84 <= sim < 1.0 and ngram.lower() != term.lower():
                        # Preserve trailing punctuation if any
                        trail = re.search(r"[.,?!;:]+$", words[i + n - 1])
                        punct = trail.group(0) if trail else ""
                        out_words.append(f"{term}{punct}")
                        applied.append(f"{ngram} -> {term}")
                        i += n
                        matched_span = True
                        break
                if matched_span:
                    break
            if not matched_span:
                out_words.append(words[i])
                i += 1
        corrected = " ".join(out_words)

    return corrected, (corrected != raw), applied


stt_engine = FasterWhisperEngine()
