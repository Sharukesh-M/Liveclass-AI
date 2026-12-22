from __future__ import annotations

import re
import time
from collections import Counter
from typing import Any

from sqlalchemy.orm import Session

from app.api.schemas import StructuredContentPayload
from app.database.models import (
    ConceptAlignmentEvidence,
    ConceptNode,
    Diagram,
    ExamQuestion,
    Formula,
    GeneratedContent,
    LectureDocument,
    LectureSession,
    LectureTopic,
    QuestionConceptMapping,
    Reference,
    Subject,
    Topic,
    TranscriptSegment,
    Unit,
)
from app.diagrams.validator import validate_and_repair_mermaid, validate_graphviz_dot
from app.lecture.concept_tracker import (
    is_irrelevant_classroom_chatter,
    record_concept_state_entry,
    resolve_lecture_concept_action,
)
from app.llm.provider_manager import llm_manager
from app.memory.session_cache import session_cache
from app.prompts.manager import build_lecture_generation_prompt
from app.ptavo.intent import (
    compute_scope_guardrail,
    detect_teaching_intent,
    enforce_teacher_grounding,
    sanitize_premature_content,
)
from app.ptavo.screen_controller import (
    apply_automatic_adaptation,
    execute_voice_screen_command,
    get_screen_state,
)
from app.rag.hybrid_rag import hybrid_rag
from app.rag.multimodal_ingest import retrieve_relevant_figures
from app.sapcg.alignment import align_transcript_to_concept_graph
from app.sapcg.graph_builder import serialize_subject_concept_graph
from app.utils.logger import get_logger
from app.utils.metrics import record_latency
from app.utils.text import extract_keywords
from app.websocket.manager import ws_manager

logger = get_logger("lecture.intelligence")

_STOPWORDS = {
    "the", "is", "are", "was", "were", "a", "an", "and", "or", "but", "in", "on", "at",
    "to", "for", "of", "with", "by", "from", "as", "that", "this", "these", "those",
    "it", "its", "we", "you", "they", "can", "will", "be", "have", "has", "had",
    "so", "today", "now", "let", "see", "look", "here", "there", "also", "then",
    "which", "what", "when", "where", "how", "why", "if", "not", "more", "very",
}


def extract_keywords(text: str, top_n: int = 8) -> list[str]:
    words = re.findall(r"[A-Za-z][A-Za-z0-9\-]{2,}", text or "")
    filtered = [w.lower() for w in words if w.lower() not in _STOPWORDS]
    counts = Counter(filtered)
    return [word for word, _ in counts.most_common(top_n)]


def detect_pedagogical_intent(text: str, rolling_history: list[str] | None = None) -> str:
    return detect_teaching_intent(text, rolling_history=rolling_history).mapped_content_type


_TRAILING_INCOMPLETE_WORDS = {
    "to", "and", "or", "with", "alongside", "for", "of", "in", "on", "the", "a", "an", "like", "that", "which",
}


def should_trigger_generation(
    session_id: str,
    new_text: str,
    stt_confidence: float = 1.0,
) -> tuple[bool, str]:
    """
    Accumulates verified teacher transcript in rolling context memory and avoids
    generating redundant or premature boards for partial mid-clause fragments.
    """
    buf_key = f"session:{session_id}:pending_transcript"
    pending: list[str] = session_cache.get_json(buf_key, default=[])
    cleaned = (new_text or "").strip()
    if cleaned:
        pending.append(cleaned)
        session_cache.set_json(buf_key, pending, ttl_sec=7200)

    joined = " ".join(pending).strip()
    words = joined.split()
    word_count = len(words)
    if word_count == 0:
        return False, ""

    last_word_alpha = re.sub(r"[^a-z]", "", words[-1].lower())
    ends_with_ellipsis_or_dash = joined.endswith(("...", "…", "-", "—"))
    ends_with_sentence_punct = joined.endswith((".", "?", "!")) and not ends_with_ellipsis_or_dash
    mid_clause = ends_with_ellipsis_or_dash or (last_word_alpha in _TRAILING_INCOMPLETE_WORDS)

    intent = detect_pedagogical_intent(joined)
    has_strong_cue = intent in ("definition", "formula", "comparison", "process", "architecture", "summary")

    # Never wait indefinitely: cap rolling buffer at 24 words; otherwise require sentence completion
    if word_count >= 24:
        session_cache.set_json(buf_key, [], ttl_sec=7200)
        return True, joined
    if not mid_clause and ends_with_sentence_punct and (word_count >= 12 or (word_count >= 8 and has_strong_cue)):
        session_cache.set_json(buf_key, [], ttl_sec=7200)
        return True, joined
    if not mid_clause and word_count >= 16 and stt_confidence >= 0.45:
        session_cache.set_json(buf_key, [], ttl_sec=7200)
        return True, joined
    return False, joined


