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
from app.llm.provider_manager import llm_manager
from app.memory.session_cache import session_cache
from app.prompts.manager import build_lecture_generation_prompt
from app.rag.hybrid_rag import hybrid_rag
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


def detect_pedagogical_intent(text: str) -> str:
    lower = (text or "").lower()
    if any(k in lower for k in ("versus", " vs ", "difference between", "compare", "comparison", "whereas")):
        return "comparison"
    if any(k in lower for k in ("formula", "equation", "equals", "derivative", "integral", "theorem", "calculate")):
        return "formula"
    if any(k in lower for k in ("architecture", "layer", "component", "client", "server", "pipeline", "module")):
        return "architecture"
    if any(k in lower for k in ("step 1", "first", "then", "next", "finally", "process", "workflow", "algorithm", "stages")):
        return "process"
    if any(k in lower for k in ("for example", "suppose", "consider", "let us solve", "problem", "example")):
        return "example"
    if any(k in lower for k in ("classified into", "types of", "categories", "hierarchy", "taxonomy")):
        return "classification"
    if any(k in lower for k in ("is defined as", "refers to", "means", "definition of", "what is")):
        return "definition"
    if any(k in lower for k in ("to summarize", "in summary", "recap", "key takeaways", "conclude")):
        return "summary"
    if "?" in text or any(k in lower for k in ("question", "answer")):
        return "question_answer"
    return "explanation"


def should_trigger_generation(session_id: str, new_text: str) -> tuple[bool, str]:
    """
    Accumulates verified teacher transcript in short-term memory and avoids
    generating redundant content for every tiny sentence fragment.
    """
    buf_key = f"session:{session_id}:pending_transcript"
    pending: list[str] = session_cache.get_json(buf_key, default=[])
    cleaned = (new_text or "").strip()
    if cleaned:
        pending.append(cleaned)
        session_cache.set_json(buf_key, pending, ttl_sec=7200)

    joined = " ".join(pending).strip()
    word_count = len(joined.split())
    intent = detect_pedagogical_intent(joined)
    has_strong_cue = intent in ("definition", "formula", "comparison", "process", "architecture", "summary")

    if word_count >= 28 or (word_count >= 14 and has_strong_cue):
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
        },
        "topics_covered": list(dict.fromkeys([s["topic"] for s in sections if s.get("topic")])),
        "sections": sections,
        "references": all_references,
        "concept_graph": concept_graph,
        "pending_approvals_count": pending_alignments,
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
    intent = detect_pedagogical_intent(transcript_window)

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
        {"topic": current_topic, "intent": intent, "keywords": keywords},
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

    # SA-PCG Confidence-Based Concept Alignment & Evidence Progression
    alignment_res = align_transcript_to_concept_graph(
        db=db,
        session=session,
        transcript_window=transcript_window,
        timestamp_sec=timestamp_sec,
        rag_hits=rag_hits,
        transcript_segment_id=transcript_segment_id,
    )
    if alignment_res.get("matched"):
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
    await ws_manager.emit(
        session.id,
        "rag_retrieval_complete",
        {
            "verified_found": rag_res.get("verified_found", False),
            "hit_count": len(rag_hits),
            "cached": rag_res.get("cached", False),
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
    order_idx = len(previous_contents)
    content_approval = "pending_review" if session.require_teacher_approval else "approved"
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
        concept_id=alignment_res.get("primary_concept_id"),
        approval_status=content_approval,
    )
    db.add(content_row)
    db.flush()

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
    canonical = rebuild_canonical_document(db, session)
    record_latency(db, "end_to_end", (time.perf_counter() - e2e_start) * 1000.0, session.id)

    content_dict = canonical["sections"][-1] if canonical["sections"] else {}
    await ws_manager.emit(
        session.id,
        "content_generated",
        {
            "content": content_dict,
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

    return {"ok": True, "content": content_dict, "canonical_document": canonical, "alignment": alignment_res}
