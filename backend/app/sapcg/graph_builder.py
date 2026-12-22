from __future__ import annotations

import re
from typing import Any

from sqlalchemy.orm import Session

from app.database.models import (
    ConceptNode,
    ConceptRelationship,
    DocumentChunk,
    ExamQuestion,
    QuestionConceptMapping,
    Subject,
    Subtopic,
    TextbookFigure,
    Topic,
    Unit,
    UploadedDocument,
)
from app.ptavo.state_engine import (
    PTAVO_TEACHING_STATES,
    compute_graph_layout,
    map_coverage_to_teaching,
)
from app.utils.text import extract_keywords
from app.utils.logger import get_logger

logger = get_logger("sapcg.graph_builder")


def _clean_concept_title(raw: str) -> str:
    cleaned = re.sub(r"^\s*(?:[0-9]+(?:\.[0-9]+)*|[IVX]+)\s*[:.\-–)]*\s*", "", raw or "").strip()
    return cleaned[:240]


def build_initial_concept_graph(
    db: Session,
    subject_id: str,
    source_scope: str = "official_syllabus",
) -> dict[str, Any]:
    """
    Module A: Builds or enriches the pre-class Syllabus-Anchored Concept Graph
    for a subject from its Units, Topics, and indexed Textbook headings/chunks.
    Never invents textbook page numbers or references.
    """
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        return {"nodes": [], "edges": [], "created_nodes": 0, "created_edges": 0}

    existing_nodes = (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == subject_id)
        .order_by(ConceptNode.order_index.asc())
        .all()
    )
    by_title = {n.title.lower().strip(): n for n in existing_nodes}

    # Fetch indexed textbook chunks so we can anchor concepts to verified pages
    chunk_rows = (
        db.query(DocumentChunk, UploadedDocument)
        .join(UploadedDocument, UploadedDocument.id == DocumentChunk.document_id)
        .filter(
            DocumentChunk.subject_id == subject_id,
            UploadedDocument.doc_type.in_(["textbook", "notes", "reference"]),
        )
        .order_by(DocumentChunk.page_number.asc(), DocumentChunk.chunk_index.asc())
        .all()
    )

    def _find_best_textbook_anchor(concept_title: str, unit_id: str | None) -> tuple[str | None, str, int | None, str]:
        kws = set(extract_keywords(concept_title, top_n=6))
        if not kws or not chunk_rows:
            return None, "", None, ""
        best_score = 0.0
        best_hit: tuple[DocumentChunk, UploadedDocument] | None = None
        for ch, doc in chunk_rows:
            hay = f"{ch.heading} {ch.content}".lower()
            overlap = sum(1 for k in kws if k in hay)
            score = overlap / max(1, len(kws))
            if unit_id and ch.unit_id == unit_id:
                score += 0.15
            if concept_title.lower() in hay:
                score += 0.35
            if score > best_score:
                best_score = score
                best_hit = (ch, doc)
        if best_hit and best_score >= 0.35:
            ch, doc = best_hit
            snippet = ch.content[:260].strip()
            return doc.id, doc.title, int(ch.page_number), snippet
        return None, "", None, ""

    created_nodes = 0
    order_cursor = len(existing_nodes)

    # 1. Create concept nodes from Syllabus Units & Topics
    units = db.query(Unit).filter(Unit.subject_id == subject_id).order_by(Unit.unit_number.asc()).all()
    for unit in units:
        topics = db.query(Topic).filter(Topic.unit_id == unit.id).order_by(Topic.order_index.asc()).all()
        unit_prev_node: ConceptNode | None = None
        for t in topics:
            clean = _clean_concept_title(t.title)
            if not clean:
                continue
            key = clean.lower()
            if key in by_title:
                node = by_title[key]
                # Backfill textbook anchor if missing
                if node.textbook_page is None:
                    doc_id, doc_title, page_no, snippet = _find_best_textbook_anchor(clean, unit.id)
                    if doc_id:
                        node.source_document_id = doc_id
                        node.textbook_source = doc_title
                        node.textbook_page = page_no
                        if not node.description:
                            node.description = snippet
            else:
                doc_id, doc_title, page_no, snippet = _find_best_textbook_anchor(clean, unit.id)
                kws = extract_keywords(f"{unit.title} {clean} {snippet}", top_n=8)
                initial_state = (
                    "covered"
                    if t.coverage_status == "covered"
                    else "partial"
                    if t.coverage_status == "partially_covered"
                    else "pending"
                )
                node = ConceptNode(
                    subject_id=subject_id,
                    unit_id=unit.id,
                    topic_id=t.id,
                    title=clean,
                    subtopic=unit.title,
                    description=snippet,
                    keywords=kws,
                    source_document_id=doc_id,
                    textbook_source=doc_title,
                    textbook_page=page_no,
                    coverage_state=initial_state,
                    confidence_score=0.0,
                    order_index=order_cursor,
                    is_approved=True,
                    source_scope=source_scope,
                )
                db.add(node)
                db.flush()
                by_title[key] = node
                created_nodes += 1
                order_cursor += 1

            # Create child ConceptNodes for Subtopics under this Topic
            subtopics = db.query(Subtopic).filter(Subtopic.topic_id == t.id).order_by(Subtopic.order_index.asc()).all()
            for sub in subtopics:
                sub_clean = _clean_concept_title(sub.title)
                if not sub_clean or sub_clean.lower() in by_title:
                    continue
                s_doc_id, s_doc_title, s_page_no, s_snippet = _find_best_textbook_anchor(sub_clean, unit.id)
                sub_node = ConceptNode(
                    subject_id=subject_id,
                    unit_id=unit.id,
                    topic_id=t.id,
                    subtopic_id=sub.id,
                    parent_concept_id=node.id,
                    title=sub_clean,
                    subtopic=clean,
                    description=s_snippet,
                    keywords=extract_keywords(f"{clean} {sub_clean} {s_snippet}", top_n=8),
                    source_document_id=s_doc_id,
                    textbook_source=s_doc_title,
                    textbook_page=sub.page_number or s_page_no,
                    coverage_state="pending",
                    confidence_score=0.0,
                    order_index=order_cursor,
                    is_approved=True,
                    source_scope=source_scope,
                )
                db.add(sub_node)
                db.flush()
                by_title[sub_clean.lower()] = sub_node
                created_nodes += 1
                order_cursor += 1
                _ensure_edge(
                    db=db,
                    subject_id=subject_id,
                    source_id=sub_node.id,
                    target_id=node.id,
                    label="part_of",
                    source_kind="textbook",
                    confidence=0.95,
                )

            # Create sequential syllabus prerequisite edge within unit
            if unit_prev_node is not None and unit_prev_node.id != node.id:
                _ensure_edge(
                    db=db,
                    subject_id=subject_id,
                    source_id=unit_prev_node.id,
                    target_id=node.id,
                    label="precedes",
                    source_kind="textbook",
                    confidence=0.85,
                )
            unit_prev_node = node

    # 2. Extract textbook section headings ONLY when no Units/Topics exist yet (never pollute an approved syllabus)
    seen_headings: set[str] = set()
    if len(units) == 0:
        for ch, doc in chunk_rows:
            hd = _clean_concept_title(ch.heading)
            if not hd or len(hd) < 4 or hd.lower() in seen_headings or hd.lower() in by_title:
                continue
            seen_headings.add(hd.lower())
            node = ConceptNode(
                subject_id=subject_id,
                unit_id=ch.unit_id,
                title=hd,
                subtopic=ch.chapter or doc.title,
                description=ch.content[:260].strip(),
                keywords=extract_keywords(f"{hd} {ch.content}", top_n=8),
                source_document_id=doc.id,
                textbook_source=doc.title,
                textbook_page=int(ch.page_number),
                coverage_state="pending",
                confidence_score=0.0,
                order_index=order_cursor,
                is_approved=False,
                source_scope="textbook_derived",
            )
            db.add(node)
            db.flush()
            by_title[hd.lower()] = node
            created_nodes += 1
            order_cursor += 1
            if len(seen_headings) >= 24:
                break

    db.commit()

    # 3. Link concepts sharing the same textbook document & nearby pages as textbook relationships
    all_nodes = (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == subject_id)
        .order_by(ConceptNode.order_index.asc())
        .all()
    )
    created_edges = 0
    for i, n1 in enumerate(all_nodes):
        k1 = set(n1.keywords or extract_keywords(n1.title))
        for n2 in all_nodes[i + 1 :]:
            k2 = set(n2.keywords or extract_keywords(n2.title))
            same_page_band = (
                n1.source_document_id
                and n1.source_document_id == n2.source_document_id
                and n1.textbook_page is not None
                and n2.textbook_page is not None
                and abs(n1.textbook_page - n2.textbook_page) <= 2
            )
            shared_kw = len(k1 & k2)
            if same_page_band and shared_kw >= 2:
                if _ensure_edge(
                    db=db,
                    subject_id=subject_id,
                    source_id=n1.id,
                    target_id=n2.id,
                    label="co_occurs_in_textbook",
                    source_kind="textbook",
                    confidence=0.72,
                ):
                    created_edges += 1

    db.commit()
    graph = serialize_subject_concept_graph(db, subject_id)
    graph["created_nodes"] = created_nodes
    graph["created_edges"] = created_edges
    return graph