def rebuild_canonical_document(db: Session, session: LectureSession) -> dict[str, Any]:
    """
    Builds and persists the single canonical LectureDocument model used across:
    Projector, Teacher Notes, Mobile Export, Final Academic PDF, and Institutional Report.
    """
    contents = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
        .order_by(GeneratedContent.order_index.asc(), GeneratedContent.created_at.asc())
        .all()
    )
    subject = db.query(Subject).filter(Subject.id == session.subject_id).first() if session.subject_id else None
    unit = db.query(Unit).filter(Unit.id == session.unit_id).first() if session.unit_id else None

    sections: list[dict[str, Any]] = []
    all_references: list[dict[str, Any]] = []
    seen_refs: set[str] = set()

    for idx, c in enumerate(contents):
        item = {
            "id": c.id,
            "order_index": idx,
            "topic": c.topic,
            "subtopic": c.subtopic,
            "title": c.title,
            "content_type": c.content_type,
            "priority": c.priority,
            "explanation": c.explanation,
            "definitions": c.definitions or [],
            "bullet_points": c.bullet_points or [],
            "examples": c.examples or [],
            "formula": c.formula,
            "visualization": c.visualization,
            "comparison_data": c.comparison_data,
            "references": c.references or [],
            "source_type": c.source_type,
            "confidence": c.confidence,
            "timestamp": c.timestamp_sec,
            "layout_hint": c.layout_hint,
            "concept_id": c.concept_id,
            "approval_status": c.approval_status or "approved",
        }
        sections.append(item)
        for r in c.references or []:
            key = f"{r.get('document_id')}:{r.get('page_number')}"
            if key not in seen_refs:
                seen_refs.add(key)
                all_references.append(r)

    concept_graph = (
        serialize_subject_concept_graph(db, session.subject_id, session_id=session.id)
        if session.subject_id
        else None
    )
    pending_alignments = (
        db.query(ConceptAlignmentEvidence)
        .filter(
            ConceptAlignmentEvidence.session_id == session.id,
            ConceptAlignmentEvidence.approval_status == "pending_confirmation",
        )
        .count()
    )

    topics_list = list(dict.fromkeys([s["topic"] for s in sections if s.get("topic")]))
    session_figs = (
        retrieve_relevant_figures(
            db=db,
            subject_id=session.subject_id,
            query=f"{session.title} {' '.join(topics_list)} {session.chapter}",
            selected_textbook_id=session.selected_textbook_id,
            top_k=3,
        )
        if session.subject_id
        else []
    )

    canonical = {
        "session_id": session.id,
        "metadata": {
            "title": session.title,
            "institution_name": session.institution_name or (subject.institution_name if subject else ""),
            "department": session.department or (subject.department if subject else ""),
            "class_year": session.class_year or (subject.class_year if subject else ""),
            "subject_name": subject.name if subject else "",
            "subject_code": subject.code if subject else "",
            "unit_title": unit.title if unit else "",
            "chapter": session.chapter,
            "teacher_name": session.teacher_name,
            "lecture_date": session.lecture_date,
            "start_time": session.start_time,
            "end_time": session.end_time,
            "actual_duration_sec": session.actual_duration_sec,
            "language": session.language,
            "status": session.status,
            "require_teacher_approval": session.require_teacher_approval,
            "visual_budget_max_cards": session.visual_budget_max_cards,
            "active_board_index": int(getattr(session, "active_board_index", 0) or 0),
            "manual_layout_overrides": getattr(session, "manual_layout_overrides", {}) or {},
            "writing_speed_cps": float(session_cache.get_json(f"session:{session.id}:writing_speed_cps", default=16.0) or 16.0),
        },
        "topics_covered": topics_list,
        "sections": sections,
        "references": all_references,
        "concept_graph": concept_graph,
        "textbook_figures": session_figs,
        "pending_approvals_count": pending_alignments,
        "screen_state": get_screen_state(session.id),
    }

    doc_row = db.query(LectureDocument).filter(LectureDocument.session_id == session.id).first()
    if doc_row is None:
        doc_row = LectureDocument(session_id=session.id, canonical_json=canonical, version=1)
        db.add(doc_row)
    else:
        doc_row.canonical_json = canonical
        doc_row.version = (doc_row.version or 1) + 1
    db.commit()
    return canonical


