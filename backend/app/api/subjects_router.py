from __future__ import annotations

from datetime import datetime, timezone
import hashlib
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.schemas import SubjectCreate, SubjectUpdate, TopicCoverageUpdate, TopicCreate, UnitCreate
from app.config import get_settings
from app.database.models import (
    DocumentChunk,
    ExtractedSyllabusDraft,
    Subject,
    Subtopic,
    Syllabus,
    TextbookFigure,
    Topic,
    Unit,
    UploadedDocument,
)
from app.database.session import get_db
from app.rag.hybrid_rag import hybrid_rag
from app.rag.multimodal_ingest import extract_multimodal_from_pdf
from app.rag.pdf_ingest import (
    compute_hierarchy_diff,
    extract_pdf_chunks,
    extract_syllabus_topics,
    extract_textbook_hierarchy,
)
from app.sapcg.graph_builder import build_initial_concept_graph
from app.sapcg.questions import ingest_question_paper_pdf
from app.security.crypto import validate_and_save_upload
from app.utils.logger import get_logger

logger = get_logger("api.subjects")

router = APIRouter(prefix="/api/subjects", tags=["subjects"])


def _serialize_subject(subject: Subject) -> dict[str, Any]:
    units_data = []
    total_topics = 0
    covered_topics = 0
    for u in sorted(subject.units, key=lambda x: x.unit_number):
        topics_list = []
        for t in sorted(u.topics, key=lambda x: x.order_index):
            total_topics += 1
            if t.coverage_status == "covered":
                covered_topics += 1
            elif t.coverage_status == "partially_covered":
                covered_topics += 0.5
            topics_list.append(
                {
                    "id": t.id,
                    "unit_id": t.unit_id,
                    "title": t.title,
                    "order_index": t.order_index,
                    "coverage_status": t.coverage_status,
                    "is_estimated_coverage": t.is_estimated_coverage,
                }
            )
        units_data.append(
            {
                "id": u.id,
                "subject_id": u.subject_id,
                "unit_number": u.unit_number,
                "title": u.title,
                "description": u.description,
                "topics": topics_list,
            }
        )

    progress_pct = round((covered_topics / total_topics) * 100, 1) if total_topics > 0 else 0.0
    docs_data = [
        {
            "id": d.id,
            "subject_id": d.subject_id,
            "unit_id": d.unit_id,
            "chapter": d.chapter,
            "doc_type": d.doc_type,
            "title": d.title,
            "original_filename": d.original_filename,
            "file_size_bytes": d.file_size_bytes,
            "page_count": d.page_count,
            "chunk_count": d.chunk_count,
            "indexing_status": d.indexing_status,
            "indexing_error": d.indexing_error,
            "created_at": d.created_at.isoformat() if d.created_at else "",
        }
        for d in sorted(subject.documents, key=lambda x: x.created_at, reverse=True)
    ]

    return {
        "id": subject.id,
        "name": subject.name,
        "code": subject.code,
        "department": subject.department,
        "semester": subject.semester,
        "class_year": subject.class_year,
        "teacher_name": subject.teacher_name,
        "institution_name": subject.institution_name,
        "course_details": subject.course_details,
        "unit_count": len(units_data),
        "topic_count": total_topics,
        "syllabus_progress_pct": progress_pct,
        "document_count": len(docs_data),
        "units": units_data,
        "documents": docs_data,
        "syllabi": [
            {
                "id": s.id,
                "title": s.title,
                "academic_year": s.academic_year,
                "source_document_id": s.source_document_id,
                "parsed_topics": s.parsed_topics,
            }
            for s in subject.syllabi
        ],
        "created_at": subject.created_at.isoformat() if subject.created_at else "",
    }


@router.get("")
def list_subjects(db: Session = Depends(get_db)):
    subjects = db.query(Subject).order_by(Subject.created_at.desc()).all()
    return [_serialize_subject(s) for s in subjects]


@router.post("")
def create_subject(req: SubjectCreate, db: Session = Depends(get_db)):
    subject = Subject(**req.model_dump())
    db.add(subject)
    db.commit()
    db.refresh(subject)
    return _serialize_subject(subject)


