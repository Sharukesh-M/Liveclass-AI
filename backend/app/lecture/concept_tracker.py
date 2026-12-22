from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any

from sqlalchemy.orm import Session

from app.api.schemas import StructuredContentPayload
from app.database.models import GeneratedContent, LectureConceptState

_STOPWORDS = {
    "the", "is", "are", "was", "were", "a", "an", "and", "or", "but", "in", "on", "at",
    "to", "for", "of", "with", "by", "from", "as", "that", "this", "these", "those",
    "it", "its", "we", "you", "they", "can", "will", "be", "have", "has", "had",
    "so", "today", "now", "let", "see", "look", "here", "there", "also", "then",
    "which", "what", "when", "where", "how", "why", "if", "not", "more", "very",
    "about", "going", "into", "one", "two", "some", "kind", "like", "just",
}

_CONCEPT_FILLER_WORDS = {
    "introduction", "intro", "overview", "basics", "fundamentals", "concept",
    "concepts", "definition", "explanation", "declaration", "summary", "notes",
    "working", "structure", "elements", "understanding", "about", "the", "of", "to", "a", "an",
}

_CHATTER_PATTERNS = (
    re.compile(r"^(?:so\s+|well\s+|okay\s+|hi\s+|hello\s+)?(?:good\s+(?:morning|afternoon|evening)|hello\s+everyone|hi\s+everyone)[.!?\s]*$", re.I),
    re.compile(r"\b(?:am\s+i\s+audible|can\s+you\s+hear\s+me|mic\s+check|testing\s+(?:the\s+)?mic|voice\s+clear)\b", re.I),
    re.compile(r"\b(?:take\s+attendance|mark\s+(?:your\s+)?attendance|roll\s+call|who\s+is\s+absent|present\s+sir|present\s+ma'?am)\b", re.I),
    re.compile(r"\b(?:next\s+class|tomorrow'?s\s+class|see\s+you\s+(?:tomorrow|next\s+week)|break\s+time|lunch\s+break|submit\s+(?:your\s+)?(?:homework|assignment)\s+by)\b", re.I),
    re.compile(r"^(?:ok|okay|alright|right|yes|yeah|no|hmm+|uh+|thank\s+you|thanks|please\s+be\s+quiet|silence\s+please)[.!?\s]*$", re.I),
    re.compile(r"^(?:myself\s+[a-z\s]{2,40}|i\s+am\s+(?:going\s+to\s+the\s+bathroom|back))\.?$", re.I),
)

_ACADEMIC_CUES = (
    "is defined", "means", "refers to", "algorithm", "formula", "equation", "theorem",
    "html", "css", "javascript", "python", "doctype", "tag", "element", "attribute",
    "cpu", "osi", "layer", "protocol", "http", "url", "binary", "search", "array",
    "voltage", "current", "resistance", "ohm", "function", "variable", "loop", "class",
    "architecture", "process", "step", "compare", "difference", "example", "diagram",
    "network", "data", "memory", "database", "model", "learning", "intelligence",
)

_META_BOILERPLATE_PHRASES = (
    "lecture continuity",
    "no new academic concept",
    "no new concepts",
    "no new content introduced",
    "no educational content",
    "no new information",
    "difference between conversations",
    "key technical terms & workflow",
    "key technical terms and workflow",
    "casual greeting",
    "audio check",
    "classroom greeting",
    "teacher greeting",
    "attendance check",
)


def _content_tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", (text or "").lower())
    return {w for w in words if len(w) >= 2 and w not in _STOPWORDS}


def normalize_concept_key(name: str) -> str:
    """Normalizes concept names ('Introduction to HTML', 'HTML Basics' -> 'html')."""
    cleaned = re.sub(r"[<>!/'\"()\[\]{}:?.,\-]+", " ", (name or "").lower())
    tokens = [t for t in cleaned.split() if t and t not in _CONCEPT_FILLER_WORDS]
    if not tokens:
        tokens = [t for t in cleaned.split() if t]
    return " ".join(tokens[:6]).strip()


