from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.schemas import SubjectCreate, SubjectUpdate, TopicCoverageUpdate, TopicCreate, UnitCreate
from app.config import get_settings
from app.database.models import DocumentChunk, Subject, Syllabus, TextbookFigure, Topic, Unit, UploadedDocument
from app.database.session import get_db
from app.rag.hybrid_rag import hybrid_rag
from app.rag.multimodal_ingest import extract_multimodal_from_pdf
from app.rag.pdf_ingest import extract_pdf_chunks, extract_syllabus_topics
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
    doc = UploadedDocument(
        subject_id=subject_id,
        unit_id=unit_id.strip() or None,
        chapter=chapter.strip(),
        doc_type=doc_type,
        title=doc_title,
        original_filename=safe_name,
        file_path=str(saved_path),
        file_size_bytes=size_bytes,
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