def _estimate_syllabus_coverage(db: Session, session: LectureSession, generated_topic: str, keywords: list[str]) -> None:
    if not session.subject_id:
        return
    units = db.query(Unit).filter(Unit.subject_id == session.subject_id).all()
    if not units:
        return
    unit_ids = [u.id for u in units]
    topics = db.query(Topic).filter(Topic.unit_id.in_(unit_ids)).all()
    probe = f"{generated_topic} {' '.join(keywords)}".lower()
    for t in topics:
        t_words = [w for w in re.findall(r"[a-z0-9]+", t.title.lower()) if len(w) > 2]
        if not t_words:
            continue
        overlap = sum(1 for w in t_words if w in probe)
        ratio = overlap / len(t_words)
        if ratio >= 0.6 and t.coverage_status != "covered":
            t.coverage_status = "covered"
            t.is_estimated_coverage = True
        elif ratio >= 0.3 and t.coverage_status == "not_covered":
            t.coverage_status = "partially_covered"
            t.is_estimated_coverage = True
    db.commit()


def _extract_unit_label(transcript_window: str, unit: Unit | None) -> str:
    if unit and unit.title:
        return unit.title.strip()
    m = re.search(r"\bunit\s+([1-5]|i|ii|iii|iv|v)\b", transcript_window or "", re.IGNORECASE)
    if m:
        return f"Unit {m.group(1).upper()}"
    return "Unit Syllabus"


def _extract_syllabus_items(transcript_window: str, unit_nodes: list[ConceptNode]) -> list[str]:
    items: list[str] = []
    if unit_nodes:
        for cn in unit_nodes[:12]:
            if cn.title and cn.title not in items:
                items.append(cn.title.strip())
    # Also capture explicit comma-separated items from transcript if few/no unit nodes exist
    if not items:
        cleaned = re.sub(
            r"^.*?\b(?:syllabus(?:\s+are|\s+is|\s+topics)?|consists\s+of(?:\s+syllabus)?)\b[:\s]*",
            "",
            transcript_window or "",
            flags=re.IGNORECASE,
        )
        for part in re.split(r"[,;\n]+|\band\b", cleaned):
            cand = part.strip(" .:-")
            if 3 <= len(cand) <= 80 and len(cand.split()) <= 8:
                items.append(cand[:1].upper() + cand[1:])
    return list(dict.fromkeys(items))[:12]


