from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.schemas import (
    AlignmentReviewRequest,
    ConceptNodeCreate,
    ConceptNodeUpdate,
    ConceptRelationshipCreate,
    ConceptRelationshipReview,
    PracticeQuestionsGenerateRequest,
    QuestionConceptMapRequest,
)
from app.database.models import (
    AIProviderConfiguration,
    ConceptAlignmentEvidence,
    ConceptCoverageHistory,
    ConceptNode,
    ConceptRelationship,
    ExamQuestion,
    LectureSession,
    QuestionConceptMapping,
    QuestionPaper,
    Subject,
)
from app.database.session import get_db
from app.sapcg.alignment import _sync_topic_coverage, apply_teacher_alignment_decision
from app.sapcg.graph_builder import build_initial_concept_graph, serialize_subject_concept_graph
from app.sapcg.questions import generate_ai_practice_questions
from app.ptavo.state_engine import map_coverage_to_teaching, map_teaching_to_coverage
from app.websocket.manager import ws_manager

router = APIRouter(prefix="/api/sapcg", tags=["sapcg"])


@router.post("/subjects/{subject_id}/graph/build")
def build_subject_graph(subject_id: str, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return build_initial_concept_graph(db, subject_id)


@router.get("/subjects/{subject_id}/graph")
def get_subject_graph(subject_id: str, session_id: str | None = None, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return serialize_subject_concept_graph(db, subject_id, session_id=session_id)


@router.post("/subjects/{subject_id}/concepts")
def create_concept_node(subject_id: str, req: ConceptNodeCreate, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    count = db.query(ConceptNode).filter(ConceptNode.subject_id == subject_id).count()
    t_state = req.teaching_state or map_coverage_to_teaching(req.coverage_state)
    c_state = map_teaching_to_coverage(t_state) if req.teaching_state else req.coverage_state
    node = ConceptNode(
        subject_id=subject_id,
        unit_id=req.unit_id or None,
        topic_id=req.topic_id or None,
        parent_concept_id=req.parent_concept_id or None,
        title=req.title.strip(),
        subtopic=req.subtopic.strip(),
        description=req.description.strip(),
        keywords=req.keywords,
        textbook_source=req.textbook_source.strip(),
        textbook_page=req.textbook_page,
        coverage_state=c_state,
        teaching_state=t_state,
        is_teacher_confirmed=True,
        order_index=count,
    )
    db.add(node)
    db.commit()
    return serialize_subject_concept_graph(db, subject_id)


@router.patch("/concepts/{concept_id}")
def update_concept_node(concept_id: str, req: ConceptNodeUpdate, db: Session = Depends(get_db)):
    node = db.query(ConceptNode).filter(ConceptNode.id == concept_id).first()
    if not node:
        raise HTTPException(status_code=404, detail="Concept node not found.")
    prev_state = node.coverage_state
    updates = req.model_dump(exclude_none=True)
    if "teaching_state" in updates and "coverage_state" not in updates:
        updates["coverage_state"] = map_teaching_to_coverage(updates["teaching_state"])
    elif "coverage_state" in updates and "teaching_state" not in updates:
        updates["teaching_state"] = map_coverage_to_teaching(updates["coverage_state"])
    for k, v in updates.items():
        setattr(node, k, v)
    effective_new = updates.get("coverage_state")
    if effective_new and effective_new != prev_state:
        db.add(
            ConceptCoverageHistory(
                concept_id=node.id,
                previous_state=prev_state,
                new_state=effective_new,
                reason="Updated manually by teacher",
                changed_by="teacher",
            )
        )
    _sync_topic_coverage(db, node)
    db.commit()
    return serialize_subject_concept_graph(db, node.subject_id)


@router.delete("/concepts/{concept_id}")
def delete_concept_node(concept_id: str, db: Session = Depends(get_db)):
    node = db.query(ConceptNode).filter(ConceptNode.id == concept_id).first()
    if not node:
        raise HTTPException(status_code=404, detail="Concept node not found.")
    subj_id = node.subject_id
    db.delete(node)
    db.commit()
    return serialize_subject_concept_graph(db, subj_id)


@router.post("/subjects/{subject_id}/relationships")
def create_concept_relationship(
    subject_id: str,
    req: ConceptRelationshipCreate,
    db: Session = Depends(get_db),
):
    rel = ConceptRelationship(
        subject_id=subject_id,
        source_concept_id=req.source_concept_id,
        target_concept_id=req.target_concept_id,
        relationship_label=req.relationship_label.strip(),
        source_kind=req.source_kind,
        confidence=1.0,
        approval_status="approved",
    )
    db.add(rel)
    db.commit()
    return serialize_subject_concept_graph(db, subject_id)


@router.patch("/relationships/{rel_id}")
async def review_concept_relationship(
    rel_id: str,
    req: ConceptRelationshipReview,
    db: Session = Depends(get_db),
):
    rel = db.query(ConceptRelationship).filter(ConceptRelationship.id == rel_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Relationship not found.")
    rel.approval_status = req.approval_status
    if req.relationship_label:
        rel.relationship_label = req.relationship_label.strip()
    db.commit()
    graph = serialize_subject_concept_graph(db, rel.subject_id, session_id=rel.session_id)
    if rel.session_id:
        await ws_manager.emit(rel.session_id, "concept_graph_updated", {"graph": graph})
    return graph


@router.get("/lectures/{session_id}/alignments")
def list_lecture_alignments(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    rows = (
        db.query(ConceptAlignmentEvidence, ConceptNode.title)
        .join(ConceptNode, ConceptNode.id == ConceptAlignmentEvidence.concept_id)
        .filter(ConceptAlignmentEvidence.session_id == session_id)
        .order_by(ConceptAlignmentEvidence.created_at.desc())
        .all()
    )
    return [
        {
            "id": ev.id,
            "session_id": ev.session_id,
            "concept_id": ev.concept_id,
            "concept_title": c_title,
            "similarity_score": ev.similarity_score,
            "confidence_tier": ev.confidence_tier,
            "proposed_state": ev.proposed_state,
            "approval_status": ev.approval_status,
            "corrected_concept_id": ev.corrected_concept_id,
            "evidence_excerpt": ev.evidence_excerpt,
            "rag_references": ev.rag_references or [],
            "timestamp_sec": ev.timestamp_sec,
            "created_at": ev.created_at.isoformat() if ev.created_at else "",
        }
        for ev, c_title in rows
    ]


@router.post("/alignments/{evidence_id}/review")
async def review_alignment_evidence(
    evidence_id: str,
    req: AlignmentReviewRequest,
    db: Session = Depends(get_db),
):
    try:
        result = apply_teacher_alignment_decision(
            db=db,
            evidence_id=evidence_id,
            action=req.action,
            corrected_concept_id=req.corrected_concept_id,
            target_coverage_state=req.target_coverage_state,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    ev = db.query(ConceptAlignmentEvidence).filter(ConceptAlignmentEvidence.id == evidence_id).first()
    if ev:
        session = db.query(LectureSession).filter(LectureSession.id == ev.session_id).first()
        if session and session.subject_id:
            graph = serialize_subject_concept_graph(db, session.subject_id, session_id=session.id)
            await ws_manager.emit(session.id, "concept_graph_updated", {"graph": graph})
    return result


@router.get("/subjects/{subject_id}/questions")
def list_subject_questions(subject_id: str, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")

    papers = (
        db.query(QuestionPaper)
        .filter(QuestionPaper.subject_id == subject_id)
        .order_by(QuestionPaper.created_at.desc())
        .all()
    )
    questions = (
        db.query(ExamQuestion)
        .filter(ExamQuestion.subject_id == subject_id)
        .order_by(ExamQuestion.created_at.desc())
        .all()
    )
    mappings = (
        db.query(QuestionConceptMapping, ConceptNode.title)
        .join(ConceptNode, ConceptNode.id == QuestionConceptMapping.concept_id)
        .filter(ConceptNode.subject_id == subject_id)
        .all()
    )
    map_by_q: dict[str, list[dict[str, Any]]] = {}
    for qm, c_title in mappings:
        map_by_q.setdefault(qm.question_id, []).append(
            {
                "concept_id": qm.concept_id,
                "concept_title": c_title,
                "relevance_score": qm.relevance_score,
                "is_teacher_verified": qm.is_teacher_verified,
            }
        )

    previous_year_questions = []
    ai_practice_questions = []
    for q in questions:
        serialized = {
            "id": q.id,
            "subject_id": q.subject_id,
            "question_paper_id": q.question_paper_id,
            "unit_id": q.unit_id,
            "question_text": q.question_text,
            "question_origin": q.question_origin,
            "exam_year": q.exam_year,
            "marks": q.marks,
            "page_number": q.page_number,
            "source_reference": q.source_reference,
            "teacher_approved": q.teacher_approved,
            "concepts": map_by_q.get(q.id, []),
            "created_at": q.created_at.isoformat() if q.created_at else "",
        }
        if q.question_origin == "previous_year":
            previous_year_questions.append(serialized)
        else:
            ai_practice_questions.append(serialized)

    return {
        "question_papers": [
            {
                "id": p.id,
                "title": p.title,
                "exam_year": p.exam_year,
                "exam_term": p.exam_term,
                "question_count": p.question_count,
                "created_at": p.created_at.isoformat() if p.created_at else "",
            }
            for p in papers
        ],
        "previous_year_questions": previous_year_questions,
        "ai_practice_questions": ai_practice_questions,
    }


@router.post("/questions/{question_id}/map")
def remap_question_to_concept(
    question_id: str,
    req: QuestionConceptMapRequest,
    db: Session = Depends(get_db),
):
    q = db.query(ExamQuestion).filter(ExamQuestion.id == question_id).first()
    if not q:
        raise HTTPException(status_code=404, detail="Question not found.")
    concept = db.query(ConceptNode).filter(ConceptNode.id == req.concept_id).first()
    if not concept:
        raise HTTPException(status_code=404, detail="Concept node not found.")

    db.query(QuestionConceptMapping).filter(QuestionConceptMapping.question_id == question_id).delete()
    db.add(
        QuestionConceptMapping(
            question_id=question_id,
            concept_id=req.concept_id,
            relevance_score=1.0,
            is_teacher_verified=req.is_teacher_verified,
        )
    )
    db.commit()
    return {"mapped": True, "question_id": question_id, "concept_id": req.concept_id}


@router.patch("/questions/{question_id}/approve")
def approve_ai_practice_question(question_id: str, approved: bool = True, db: Session = Depends(get_db)):
    q = db.query(ExamQuestion).filter(ExamQuestion.id == question_id).first()
    if not q:
        raise HTTPException(status_code=404, detail="Question not found.")
    q.teacher_approved = approved
    db.commit()
    return {"id": q.id, "teacher_approved": q.teacher_approved}


@router.post("/subjects/{subject_id}/practice-questions/generate")
async def generate_practice_questions_endpoint(
    subject_id: str,
    req: PracticeQuestionsGenerateRequest,
    db: Session = Depends(get_db),
):
    def_prov = db.query(AIProviderConfiguration).filter(AIProviderConfiguration.is_default.is_(True)).first()
    provider = def_prov.provider if def_prov else "gemini"
    try:
        items = await generate_ai_practice_questions(
            db=db,
            subject_id=subject_id,
            concept_id=req.concept_id,
            count=req.count,
            marks=req.marks,
            provider_name=provider,
        )
        return {"generated": items}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.delete("/questions/{question_id}")
def delete_exam_question(question_id: str, db: Session = Depends(get_db)):
    q = db.query(ExamQuestion).filter(ExamQuestion.id == question_id).first()
    if not q:
        raise HTTPException(status_code=404, detail="Question not found.")
    db.delete(q)
    db.commit()
    return {"deleted": True, "question_id": question_id}