@router.get("/{subject_id}")
def get_subject(subject_id: str, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    return _serialize_subject(subject)


@router.put("/{subject_id}")
def update_subject(subject_id: str, req: SubjectUpdate, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    for k, v in req.model_dump(exclude_none=True).items():
        setattr(subject, k, v)
    db.commit()
    db.refresh(subject)
    return _serialize_subject(subject)


@router.delete("/{subject_id}")
def delete_subject(subject_id: str, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    for doc in subject.documents:
        hybrid_rag.delete_document_vectors(doc.id)
        try:
            Path(doc.file_path).unlink(missing_ok=True)
        except OSError:
            pass
    db.delete(subject)
    db.commit()
    return {"deleted": True, "subject_id": subject_id}


@router.post("/{subject_id}/units")
def create_unit(subject_id: str, req: UnitCreate, db: Session = Depends(get_db)):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")
    unit = Unit(subject_id=subject_id, **req.model_dump())
    db.add(unit)
    db.commit()
    db.refresh(subject)
    return _serialize_subject(subject)


@router.delete("/{subject_id}/units/{unit_id}")
def delete_unit(subject_id: str, unit_id: str, db: Session = Depends(get_db)):
    unit = db.query(Unit).filter(Unit.id == unit_id, Unit.subject_id == subject_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Unit not found.")
    db.delete(unit)
    db.commit()
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    return _serialize_subject(subject)


@router.post("/{subject_id}/units/{unit_id}/topics")
def create_topic(subject_id: str, unit_id: str, req: TopicCreate, db: Session = Depends(get_db)):
    unit = db.query(Unit).filter(Unit.id == unit_id, Unit.subject_id == subject_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Unit not found.")
    topic = Topic(unit_id=unit_id, title=req.title, order_index=req.order_index)
    db.add(topic)
    db.commit()
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    return _serialize_subject(subject)


@router.patch("/topics/{topic_id}/coverage")
def update_topic_coverage(topic_id: str, req: TopicCoverageUpdate, db: Session = Depends(get_db)):
    topic = db.query(Topic).filter(Topic.id == topic_id).first()
    if not topic:
        raise HTTPException(status_code=404, detail="Topic not found.")
    topic.coverage_status = req.coverage_status
    topic.is_estimated_coverage = req.is_estimated_coverage
    db.commit()
    return {
        "id": topic.id,
        "coverage_status": topic.coverage_status,
        "is_estimated_coverage": topic.is_estimated_coverage,
    }


@router.post("/{subject_id}/documents")
async def upload_subject_document(
    subject_id: str,
    file: UploadFile = File(...),
    doc_type: str = Form("textbook"),
    title: str = Form(""),
    unit_id: str = Form(""),
    chapter: str = Form(""),
    exam_year: str = Form(""),
    exam_term: str = Form(""),
    db: Session = Depends(get_db),
):
    subject = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")

    settings = get_settings()
    dest_dir = settings.resolved_storage_dir / "textbooks" / subject_id
    saved_path, size_bytes, safe_name = await validate_and_save_upload(
        file,
        dest_dir=dest_dir,
        allowed_extensions=[".pdf"],
        max_size_bytes=settings.max_pdf_size_mb * 1024 * 1024,
    )

    doc_title = title.strip() or Path(safe_name).stem.replace("_", " ")
    file_hash = hashlib.sha256(saved_path.read_bytes()).hexdigest()
    existing_dup = (
        db.query(UploadedDocument)
        .filter(
            UploadedDocument.subject_id == subject_id,
            UploadedDocument.content_hash == file_hash,
            UploadedDocument.indexing_status == "indexed",
        )
        .first()
    )
    if existing_dup is not None:
        try:
            saved_path.unlink(missing_ok=True)
        except Exception:
            pass
        return {
            "id": existing_dup.id,
            "subject_id": existing_dup.subject_id,
            "title": existing_dup.title,
            "doc_type": existing_dup.doc_type,
            "page_count": existing_dup.page_count,
            "chunk_count": existing_dup.chunk_count,
            "indexing_status": existing_dup.indexing_status,
            "indexing_error": existing_dup.indexing_error,
            "duplicate_detected": True,
        }

    doc = UploadedDocument(
        subject_id=subject_id,
        unit_id=unit_id.strip() or None,
        chapter=chapter.strip(),
        doc_type=doc_type,
        title=doc_title,
        original_filename=safe_name,
        file_path=str(saved_path),
        file_size_bytes=size_bytes,
        content_hash=file_hash,
        indexing_status="processing",
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)

    try:
        page_count, chunks, _headings = extract_pdf_chunks(saved_path)
        figures, extra_chunks = extract_multimodal_from_pdf(
            saved_path,
            subject_id=subject_id,
            document_id=doc.id,
            start_chunk_index=len(chunks),
        )
        all_chunks = list(chunks) + list(extra_chunks)
        for ch in all_chunks:
            db.add(
                DocumentChunk(
                    document_id=doc.id,
                    subject_id=subject_id,
                    unit_id=doc.unit_id,
                    chapter=doc.chapter,
                    heading=ch.heading,
                    page_number=ch.page_number,
                    chunk_index=ch.chunk_index,
                    content=ch.content,
                )
            )
        for fig in figures:
            db.add(
                TextbookFigure(
                    subject_id=subject_id,
                    document_id=doc.id,
                    unit_id=doc.unit_id,
                    page_number=fig.page_number,
                    figure_label=fig.figure_label,
                    caption=fig.caption,
                    kind=fig.kind,
                    image_path=fig.image_path,
                    related_text=fig.related_text,
                    keywords=fig.keywords,
                    width=fig.width,
                    height=fig.height,
                )
            )
        doc.page_count = page_count
        doc.chunk_count = len(all_chunks)
        db.commit()

        hybrid_rag.index_document_chunks(db, doc)
        doc.indexing_status = "indexed"

        # Automatically extract structured hierarchy for teacher review (without silently overwriting official syllabus)
        draft_id: str | None = None
        if doc_type in ("textbook", "syllabus"):
            scope = "official_syllabus" if doc_type == "syllabus" else "textbook_derived"
            extracted_hierarchy = extract_textbook_hierarchy(
                saved_path,
                source_scope=scope,
                filename_hint=f"{doc_title} {safe_name}",
            )
            if extracted_hierarchy:
                prev_approved = (
                    db.query(ExtractedSyllabusDraft)
                    .filter(
                        ExtractedSyllabusDraft.subject_id == subject_id,
                        ExtractedSyllabusDraft.status == "approved",
                    )
                    .order_by(ExtractedSyllabusDraft.approved_at.desc())
                    .first()
                )
                diff_summary = (
                    compute_hierarchy_diff(prev_approved.hierarchy_json or [], extracted_hierarchy)
                    if prev_approved
                    else {}
                )
                draft = ExtractedSyllabusDraft(
                    subject_id=subject_id,
                    document_id=doc.id,
                    source_scope=scope,
                    status="pending_review",
                    hierarchy_json=extracted_hierarchy,
                    diff_summary_json=diff_summary,
                )
                db.add(draft)
                db.flush()
                draft_id = draft.id

        # If syllabus PDF, also parse units & topics automatically if none exist yet
        if doc_type == "syllabus":
            parsed_units = extract_syllabus_topics(saved_path)
            syllabus = Syllabus(
                subject_id=subject_id,
                title=doc_title,
                academic_year=subject.class_year,
                source_document_id=doc.id,
                parsed_topics=parsed_units,
            )
            db.add(syllabus)
            if parsed_units and len(subject.units) == 0:
                for idx, u_item in enumerate(parsed_units, start=1):
                    new_unit = Unit(
                        subject_id=subject_id,
                        unit_number=idx,
                        title=str(u_item.get("title", f"Unit {idx}")),
                    )
                    db.add(new_unit)
                    db.flush()
                    for t_idx, t_title in enumerate(u_item.get("topics", [])):
                        db.add(Topic(unit_id=new_unit.id, title=str(t_title), order_index=t_idx))
        db.commit()

        # Module A / Module G integration
        if doc_type in ("syllabus", "textbook", "notes", "reference"):
            build_initial_concept_graph(db, subject_id)
        elif doc_type == "question_paper":
            ingest_question_paper_pdf(
                db=db,
                subject=subject,
                document=doc,
                pdf_path=saved_path,
                exam_year=exam_year,
                exam_term=exam_term,
            )
    except Exception as exc:
        logger.exception("PDF indexing failed for doc=%s", doc.id)
        doc.indexing_status = "failed"
        doc.indexing_error = str(exc)
        db.commit()

    db.refresh(doc)
    return {
        "id": doc.id,
        "subject_id": doc.subject_id,
        "title": doc.title,
        "doc_type": doc.doc_type,
        "page_count": doc.page_count,
        "chunk_count": doc.chunk_count,
        "indexing_status": doc.indexing_status,
        "indexing_error": doc.indexing_error,
        "syllabus_draft_id": locals().get("draft_id"),
    }


@router.get("/{subject_id}/syllabus-drafts")
def list_syllabus_drafts(subject_id: str, db: Session = Depends(get_db)):
    drafts = (
        db.query(ExtractedSyllabusDraft)
        .filter(ExtractedSyllabusDraft.subject_id == subject_id)
        .order_by(ExtractedSyllabusDraft.created_at.desc())
        .all()
    )
    return [
        {
            "id": d.id,
            "subject_id": d.subject_id,
            "document_id": d.document_id,
            "source_scope": d.source_scope,
            "status": d.status,
            "hierarchy": d.hierarchy_json or [],
            "diff_summary": d.diff_summary_json or {},
            "reviewed_by": d.reviewed_by,
            "approved_at": d.approved_at.isoformat() if d.approved_at else None,
            "created_at": d.created_at.isoformat() if d.created_at else "",
        }
        for d in drafts
    ]


@router.put("/syllabus-drafts/{draft_id}")
def update_syllabus_draft(draft_id: str, payload: dict[str, Any], db: Session = Depends(get_db)):
    draft = db.query(ExtractedSyllabusDraft).filter(ExtractedSyllabusDraft.id == draft_id).first()
    if not draft:
        raise HTTPException(status_code=404, detail="Syllabus draft not found.")
    hierarchy = payload.get("hierarchy")
    if isinstance(hierarchy, list):
        draft.hierarchy_json = hierarchy
    if payload.get("source_scope") in ("official_syllabus", "textbook_derived"):
        draft.source_scope = payload["source_scope"]
    db.commit()
    db.refresh(draft)
    return {
        "id": draft.id,
        "status": draft.status,
        "source_scope": draft.source_scope,
        "hierarchy": draft.hierarchy_json or [],
    }


@router.post("/syllabus-drafts/{draft_id}/approve")
def approve_syllabus_draft(draft_id: str, payload: dict[str, Any] | None = None, db: Session = Depends(get_db)):
    draft = db.query(ExtractedSyllabusDraft).filter(ExtractedSyllabusDraft.id == draft_id).first()
    if not draft:
        raise HTTPException(status_code=404, detail="Syllabus draft not found.")
    payload = payload or {}
    if isinstance(payload.get("hierarchy"), list):
        draft.hierarchy_json = payload["hierarchy"]

    subject = db.query(Subject).filter(Subject.id == draft.subject_id).first()
    if not subject:
        raise HTTPException(status_code=404, detail="Subject not found.")

    # Mark previous approved drafts superseded (while preserving existing manual Units/Topics/Progress)
    db.query(ExtractedSyllabusDraft).filter(
        ExtractedSyllabusDraft.subject_id == draft.subject_id,
        ExtractedSyllabusDraft.id != draft.id,
        ExtractedSyllabusDraft.status == "approved",
    ).update({"status": "superseded"})

    existing_units = {u.title.lower().strip(): u for u in db.query(Unit).filter(Unit.subject_id == draft.subject_id).all()}
    doc_chunks = db.query(DocumentChunk).filter(DocumentChunk.document_id == draft.document_id).all()

    created_units = 0
    created_topics = 0
    created_subtopics = 0

    for u_idx, u_item in enumerate(draft.hierarchy_json or [], start=1):
        u_title = str(u_item.get("title") or f"Unit {u_idx}").strip()[:240]
        if not u_title:
            continue
        unit_row = existing_units.get(u_title.lower())
        if unit_row is None:
            unit_row = Unit(subject_id=draft.subject_id, unit_number=u_idx, title=u_title)
            db.add(unit_row)
            db.flush()
            existing_units[u_title.lower()] = unit_row
            created_units += 1

        existing_topics = {
            t.title.lower().strip(): t for t in db.query(Topic).filter(Topic.unit_id == unit_row.id).all()
        }
        for t_idx, t_item in enumerate(u_item.get("topics") or []):
            t_title = str(t_item.get("title") or "").strip()[:240]
            if not t_title:
                continue
            topic_row = existing_topics.get(t_title.lower())
            if topic_row is None:
                topic_row = Topic(unit_id=unit_row.id, title=t_title, order_index=t_idx)
                db.add(topic_row)
                db.flush()
                existing_topics[t_title.lower()] = topic_row
                created_topics += 1

            t_page = t_item.get("page_number")
            existing_subs = {
                s.title.lower().strip(): s for s in db.query(Subtopic).filter(Subtopic.topic_id == topic_row.id).all()
            }
            for s_idx, s_item in enumerate(t_item.get("subtopics") or []):
                s_title = str(s_item.get("title") or "").strip()[:240]
                if not s_title:
                    continue
                if s_title.lower() not in existing_subs:
                    sub_row = Subtopic(
                        topic_id=topic_row.id,
                        title=s_title,
                        order_index=s_idx,
                        page_number=s_item.get("page_number") or t_page,
                    )
                    db.add(sub_row)
                    db.flush()
                    existing_subs[s_title.lower()] = sub_row
                    created_subtopics += 1

            # Associate DocumentChunks on matching page / heading with unit_id & topic_id for scoped Hybrid RAG
            for ch in doc_chunks:
                if (t_page and ch.page_number == int(t_page)) or (t_title.lower() in (ch.heading or "").lower()):
                    ch.unit_id = unit_row.id
                    ch.topic_id = topic_row.id

    draft.status = "approved"
    draft.reviewed_by = str(payload.get("reviewed_by") or subject.teacher_name or "Teacher")
    draft.approved_at = datetime.now(timezone.utc)
    db.commit()

    graph = build_initial_concept_graph(db, draft.subject_id, source_scope=draft.source_scope)
    return {
        "approved": True,
        "draft_id": draft.id,
        "source_scope": draft.source_scope,
        "created_units": created_units,
        "created_topics": created_topics,
        "created_subtopics": created_subtopics,
        "concept_graph": graph,
    }


@router.post("/documents/{doc_id}/reprocess")
def reprocess_document_hierarchy(doc_id: str, db: Session = Depends(get_db)):
    doc = db.query(UploadedDocument).filter(UploadedDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    scope = "official_syllabus" if doc.doc_type == "syllabus" else "textbook_derived"
    extracted = extract_textbook_hierarchy(Path(doc.file_path), source_scope=scope)
    prev_approved = (
        db.query(ExtractedSyllabusDraft)
        .filter(
            ExtractedSyllabusDraft.subject_id == doc.subject_id,
            ExtractedSyllabusDraft.status == "approved",
        )
        .order_by(ExtractedSyllabusDraft.approved_at.desc())
        .first()
    )
    diff_summary = compute_hierarchy_diff(prev_approved.hierarchy_json or [], extracted) if prev_approved else {}
    draft = ExtractedSyllabusDraft(
        subject_id=doc.subject_id,
        document_id=doc.id,
        source_scope=scope,
        status="pending_review",
        hierarchy_json=extracted,
        diff_summary_json=diff_summary,
    )
    db.add(draft)
    db.commit()
    db.refresh(draft)
    return {
        "draft_id": draft.id,
        "status": draft.status,
        "source_scope": draft.source_scope,
        "hierarchy": draft.hierarchy_json or [],
        "diff_summary": draft.diff_summary_json or {},
    }


@router.get("/documents/all")
def list_all_documents(db: Session = Depends(get_db)):
    docs = (
        db.query(UploadedDocument, Subject.name, Subject.code)
        .join(Subject, Subject.id == UploadedDocument.subject_id)
        .order_by(UploadedDocument.created_at.desc())
        .all()
    )
    return [
        {
            "id": d.id,
            "subject_id": d.subject_id,
            "subject_name": s_name,
            "subject_code": s_code,
            "unit_id": d.unit_id,
            "chapter": d.chapter,
            "doc_type": d.doc_type,
            "title": d.title,
            "original_filename": d.original_filename,
            "file_size_bytes": d.file_size_bytes,
            "page_count": d.page_count,
            "chunk_count": d.chunk_count,
            "indexing_status": d.indexing_status,
            "indexing_error": d.indexing_error,
            "created_at": d.created_at.isoformat() if d.created_at else "",
        }
        for d, s_name, s_code in docs
    ]


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, db: Session = Depends(get_db)):
    doc = db.query(UploadedDocument).filter(UploadedDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    hybrid_rag.delete_document_vectors(doc.id)
    try:
        Path(doc.file_path).unlink(missing_ok=True)
    except OSError:
        pass
    db.delete(doc)
    db.commit()
    return {"deleted": True, "document_id": doc_id}


@router.get("/documents/{doc_id}/file")
def download_uploaded_document(doc_id: str, db: Session = Depends(get_db)):
    doc = db.query(UploadedDocument).filter(UploadedDocument.id == doc_id).first()
    if not doc or not Path(doc.file_path).exists():
        raise HTTPException(status_code=404, detail="Document file not found.")
    return FileResponse(doc.file_path, media_type="application/pdf", filename=doc.original_filename)


@router.get("/{subject_id}/search")
def search_subject_knowledge(
    subject_id: str,
    q: str = Query(..., min_length=2),
    textbook_id: str | None = None,
    unit_id: str | None = None,
    chapter: str = "",
    db: Session = Depends(get_db),
):
    return hybrid_rag.retrieve(
        db=db,
        subject_id=subject_id,
        query=q,
        selected_textbook_id=textbook_id,
        unit_id=unit_id,
        chapter=chapter,
    )
