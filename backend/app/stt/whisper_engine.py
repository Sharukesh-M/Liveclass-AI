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


def classify_stt_confidence(confidence: float) -> str:
    """
    Classify raw STT confidence into calibrated workflow tiers:
    - high (>= 0.72): eligible for normal concept analysis
    - medium (0.45..0.72): analyzed with surrounding context + textbook evidence
    - low (< 0.45): must not independently trigger a new concept/heading/board
    """
    if confidence >= 0.72:
        return "high"
    if confidence >= 0.45:
        return "medium"
    return "low"


@dataclass
class STTResult:
    text: str
    language: str
    engine: str
    available: bool
    message: str = ""
    confidence: float = 0.0
    confidence_tier: str = "low"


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
                beam_size=5,
                best_of=3,
                repetition_penalty=1.15,
                no_repeat_ngram_size=3,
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
                confidence_tier=classify_stt_confidence(stt_conf),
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
    (re.compile(r"\blaunch\s+lm\b", re.IGNORECASE), "Large Language Model (LLM)", ("agent", "llm", "ai", "model", "language")),
    (re.compile(r"\bembroidered\s+cognition\b", re.IGNORECASE), "Embodied Cognition", ("agent", "cognition", "robot", "ai")),
    (re.compile(r"\bargument(?:er)?\s+and\s+situation(?:\s+agent)?\b", re.IGNORECASE), "Augmented and Situated Agents", ("agent", "cognition", "ai", "memory")),
    (re.compile(r"\baigentic\s+ai\b", re.IGNORECASE), "Agentic AI", ()),
    (re.compile(r"\baigent\b", re.IGNORECASE), "Agentic AI", ("llm", "agent", "autonomous")),
    (re.compile(r"\blllm\b", re.IGNORECASE), "LLM", ()),
    (re.compile(r"\bunity\s*,?\s*ml\b(?!-agents)", re.IGNORECASE), "Unity ML-Agents", ("agent", "robot", "environment", "ai")),
    (re.compile(r"\bhugging\s*,?\s*hugging\s+face\s+tools?\b", re.IGNORECASE), "Hugging Face Tools", ("agent", "tool", "ai")),
    (re.compile(r"\bprompt\s+retapil\b", re.IGNORECASE), "Prompt Interpretation", ("prompt", "agent", "workflow", "request")),
    (re.compile(r"\bcalibrative\s+agents?\b", re.IGNORECASE), "Collaborative Agent", ("collaborative", "coordination", "cooperation", "communication", "shared", "agent")),
)


def is_incomplete_or_noisy_transcript(text: str, stt_confidence: float = 1.0) -> tuple[bool, str]:
    """
    Identifies fragmented, ellipsis-heavy, or ultra-low-confidence ASR segments
    that should remain visible in the transcript for review without triggering board generation.
    """
    clean = (text or "").strip()
    if not clean:
        return True, "empty_transcript"
    # Strip ellipsis/punctuation noise
    alpha_words = re.findall(r"[A-Za-z0-9]{2,}", clean)
    if clean.count("…") >= 2 or clean.count("...") >= 2 or len(alpha_words) < 4:
        return True, "incomplete_fragment"
    if 0.0 < stt_confidence < 0.30 and len(alpha_words) < 9:
        return True, "low_stt_confidence"
    return False, ""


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


def suggest_contextual_vocabulary_corrections(
    text: str,
    domain_terms: list[str] | None = None,
    subject_hint: str = "",
    stt_confidence: float = 0.0,
    confirmed_corrections: dict[str, str] | None = None,
) -> dict[str, object]:
    """
    Non-destructive vocabulary suggestion layer grounded in approved syllabus terms,
    textbook vocabulary, and teacher-confirmed corrections from previous lectures.
    Never silently replaces uncertain words when STT confidence is below 0.72.
    """
    raw = (text or "").strip()
    if not raw:
        return {
            "suggested_text": "",
            "has_suggestions": False,
            "auto_applied": False,
            "needs_confirmation": False,
            "suggestions": [],
        }

    working = raw
    suggestions: list[dict[str, str]] = []

    # 1. Apply teacher-confirmed corrections from prior sessions if exact phrase appears
    for wrong, right in (confirmed_corrections or {}).items():
        if wrong and right and re.search(rf"\b{re.escape(wrong)}\b", working, re.IGNORECASE):
            working = re.sub(rf"\b{re.escape(wrong)}\b", right, working, flags=re.IGNORECASE)
            suggestions.append({"original": wrong, "suggested": right, "source": "teacher_history"})

    # 2. Run syllabus/textbook-grounded phonetic + fuzzy matching
    candidate, changed, notes = apply_contextual_vocabulary_correction(
        working, domain_terms=domain_terms, subject_hint=subject_hint
    )
    if changed:
        for note in notes:
            parts = note.split(" -> ", 1)
            suggestions.append(
                {
                    "original": parts[0] if len(parts) == 2 else note,
                    "suggested": parts[1] if len(parts) == 2 else candidate,
                    "source": "syllabus_textbook_context",
                }
            )

    has_sug = candidate != raw
    # Only auto-apply without asking when STT confidence is high (>= 0.72) or teacher-confirmed history matched
    auto_apply = bool(has_sug and (stt_confidence >= 0.72 or any(s["source"] == "teacher_history" for s in suggestions)))
    return {
        "suggested_text": candidate,
        "has_suggestions": has_sug,
        "auto_applied": auto_apply,
        "needs_confirmation": bool(has_sug and not auto_apply),
        "confidence_tier": classify_stt_confidence(stt_confidence),
        "suggestions": suggestions,
    }


stt_engine = FasterWhisperEngine()
