from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database.models import (
    AIProviderConfiguration,
    GeneratedContent,
    LectureSession,
    PDFDocument,
    Subject,
)
from app.database.session import check_db_health, get_db
from app.ocr.screen_ocr import screen_ocr
from app.rag.hybrid_rag import hybrid_rag
from app.stt.whisper_engine import stt_engine

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("")
def get_dashboard_summary(db: Session = Depends(get_db)):
    subjects = db.query(Subject).order_by(Subject.created_at.desc()).all()
    lectures = db.query(LectureSession).order_by(LectureSession.created_at.desc()).all()
    notes_count = db.query(GeneratedContent).filter(GeneratedContent.is_deleted.is_(False)).count()
    pdfs = db.query(PDFDocument).order_by(PDFDocument.created_at.desc()).limit(6).all()
    providers = db.query(AIProviderConfiguration).all()

    total_sec = sum(int(l.actual_duration_sec or 0) for l in lectures)
    hours_processed = round(total_sec / 3600.0, 1)

    default_provider = next((p for p in providers if p.is_default), None)
    subj_map = {s.id: s for s in subjects}

    recent_lectures = [
        {
            "id": l.id,
            "title": l.title,
            "subject_name": subj_map[l.subject_id].name if l.subject_id in subj_map else "General",
            "subject_code": subj_map[l.subject_id].code if l.subject_id in subj_map else "",
            "teacher_name": l.teacher_name,
            "lecture_date": l.lecture_date,
            "actual_duration_sec": l.actual_duration_sec,
            "status": l.status,
        }
        for l in lectures[:6]
    ]

    subject_cards = []
    for s in subjects[:6]:
        topics = [t for u in s.units for t in u.topics]
        total_t = len(topics)
        covered_t = sum(1.0 if t.coverage_status == "covered" else 0.5 if t.coverage_status == "partially_covered" else 0.0 for t in topics)
        subject_cards.append(
            {
                "id": s.id,
                "name": s.name,
                "code": s.code,
                "department": s.department,
                "unit_count": len(s.units),
                "document_count": len(s.documents),
                "syllabus_progress_pct": round((covered_t / total_t) * 100, 1) if total_t else 0.0,
            }
        )

    recent_documents = [
        {
            "id": p.id,
            "session_id": p.session_id,
            "title": p.title,
            "page_count": p.page_count,
            "created_at": p.created_at.isoformat() if p.created_at else "",
        }
        for p in pdfs
    ]

    return {
        "stats": {
            "total_lectures": len(lectures),
            "total_subjects": len(subjects),
            "generated_notes": notes_count,
            "hours_processed": hours_processed,
        },
        "recent_lectures": recent_lectures,
        "subjects": subject_cards,
        "recent_documents": recent_documents,
        "system_status": {
            "backend": "connected",
            "database": check_db_health(),
            "stt": stt_engine.status(),
            "rag": hybrid_rag.engine_status(),
            "ocr": screen_ocr.status(),
            "ai_provider": {
                "active": default_provider.provider if default_provider else "ollama",
                "model": default_provider.default_model if default_provider else "llama3.2",
                "status": default_provider.last_test_status if default_provider else "untested",
            },
        },
    }