def _ensure_edge(
    db: Session,
    subject_id: str,
    source_id: str,
    target_id: str,
    label: str,
    source_kind: str,
    confidence: float,
) -> bool:
    exists = (
        db.query(ConceptRelationship)
        .filter(
            ConceptRelationship.subject_id == subject_id,
            ConceptRelationship.source_concept_id == source_id,
            ConceptRelationship.target_concept_id == target_id,
            ConceptRelationship.source_kind == source_kind,
        )
        .first()
    )
    if exists is not None:
        return False
    db.add(
        ConceptRelationship(
            subject_id=subject_id,
            source_concept_id=source_id,
            target_concept_id=target_id,
            relationship_label=label,
            source_kind=source_kind,
            confidence=confidence,
            approval_status="approved" if source_kind == "textbook" else "proposed",
        )
    )
    return True


def serialize_subject_concept_graph(
    db: Session,
    subject_id: str,
    session_id: str | None = None,
) -> dict[str, Any]:
    """Serializes the full SA-PCG graph with coverage summary, PYQ counts, and separated edge kinds."""
    nodes = (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == subject_id)
        .order_by(ConceptNode.order_index.asc(), ConceptNode.created_at.asc())
        .all()
    )
    edges = (
        db.query(ConceptRelationship)
        .filter(ConceptRelationship.subject_id == subject_id)
        .order_by(ConceptRelationship.created_at.asc())
        .all()
    )
    unit_map = {u.id: u for u in db.query(Unit).filter(Unit.subject_id == subject_id).all()}

    # Count mapped Previous-Year Questions vs AI Practice Questions per concept
    mappings = (
        db.query(QuestionConceptMapping, ExamQuestion)
        .join(ExamQuestion, ExamQuestion.id == QuestionConceptMapping.question_id)
        .filter(ExamQuestion.subject_id == subject_id)
        .all()
    )
    pyq_by_concept: dict[str, list[dict[str, Any]]] = {}
    ai_q_by_concept: dict[str, list[dict[str, Any]]] = {}
    for qm, eq in mappings:
        entry = {
            "id": eq.id,
            "question_text": eq.question_text,
            "question_origin": eq.question_origin,
            "exam_year": eq.exam_year,
            "marks": eq.marks,
            "page_number": eq.page_number,
            "source_reference": eq.source_reference,
            "teacher_approved": eq.teacher_approved,
            "is_teacher_verified": qm.is_teacher_verified,
            "relevance_score": qm.relevance_score,
        }
        if eq.question_origin == "previous_year":
            pyq_by_concept.setdefault(qm.concept_id, []).append(entry)
        else:
            ai_q_by_concept.setdefault(qm.concept_id, []).append(entry)

    figs = db.query(TextbookFigure).filter(TextbookFigure.subject_id == subject_id).all()
    figs_by_doc_page: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for f in figs:
        figs_by_doc_page.setdefault((f.document_id, f.page_number), []).append(
            {
                "id": f.id,
                "document_id": f.document_id,
                "page_number": f.page_number,
                "figure_label": f.figure_label,
                "caption": f.caption,
                "kind": f.kind,
                "image_url": f"/api/documents/figures/{f.id}/image",
            }
        )

    serialized_nodes = []
    counts = {"pending": 0, "partial": 0, "covered": 0}
    teaching_state_counts = {st: 0 for st in PTAVO_TEACHING_STATES}
    for n in nodes:
        state = n.coverage_state if n.coverage_state in counts else "pending"
        counts[state] += 1
        t_state = (getattr(n, "teaching_state", "") or "").upper()
        if t_state not in teaching_state_counts:
            t_state = map_coverage_to_teaching(state)
        teaching_state_counts[t_state] += 1
        u = unit_map.get(n.unit_id) if n.unit_id else None
        matched_figs = (
            figs_by_doc_page.get((n.source_document_id, n.textbook_page), [])
            if n.source_document_id and n.textbook_page
            else []
        )
        serialized_nodes.append(
            {
                "id": n.id,
                "subject_id": n.subject_id,
                "unit_id": n.unit_id,
                "unit_title": f"Unit {u.unit_number}: {u.title}" if u else "",
                "topic_id": n.topic_id,
                "parent_concept_id": getattr(n, "parent_concept_id", None),
                "title": n.title,
                "subtopic": n.subtopic,
                "description": n.description,
                "teacher_explanation": getattr(n, "teacher_explanation", "") or "",
                "associated_viz_type": getattr(n, "associated_viz_type", "") or "",
                "keywords": n.keywords or [],
                "source_document_id": n.source_document_id,
                "textbook_source": n.textbook_source,
                "textbook_page": n.textbook_page,
                "textbook_figures": matched_figs,
                "coverage_state": state,
                "teaching_state": t_state,
                "confidence_score": round(float(n.confidence_score or 0.0), 3),
                "is_teacher_confirmed": n.is_teacher_confirmed,
                "evidence_count": n.evidence_count,
                "evidence_timestamps": n.evidence_timestamps or [],
                "previous_year_questions": pyq_by_concept.get(n.id, []),
                "ai_practice_questions": ai_q_by_concept.get(n.id, []),
                "order_index": n.order_index,
            }
        )

    serialized_edges = [
        {
            "id": e.id,
            "source_concept_id": e.source_concept_id,
            "target_concept_id": e.target_concept_id,
            "relationship_label": e.relationship_label,
            "source_kind": e.source_kind,  # textbook | lecture
            "session_id": e.session_id,
            "transcript_segment_id": e.transcript_segment_id,
            "timestamp_sec": e.timestamp_sec,
            "confidence": round(float(e.confidence or 0.0), 3),
            "approval_status": e.approval_status,
        }
        for e in edges
        if e.approval_status != "rejected"
    ]

    layout_info = compute_graph_layout(serialized_nodes, serialized_edges)
    for node_dict in serialized_nodes:
        pos = layout_info["positions"].get(str(node_dict["id"]))
        if pos:
            node_dict["x"] = pos["x"]
            node_dict["y"] = pos["y"]
            node_dict["depth"] = pos["depth"]
            node_dict["in_degree"] = pos["in_degree"]
            node_dict["out_degree"] = pos["out_degree"]

    total = len(serialized_nodes)
    progress_pct = round(((counts["covered"] + 0.5 * counts["partial"]) / total) * 100, 1) if total > 0 else 0.0

    return {
        "subject_id": subject_id,
        "session_id": session_id,
        "total_concepts": total,
        "counts": counts,
        "teaching_state_counts": teaching_state_counts,
        "coverage_pct": progress_pct,
        "nodes": serialized_nodes,
        "edges": serialized_edges,
        "layout_meta": layout_info["canvas"],
        "graph_metrics": layout_info["graph_metrics"],
    }