async def _handle_syllabus_introduction(
    db: Session,
    session: LectureSession,
    transcript_window: str,
    timestamp_sec: float,
    intent_res: Any,
    keywords: list[str],
) -> dict[str, Any]:
    """Creates or updates a single Syllabus Overview board without advancing ConceptNode coverage."""
    unit = db.query(Unit).filter(Unit.id == session.unit_id).first() if session.unit_id else None
    unit_label = _extract_unit_label(transcript_window, unit)
    unit_nodes: list[ConceptNode] = []
    if session.subject_id:
        q = db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id)
        if session.unit_id:
            q = q.filter(ConceptNode.unit_id == session.unit_id)
        unit_nodes = q.order_by(ConceptNode.order_index.asc()).all()

    topics = _extract_syllabus_items(transcript_window, unit_nodes)
    await ws_manager.emit(
        session.id,
        "topic_detected",
        {
            "topic": f"{unit_label} — Syllabus Overview",
            "intent": "classification",
            "ptavo_intent": "syllabus_introduction",
            "intent_confidence": intent_res.confidence,
            "rolling_context_used": intent_res.rolling_context_used,
            "keywords": keywords,
        },
    )

    existing_syl = (
        db.query(GeneratedContent)
        .filter(
            GeneratedContent.session_id == session.id,
            GeneratedContent.is_deleted.is_(False),
            GeneratedContent.title.ilike("%syllabus overview%"),
        )
        .order_by(GeneratedContent.order_index.asc())
        .first()
    )

    if existing_syl is not None:
        merged_bullets = list(dict.fromkeys(list(existing_syl.bullet_points or []) + topics))[:12]
        existing_syl.bullet_points = merged_bullets
        db.commit()
        canonical = rebuild_canonical_document(db, session)
        await ws_manager.emit(session.id, "canonical_document_updated", canonical)
        return {
            "ok": True,
            "action": "SYLLABUS_OVERVIEW_UPDATED",
            "content_id": existing_syl.id,
            "canonical_document": canonical,
        }

    next_order = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
        .count()
    )
    content_approval = "pending_review" if session.require_teacher_approval else "approved"
    row = GeneratedContent(
        session_id=session.id,
        order_index=next_order,
        topic=unit_label,
        subtopic="Syllabus Overview",
        title=f"{unit_label} — Syllabus Overview",
        content_type="classification",
        priority=1,
        explanation="Unit syllabus topics introduced by the teacher (all topics remain pending until explained in detail).",
        definitions=[],
        bullet_points=topics or ["Unit syllabus topics introduced"],
        examples=[],
        source_type="teacher_explanation",
        confidence=0.92,
        timestamp_sec=timestamp_sec,
        layout_hint="list_overview",
        concept_id=None,
        approval_status=content_approval,
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    canonical = rebuild_canonical_document(db, session)
    content_dict = next(
        (s for s in canonical["sections"] if s.get("id") == row.id),
        canonical["sections"][-1] if canonical["sections"] else {},
    )
    await ws_manager.emit(session.id, "content_generated", {"content": content_dict, "canonical_document": canonical})
    await ws_manager.emit(session.id, "canonical_document_updated", canonical)
    return {
        "ok": True,
        "action": "SYLLABUS_OVERVIEW_CREATED",
        "content_id": row.id,
        "canonical_document": canonical,
    }


async def process_transcript_window(
    db: Session,
    session: LectureSession,
    transcript_window: str,
    timestamp_sec: float,
    transcript_segment_id: str | None = None,
) -> dict[str, Any]:
    """
    Executes the full SA-PCG Lecture Understanding pipeline:
    Topic & Keyword Detection -> Hybrid RAG -> Confidence-Based Concept Alignment
    -> Prompt Assembly -> LLM Generation -> Validation -> Persistence -> WebSocket Events.
    """
    e2e_start = time.perf_counter()
    keywords = extract_keywords(transcript_window)
    recent_segments = (
        db.query(TranscriptSegment)
        .filter(
            TranscriptSegment.session_id == session.id,
            TranscriptSegment.speaker_label == "teacher",
        )
        .order_by(TranscriptSegment.chunk_index.desc())
        .limit(5)
        .all()
    )
    rolling_history = [
        (seg.corrected_text or seg.original_text)
        for seg in reversed(recent_segments)
        if (seg.corrected_text or seg.original_text)
    ]
    intent_res = detect_teaching_intent(transcript_window, rolling_history=rolling_history)
    intent = intent_res.mapped_content_type

    if intent_res.is_screen_command and intent_res.screen_action and not intent_res.requires_command_confirmation:
        concepts_list = []
        if session.subject_id:
            concepts_list = [
                {"id": cn.id, "title": cn.title}
                for cn in db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id).all()
            ]
        board_count = (
            db.query(GeneratedContent)
            .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
            .count()
        )
        new_screen_state = execute_voice_screen_command(
            session.id,
            intent_res.screen_action,
            target=intent_res.command_target,
            concepts=concepts_list,
            total_boards=board_count,
        )
        await ws_manager.emit(
            session.id,
            "voice_screen_command",
            {
                "action": intent_res.screen_action,
                "target": intent_res.command_target,
                "confidence": intent_res.confidence,
                "transcript": transcript_window,
                "screen_state": new_screen_state,
            },
        )
        await ws_manager.emit(session.id, "screen_state_updated", {"screen_state": new_screen_state})
        return {
            "ok": True,
            "screen_command_executed": True,
            "screen_action": intent_res.screen_action,
            "command_target": intent_res.command_target,
            "screen_state": new_screen_state,
        }

    # Filter casual greetings, attendance, mic checks, and non-educational classroom chatter
    is_chatter, chatter_reason = is_irrelevant_classroom_chatter(transcript_window)
    if is_chatter:
        logger.info("Filtered non-educational classroom speech (%s): %s", chatter_reason, transcript_window[:80])
        return {"ok": True, "skipped": True, "reason": chatter_reason}

    # Handle SYLLABUS_INTRODUCTION deterministically: one overview board, no premature coverage
    if intent_res.intent == "syllabus_introduction":
        return await _handle_syllabus_introduction(
            db=db,
            session=session,
            transcript_window=transcript_window,
            timestamp_sec=timestamp_sec,
            intent_res=intent_res,
            keywords=keywords,
        )

    # Check session memory for active topic continuity
    existing_topics = (
        db.query(LectureTopic)
        .filter(LectureTopic.session_id == session.id)
        .order_by(LectureTopic.order_index.asc())
        .all()
    )
    current_topic = existing_topics[-1].topic if existing_topics else session.title

    await ws_manager.emit(
        session.id,
        "topic_detected",
        {
            "topic": current_topic,
            "intent": intent,
            "ptavo_intent": intent_res.intent,
            "intent_confidence": intent_res.confidence,
            "rolling_context_used": intent_res.rolling_context_used,
            "keywords": keywords,
        },
    )

    # Hybrid RAG retrieval with latency measurement
    rag_t0 = time.perf_counter()
    rag_query = f"{current_topic} {' '.join(keywords[:6])} {transcript_window[:260]}"
    rag_res = hybrid_rag.retrieve(
        db=db,
        subject_id=session.subject_id,
        query=rag_query,
        selected_textbook_id=session.selected_textbook_id,
        unit_id=session.unit_id,
        chapter=session.chapter,
        top_k=4,
    )
    record_latency(db, "rag_retrieval", (time.perf_counter() - rag_t0) * 1000.0, session.id)
    rag_hits = rag_res.get("hits", [])
    logger.info(
        "RAG_RETRIEVED session=%s hits=%d pages=%s",
        session.id,
        len(rag_hits),
        [(h.get("page_number"), round(float(h.get("final_score", 0.0)), 3)) for h in rag_hits],
    )
    textbook_figures = retrieve_relevant_figures(
        db=db,
        subject_id=session.subject_id,
        query=rag_query,
        selected_textbook_id=session.selected_textbook_id,
        top_k=2,
    )

    # SA-PCG Confidence-Based Concept Alignment & Evidence Progression
    alignment_res = align_transcript_to_concept_graph(
        db=db,
        session=session,
        transcript_window=transcript_window,
        timestamp_sec=timestamp_sec,
        rag_hits=rag_hits,
        transcript_segment_id=transcript_segment_id,
        intent=intent_res.intent,
    )
    if alignment_res.get("matched"):
        logger.info(
            "CONCEPT_ALIGNED session=%s primary=%s title=%r alignments=%d",
            session.id,
            alignment_res.get("primary_concept_id"),
            alignment_res.get("primary_concept_title"),
            len(alignment_res.get("alignments", [])),
        )
        await ws_manager.emit(session.id, "concept_aligned", alignment_res)
        if any(a.get("approval_status") == "pending_confirmation" for a in alignment_res.get("alignments", [])):
            await ws_manager.emit(
                session.id,
                "approval_requested",
                {
                    "kind": "concept_alignment",
                    "alignments": alignment_res.get("alignments", []),
                },
            )
        if alignment_res.get("primary_concept_title"):
            current_topic = str(alignment_res["primary_concept_title"])
    # Evidence gate: if subject has syllabus concepts, no syllabus/textbook match, and general fallback is disabled,
    # avoid generating unrelated boards; wait for clearer explanation.
    if (
        session.subject_id
        and not alignment_res.get("matched")
        and not rag_hits
        and not session.allow_general_llm_fallback
        and db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id).count() > 0
    ):
        logger.info(
            "GENERATION_SKIPPED session=%s reason=insufficient_syllabus_and_textbook_evidence",
            session.id,
        )
        await ws_manager.emit(
            session.id,
            "pipeline_status",
            {"status": "listening_for_more", "message": "Listening for more explanation"},
        )
        return {"ok": True, "skipped": True, "reason": "insufficient_syllabus_and_textbook_evidence"}

    await ws_manager.emit(
        session.id,
        "rag_retrieval_complete",
        {
            "verified_found": rag_res.get("verified_found", False),
            "hit_count": len(rag_hits),
            "cached": rag_res.get("cached", False),
            "textbook_figures": textbook_figures,
            "references": [
                {
                    "document_title": h.get("document_title"),
                    "page_number": h.get("page_number"),
                    "heading": h.get("heading"),
                }
                for h in rag_hits
            ],
        },
    )

    subject = db.query(Subject).filter(Subject.id == session.subject_id).first() if session.subject_id else None
    unit = db.query(Unit).filter(Unit.id == session.unit_id).first() if session.unit_id else None
    previous_contents = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
        .order_by(GeneratedContent.order_index.asc())
        .all()
    )
    previous_titles = [c.title for c in previous_contents]

    concept_nodes_dicts = []
    if session.subject_id:
        c_rows = db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id).all()
        concept_nodes_dicts = [
            {
                "id": cn.id,
                "title": cn.title,
                "coverage_state": cn.coverage_state,
                "teaching_state": getattr(cn, "teaching_state", cn.coverage_state),
            }
            for cn in c_rows
        ]

    guardrail = compute_scope_guardrail(transcript_window, rolling_history, concept_nodes_dicts)

    sys_prompt, user_prompt = build_lecture_generation_prompt(
        subject_name=subject.name if subject else "",
        unit_title=unit.title if unit else "",
        chapter=session.chapter,
        current_topic=current_topic,
        previous_titles=previous_titles,
        transcript_window=transcript_window,
        rag_hits=rag_hits,
        detected_intent=intent,
        allow_general_llm_fallback=session.allow_general_llm_fallback,
        rolling_context=" | ".join(rolling_history[-3:]),
        allowed_concepts=guardrail["allowed_concepts"],
        forbidden_upcoming_concepts=guardrail["forbidden_upcoming_concepts"],
    )

    llm_res = await llm_manager.generate_raw(
        db=db,
        provider_name=session.ai_provider,
        model_override=session.ai_model,
        system_prompt=sys_prompt,
        user_prompt=user_prompt,
    )

    if not llm_res.ok:
        await ws_manager.emit(
            session.id,
            "backend_error",
            {
                "stage": "llm_generation",
                "provider": session.ai_provider,
                "message": llm_res.error_message,
            },
        )
        return {"ok": False, "error": llm_res.error_message}

    if llm_res.fallback_triggered:
        await ws_manager.emit(
            session.id,
            "ai_provider_switched",
            {
                "provider": llm_res.provider_used,
                "model": llm_res.model_used,
                "reason": llm_res.fallback_reason,
            },
        )

    validated, val_err = llm_manager.parse_and_validate_content(
        raw_text=llm_res.raw_text,
        session_id=session.id,
        timestamp_sec=timestamp_sec,
        verified_references=rag_hits,
        allow_general_llm_fallback=session.allow_general_llm_fallback,
    )

    # Controlled repair retry if validation failed
    if validated is None:
        logger.warning("Structured JSON validation failed (%s); attempting controlled repair.", val_err)
        repair_prompt = (
            f"Your previous JSON output failed schema validation with error:\n{val_err}\n\n"
            f"Original output:\n{llm_res.raw_text[:2000]}\n\n"
            "Fix the JSON strictly so it satisfies the schema and return ONLY valid JSON."
        )
        repair_res = await llm_manager.generate_raw(
            db=db,
            provider_name=llm_res.provider_used,
            model_override=llm_res.model_used,
            system_prompt=sys_prompt,
            user_prompt=repair_prompt,
        )
        if repair_res.ok:
            validated, val_err = llm_manager.parse_and_validate_content(
                raw_text=repair_res.raw_text,
                session_id=session.id,
                timestamp_sec=timestamp_sec,
                verified_references=rag_hits,
                allow_general_llm_fallback=session.allow_general_llm_fallback,
            )

    if validated is None:
        await ws_manager.emit(
            session.id,
            "backend_error",
            {"stage": "json_validation", "message": val_err},
        )
        return {"ok": False, "error": val_err}

    # Anti-premature scope & strict teacher-grounding enforcement
    sanitized_dict = sanitize_premature_content(
        validated.model_dump(),
        forbidden_upcoming_concepts=guardrail["forbidden_upcoming_concepts"],
        transcript_window=transcript_window,
    )
    sanitized_dict = enforce_teacher_grounding(
        sanitized_dict,
        transcript_window=transcript_window,
        rolling_history=rolling_history,
    )
    validated = StructuredContentPayload.model_validate(sanitized_dict)

    # Validate visualization syntax before sending to projector
    viz_dict = validated.visualization.model_dump() if validated.visualization else None
    if viz_dict and viz_dict.get("code"):
        if viz_dict.get("engine") == "graphviz":
            vres = validate_graphviz_dot(viz_dict["code"])
        else:
            vres = validate_and_repair_mermaid(viz_dict["code"])
        viz_dict["code"] = vres.repaired_code
        viz_dict["is_valid"] = vres.is_valid
        if not vres.is_valid:
            logger.warning("Diagram validation failed (%s); suppressing invalid diagram.", vres.error)
            viz_dict = None

    # Topic continuity: only add a new LectureTopic if topic truly shifted
    if not existing_topics or existing_topics[-1].topic.lower().strip() != validated.topic.lower().strip():
        db.add(
            LectureTopic(
                session_id=session.id,
                topic=validated.topic,
                subtopic=validated.subtopic,
                keywords=keywords,
                order_index=len(existing_topics),
                start_sec=timestamp_sec,
            )
        )

    viz_t0 = time.perf_counter()
    content_approval = "pending_review" if session.require_teacher_approval else "approved"
    primary_concept_id = alignment_res.get("primary_concept_id")

    # Persistent lecture-level concept tracking & semantic duplicate prevention
    resolution = resolve_lecture_concept_action(
        db=db,
        session_id=session.id,
        validated=validated,
        primary_concept_id=primary_concept_id,
        transcript_window=transcript_window,
        transcript_segment_id=transcript_segment_id,
        timestamp_sec=timestamp_sec,
    )
    logger.info(
        "DEDUP_DECISION session=%s action=%s sim=%.3f title=%r content_type=%s",
        session.id,
        resolution.action,
        resolution.similarity,
        validated.title,
        validated.content_type,
    )

    if resolution.action == "UNRELATED":
        return {"ok": True, "skipped": True, "reason": "meta_or_unrelated_output"}

    if resolution.action == "REPEATED_EXPLANATION" and resolution.existing_content is not None:
        record_concept_state_entry(
            db=db,
            session_id=session.id,
            content_row=resolution.existing_content,
            concept_id=primary_concept_id,
            status=resolution.concept_state.concept_status if resolution.concept_state else "explained",
            transcript_segment_id=transcript_segment_id,
            transcript_window=transcript_window,
            timestamp_sec=timestamp_sec,
            existing_state=resolution.concept_state,
        )
        db.commit()
        return {
            "ok": True,
            "skipped": True,
            "action": "REPEATED_EXPLANATION",
            "existing_content_id": resolution.existing_content.id,
            "similarity": resolution.similarity,
        }

    matching_existing = resolution.existing_content if resolution.action in ("CONTINUATION", "ADDITIONAL_EXAMPLE") else None

    if matching_existing is not None:
        content_row = matching_existing
        if resolution.novel_explanation:
            content_row.explanation = (
                f"{content_row.explanation}\n\n{resolution.novel_explanation}".strip()
                if content_row.explanation
                else resolution.novel_explanation
            )
        if resolution.novel_bullets:
            existing_bullets = list(content_row.bullet_points or [])
            content_row.bullet_points = (existing_bullets + resolution.novel_bullets)[:6]
        if resolution.novel_definitions:
            existing_defs = list(content_row.definitions or [])
            content_row.definitions = existing_defs + resolution.novel_definitions
        if resolution.novel_examples:
            existing_ex = list(content_row.examples or [])
            content_row.examples = (existing_ex + resolution.novel_examples)[:3]
        if validated.formula and not content_row.formula:
            content_row.formula = validated.formula.model_dump()
        if validated.comparison_data and not content_row.comparison_data:
            content_row.comparison_data = validated.comparison_data.model_dump()
        if viz_dict and viz_dict.get("code") and not content_row.visualization:
            content_row.visualization = viz_dict
        content_row.timestamp_sec = timestamp_sec
        db.flush()
        record_concept_state_entry(
            db=db,
            session_id=session.id,
            content_row=content_row,
            concept_id=primary_concept_id,
            status="example_added" if resolution.action == "ADDITIONAL_EXAMPLE" else "extended",
            transcript_segment_id=transcript_segment_id,
            transcript_window=transcript_window,
            timestamp_sec=timestamp_sec,
            existing_state=resolution.concept_state,
        )
    else:
        order_idx = len(previous_contents)
        content_row = GeneratedContent(
            session_id=session.id,
            order_index=order_idx,
            topic=validated.topic,
            subtopic=validated.subtopic,
            title=validated.title,
            content_type=validated.content_type,
            priority=validated.priority,
            explanation=validated.explanation,
            definitions=[d.model_dump() for d in validated.definitions],
            bullet_points=validated.bullet_points,
            examples=[e.model_dump() for e in validated.examples],
            formula=validated.formula.model_dump() if validated.formula else None,
            visualization=viz_dict,
            comparison_data=validated.comparison_data.model_dump() if validated.comparison_data else None,
            references=[r.model_dump() for r in validated.references],
            source_type=validated.source_type,
            confidence=validated.confidence,
            timestamp_sec=timestamp_sec,
            layout_hint=validated.layout_hint,
            concept_id=primary_concept_id,
            approval_status=content_approval,
        )
        db.add(content_row)
        db.flush()
        record_concept_state_entry(
            db=db,
            session_id=session.id,
            content_row=content_row,
            concept_id=primary_concept_id,
            status="introduced",
            transcript_segment_id=transcript_segment_id,
            transcript_window=transcript_window,
            timestamp_sec=timestamp_sec,
        )

    if viz_dict and viz_dict.get("code"):
        db.add(
            Diagram(
                session_id=session.id,
                content_id=content_row.id,
                engine=viz_dict.get("engine", "mermaid"),
                diagram_type=viz_dict.get("diagram_type", "flowchart"),
                title=viz_dict.get("title", validated.title),
                code=viz_dict["code"],
                is_valid=True,
            )
        )
        await ws_manager.emit(session.id, "diagram_ready", {"content_id": content_row.id, "visualization": viz_dict})

    if validated.formula:
        db.add(
            Formula(
                session_id=session.id,
                content_id=content_row.id,
                latex=validated.formula.latex,
                explanation=validated.formula.explanation,
                variables=[v.model_dump() for v in validated.formula.variables],
                derivation_steps=validated.formula.derivation_steps,
            )
        )
        await ws_manager.emit(
            session.id,
            "formula_ready",
            {"content_id": content_row.id, "formula": validated.formula.model_dump()},
        )

    for r in validated.references:
        db.add(
            Reference(
                session_id=session.id,
                content_id=content_row.id,
                document_id=r.document_id,
                document_title=r.document_title,
                chapter=r.chapter,
                page_number=r.page_number,
                excerpt=r.excerpt,
                verified=r.verified,
            )
        )

    db.commit()
    record_latency(db, "visualization", (time.perf_counter() - viz_t0) * 1000.0, session.id)
    new_screen_state = apply_automatic_adaptation(
        session_id=session.id,
        intent=intent_res.intent,
        active_concept_id=primary_concept_id,
        active_concept_title=current_topic,
    )
    canonical = rebuild_canonical_document(db, session)
    record_latency(db, "end_to_end", (time.perf_counter() - e2e_start) * 1000.0, session.id)

    content_dict = next(
        (s for s in canonical["sections"] if s.get("id") == content_row.id),
        canonical["sections"][-1] if canonical["sections"] else {},
    )
    await ws_manager.emit(
        session.id,
        "content_generated",
        {
            "content": content_dict,
            "incremental_update": matching_existing is not None,
            "ptavo_intent": intent_res.intent,
            "screen_state": new_screen_state,
            "provider": llm_res.provider_used,
            "model": llm_res.model_used,
        },
    )
    if canonical.get("concept_graph"):
        await ws_manager.emit(session.id, "concept_graph_updated", {"graph": canonical["concept_graph"]})
    await ws_manager.emit(
        session.id,
        "layout_updated",
        {
            "canonical_document": canonical,
            "layout_frozen": session.layout_frozen,
        },
    )
    logger.info(
        "PROJECTOR_UPDATED session=%s boards=%d active_content=%s incremental=%s",
        session.id,
        len(canonical.get("sections", [])),
        content_row.id,
        matching_existing is not None,
    )

    return {"ok": True, "content": content_dict, "canonical_document": canonical, "alignment": alignment_res}