def is_irrelevant_classroom_chatter(transcript: str) -> tuple[bool, str]:
    """
    Filters non-educational classroom chatter (greetings, attendance, audio checks, scheduling)
    while preserving genuine teaching utterances even if preceded by a greeting.
    """
    cleaned = re.sub(r"\s+", " ", (transcript or "").strip())
    if not cleaned:
        return True, "empty_transcript"

    lower = cleaned.lower()
    has_academic = any(cue in lower for cue in _ACADEMIC_CUES)

    for pat in _CHATTER_PATTERNS:
        if pat.search(cleaned) and not has_academic:
            return True, "classroom_chatter_filtered"

    tokens = _content_tokens(cleaned)
    # Strip generic greeting/filler words before judging semantic density
    greeting_tokens = {
        "good", "morning", "afternoon", "evening", "everyone", "students",
        "class", "hello", "hi", "audible", "hear", "myself", "ok", "okay",
        "today", "going", "actually", "um", "uh", "well", "please",
    }
    meaningful = tokens - greeting_tokens
    if len(meaningful) < 2 and not has_academic:
        return True, "insufficient_educational_content"

    return False, ""


def is_meta_boilerplate_output(title: str, explanation: str) -> bool:
    combined = f"{title or ''} {explanation or ''}".lower().strip()
    if not combined:
        return True
    return any(p in combined for p in _META_BOILERPLATE_PHRASES)


def _token_jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _text_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    ta, tb = _content_tokens(a), _content_tokens(b)
    jacc = _token_jaccard(ta, tb)
    seq = SequenceMatcher(None, a.lower()[:300], b.lower()[:300]).ratio()
    return max(jacc, seq * 0.9)


def _split_sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", (text or "").strip()) if s.strip()]


def _extract_section_text(sec: GeneratedContent) -> str:
    defs = " ".join(f"{d.get('term', '')} {d.get('definition', '')}" for d in (sec.definitions or []))
    bullets = " ".join(str(b) for b in (sec.bullet_points or []))
    exs = " ".join(f"{e.get('problem', '')} {e.get('final_answer', '')}" for e in (sec.examples or []))
    return f"{sec.title} {sec.topic} {sec.explanation} {defs} {bullets} {exs}".strip()


@dataclass
class ConceptResolution:
    action: str  # NEW_CONCEPT | CONTINUATION | ADDITIONAL_EXAMPLE | REPEATED_EXPLANATION | UNRELATED
    existing_content: GeneratedContent | None = None
    concept_state: LectureConceptState | None = None
    similarity: float = 0.0
    novel_explanation: str = ""
    novel_bullets: list[str] = None  # type: ignore[assignment]
    novel_definitions: list[dict[str, Any]] = None  # type: ignore[assignment]
    novel_examples: list[dict[str, Any]] = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self.novel_bullets is None:
            self.novel_bullets = []
        if self.novel_definitions is None:
            self.novel_definitions = []
        if self.novel_examples is None:
            self.novel_examples = []


def resolve_lecture_concept_action(
    db: Session,
    session_id: str,
    validated: StructuredContentPayload,
    primary_concept_id: str | None,
    transcript_window: str,
    transcript_segment_id: str | None = None,
    timestamp_sec: float = 0.0,
) -> ConceptResolution:
    """
    Persistent lecture-level concept tracking & semantic duplicate detector.
    Distinguishes NEW_CONCEPT, CONTINUATION, ADDITIONAL_EXAMPLE, REPEATED_EXPLANATION, and UNRELATED.
    """
    if is_meta_boilerplate_output(validated.title, validated.explanation):
        return ConceptResolution(action="UNRELATED")

    existing_contents = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.session_id == session_id, GeneratedContent.is_deleted.is_(False))
        .order_by(GeneratedContent.order_index.asc())
        .all()
    )
    concept_states = (
        db.query(LectureConceptState)
        .filter(LectureConceptState.session_id == session_id)
        .all()
    )
    state_by_viz_id = {st.existing_visualization_id: st for st in concept_states if st.existing_visualization_id}

    cand_title_key = normalize_concept_key(validated.title)
    cand_topic_key = normalize_concept_key(validated.topic)
    cand_def_keys = {normalize_concept_key(d.term) for d in validated.definitions if normalize_concept_key(d.term)}

    new_payload_text = " ".join(
        [
            validated.title,
            validated.explanation,
            " ".join(f"{d.term} {d.definition}" for d in validated.definitions),
            " ".join(validated.bullet_points),
            " ".join(f"{e.problem} {' '.join(e.steps)} {e.final_answer}" for e in validated.examples),
        ]
    ).strip()

    best_match: GeneratedContent | None = None
    best_score = 0.0
    is_distinct_visual_type = (
        validated.content_type in ("architecture", "comparison", "classification", "formula", "process")
        or bool(validated.comparison_data)
    )

    for prev in existing_contents:
        score = 0.0
        prev_title_key = normalize_concept_key(prev.title)
        prev_topic_key = normalize_concept_key(prev.topic)
        prev_def_keys = {
            normalize_concept_key(str(d.get("term", "")))
            for d in (prev.definitions or [])
            if normalize_concept_key(str(d.get("term", "")))
        }

        # 1. Exact syllabus concept ID match (keep distinct architectural/comparison/formula cards separate if title changed)
        if primary_concept_id and prev.concept_id == primary_concept_id:
            if not is_distinct_visual_type or cand_title_key == prev_title_key:
                score = max(score, 0.85)

        # 2. Exact title-key or definition-term match (e.g. "Introduction to HTML" vs "What is HTML?", "<!DOCTYPE> Declaration" vs "HTML Doctype Declaration")
        if cand_title_key and prev_title_key and cand_title_key == prev_title_key:
            score = max(score, 0.90)
        if cand_def_keys and prev_def_keys and (cand_def_keys & prev_def_keys):
            score = max(score, 0.88)
        if cand_title_key and prev_def_keys and cand_title_key in prev_def_keys:
            score = max(score, 0.84)
        if prev_title_key and cand_def_keys and prev_title_key in cand_def_keys:
            score = max(score, 0.84)

        # 3. Continuation of the exact same concept/topic under explanation/definition/example (e.g. "HTML" -> "HTML Attributes")
        if (
            not is_distinct_visual_type
            and cand_topic_key
            and prev_topic_key
            and cand_topic_key == prev_topic_key
            and prev_title_key
            and cand_title_key
            and (
                cand_title_key.startswith(prev_title_key)
                or prev_title_key.startswith(cand_title_key)
                or SequenceMatcher(None, cand_title_key, prev_title_key).ratio() >= 0.72
            )
        ):
            score = max(score, 0.78)

        # 4. High semantic text overlap across full payload
        prev_full_text = _extract_section_text(prev)
        sem_sim = _text_similarity(new_payload_text, prev_full_text)
        score = max(score, sem_sim)

        # Never merge genuinely distinct visual diagrams/comparisons/formulas into a different concept unless semantically identical
        if (prev.content_type == "comparison" and validated.content_type != "comparison" and sem_sim < 0.75) or (
            validated.content_type == "comparison" and prev.content_type != "comparison"
        ) or (
            is_distinct_visual_type and prev.content_type != validated.content_type and cand_title_key != prev_title_key and sem_sim < 0.72
        ):
            score = min(score, 0.50)

        # Merge sequential workflow/process/explanation continuations on the same active topic
        if (
            prev == existing_contents[-1]
            and validated.content_type != "comparison"
            and prev.content_type != "comparison"
            and cand_topic_key
            and prev_topic_key
            and (
                cand_topic_key == prev_topic_key
                or (
                    validated.content_type in ("process", "workflow")
                    and prev.content_type in ("process", "workflow")
                    and len(_content_tokens(validated.title) & _content_tokens(prev.title)) >= 1
                )
            )
            and sem_sim >= 0.35
        ):
            score = max(score, 0.74)

        if score > best_score:
            best_score = score
            best_match = prev

    if best_match is None or best_score < 0.62:
        return ConceptResolution(action="NEW_CONCEPT", similarity=round(best_score, 3))

    # Matched an existing visualization/concept! Now measure how much genuinely novel information exists.
    existing_text = _extract_section_text(best_match)
    existing_sentences = _split_sentences(best_match.explanation or "")
    novel_sents: list[str] = []
    for sent in _split_sentences(validated.explanation):
        if not any(_text_similarity(sent, es) >= 0.72 for es in existing_sentences) and _text_similarity(sent, existing_text) < 0.74:
            novel_sents.append(sent)
    novel_explanation = " ".join(novel_sents).strip()

    existing_bullets = [str(b) for b in (best_match.bullet_points or [])]
    novel_bullets = [
        b
        for b in validated.bullet_points
        if not any(_text_similarity(b, eb) >= 0.70 for eb in existing_bullets)
        and _text_similarity(b, existing_text) < 0.75
    ]

    existing_defs = [dict(d) for d in (best_match.definitions or [])]
    seen_def_keys = {normalize_concept_key(str(d.get("term", ""))) for d in existing_defs}
    novel_definitions = [
        d.model_dump()
        for d in validated.definitions
        if normalize_concept_key(d.term) not in seen_def_keys
        and not any(_text_similarity(d.definition, str(ed.get("definition", ""))) >= 0.74 for ed in existing_defs)
    ]

    existing_examples = [dict(e) for e in (best_match.examples or [])]
    novel_examples = [
        e.model_dump()
        for e in validated.examples
        if not any(_text_similarity(e.problem, str(ee.get("problem", ""))) >= 0.72 for ee in existing_examples)
    ]

    has_new_formula = bool(validated.formula and not best_match.formula)
    has_new_viz = bool(validated.visualization and validated.visualization.code and not best_match.visualization)
    has_new_cmp = bool(validated.comparison_data and not best_match.comparison_data)

    matched_state = state_by_viz_id.get(best_match.id)

    has_novel_facts = bool(
        novel_explanation
        or novel_bullets
        or novel_definitions
        or novel_examples
        or has_new_formula
        or has_new_viz
        or has_new_cmp
    )

    if not has_novel_facts:
        return ConceptResolution(
            action="REPEATED_EXPLANATION",
            existing_content=best_match,
            concept_state=matched_state,
            similarity=round(best_score, 3),
        )

    action_type = "ADDITIONAL_EXAMPLE" if novel_examples and not novel_explanation and not novel_bullets else "CONTINUATION"
    return ConceptResolution(
        action=action_type,
        existing_content=best_match,
        concept_state=matched_state,
        similarity=round(best_score, 3),
        novel_explanation=novel_explanation,
        novel_bullets=novel_bullets,
        novel_definitions=novel_definitions,
        novel_examples=novel_examples,
    )


def record_concept_state_entry(
    db: Session,
    session_id: str,
    content_row: GeneratedContent,
    concept_id: str | None,
    status: str,
    transcript_segment_id: str | None,
    transcript_window: str,
    timestamp_sec: float,
    existing_state: LectureConceptState | None = None,
) -> LectureConceptState:
    seg_hash = hashlib.sha1((transcript_window or "").strip().lower().encode("utf-8")).hexdigest()[:12]
    seg_entry = {
        "segment_id": transcript_segment_id or "",
        "text_hash": seg_hash,
        "text_preview": (transcript_window or "")[:120],
        "timestamp_sec": timestamp_sec,
    }
    keywords = sorted(_content_tokens(f"{content_row.title} {content_row.explanation}"))[:12]

    if existing_state is not None:
        segs = list(existing_state.processed_transcript_segments or [])
        if not any(s.get("text_hash") == seg_hash for s in segs):
            segs.append(seg_entry)
        existing_state.processed_transcript_segments = segs[-30:]
        existing_state.concept_status = status
        existing_state.semantic_keywords = keywords
        existing_state.last_updated_timestamp = datetime.now(timezone.utc)
        db.flush()
        return existing_state

    st = LectureConceptState(
        session_id=session_id,
        concept_id=concept_id or normalize_concept_key(content_row.title),
        concept_key=normalize_concept_key(content_row.title) or content_row.id[:12],
        concept_name=content_row.title,
        processed_transcript_segments=[seg_entry],
        existing_visualization_id=content_row.id,
        concept_status=status,
        semantic_keywords=keywords,
    )
    db.add(st)
    db.flush()
    return st
