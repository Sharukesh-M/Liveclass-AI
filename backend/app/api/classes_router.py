from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database.models import (
    ClassSection,
    Classroom,
    ConceptNode,
    SectionConceptProgress,
    SectionSubjectAssignment,
    Subject,
    TimetableSlot,
    UnclassifiedConceptSuggestion,
)
from app.database.session import get_db

router = APIRouter(prefix="/api/classes", tags=["classes"])


def _compute_section_progress(db: Session, section_id: str, subject_id: str) -> dict[str, Any]:
    nodes = (
        db.query(ConceptNode)
        .filter(ConceptNode.subject_id == subject_id, ConceptNode.is_approved.is_(True))
        .order_by(ConceptNode.order_index.asc())
        .all()
    )
    prog_rows = (
        db.query(SectionConceptProgress)
        .filter(
            SectionConceptProgress.section_id == section_id,
            SectionConceptProgress.subject_id == subject_id,
        )
        .all()
    )
    prog_by_cid = {p.concept_id: p for p in prog_rows}

    covered = 0
    partial = 0
    pending = 0
    items: list[dict[str, Any]] = []
    last_completed: str | None = None
    recommended_partial: dict[str, Any] | None = None
    recommended_pending: dict[str, Any] | None = None

    for n in nodes:
        p = prog_by_cid.get(n.id)
        state = p.coverage_state if p else "pending"
        if state == "covered":
            covered += 1
            last_completed = n.title
        elif state == "partial":
            partial += 1
            if recommended_partial is None:
                recommended_partial = {
                    "concept_id": n.id,
                    "title": n.title,
                    "state": "partial",
                    "reason": f"Continue with {n.title}. This concept was partially covered in your previous class.",
                }
        else:
            pending += 1
            if recommended_pending is None:
                recommended_pending = {
                    "concept_id": n.id,
                    "title": n.title,
                    "state": "pending",
                    "reason": f"Next planned concept in syllabus order: {n.title}.",
                }
        items.append(
            {
                "concept_id": n.id,
                "title": n.title,
                "unit_id": n.unit_id,
                "topic_id": n.topic_id,
                "subtopic_id": getattr(n, "subtopic_id", None),
                "parent_concept_id": n.parent_concept_id,
                "textbook_page": n.textbook_page,
                "coverage_state": state,
                "teaching_state": p.teaching_state if p else "PENDING",
                "confidence_score": p.confidence_score if p else 0.0,
                "is_teacher_confirmed": p.is_teacher_confirmed if p else False,
            }
        )

    total = len(nodes)
    pct = round(((covered + 0.5 * partial) / total) * 100.0, 1) if total > 0 else 0.0
    recommended = recommended_partial or recommended_pending

    return {
        "section_id": section_id,
        "subject_id": subject_id,
        "total_concepts": total,
        "covered": covered,
        "partial": partial,
        "pending": pending,
        "progress_pct": pct,
        "last_completed_concept": last_completed,
        "recommended_next_concept": recommended,
        "concepts": items,
    }


@router.get("")
def list_classes(db: Session = Depends(get_db)):
    classes = db.query(Classroom).order_by(Classroom.created_at.desc()).all()
    subjects = {s.id: s for s in db.query(Subject).all()}
    out: list[dict[str, Any]] = []
    for cls in classes:
        secs_out = []
        for sec in cls.sections:
            assigns_out = []
            for a in sec.assignments:
                subj = subjects.get(a.subject_id)
                prog = _compute_section_progress(db, sec.id, a.subject_id)
                assigns_out.append(
                    {
                        "id": a.id,
                        "subject_id": a.subject_id,
                        "subject_name": subj.name if subj else "",
                        "subject_code": subj.code if subj else "",
                        "syllabus_id": a.syllabus_id,
                        "teacher_name": a.teacher_name or sec.teacher_name,
                        "progress_pct": prog["progress_pct"],
                        "covered": prog["covered"],
                        "partial": prog["partial"],
                        "pending": prog["pending"],
                        "recommended_next_concept": prog["recommended_next_concept"],
                    }
                )
            secs_out.append(
                {
                    "id": sec.id,
                    "class_id": sec.class_id,
                    "name": sec.name,
                    "teacher_name": sec.teacher_name,
                    "subjects": assigns_out,
                }
            )
        out.append(
            {
                "id": cls.id,
                "name": cls.name,
                "academic_year": cls.academic_year,
                "department": cls.department,
                "sections": secs_out,
            }
        )
    return out


@router.post("")
def create_class(payload: dict[str, Any], db: Session = Depends(get_db)):
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Class name is required.")
    cls = Classroom(
        name=name,
        academic_year=str(payload.get("academic_year") or ""),
        department=str(payload.get("department") or ""),
    )
    db.add(cls)
    db.commit()
    db.refresh(cls)
    return {"id": cls.id, "name": cls.name, "academic_year": cls.academic_year, "sections": []}


@router.post("/{class_id}/sections")
def create_section(class_id: str, payload: dict[str, Any], db: Session = Depends(get_db)):
    cls = db.query(Classroom).filter(Classroom.id == class_id).first()
    if not cls:
        raise HTTPException(status_code=404, detail="Class not found.")
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Section name is required.")
    sec = ClassSection(class_id=class_id, name=name, teacher_name=str(payload.get("teacher_name") or ""))
    db.add(sec)
    db.commit()
    db.refresh(sec)
    return {"id": sec.id, "class_id": sec.class_id, "name": sec.name, "teacher_name": sec.teacher_name, "subjects": []}


@router.post("/sections/{section_id}/assign-subject")
def assign_subject_to_section(section_id: str, payload: dict[str, Any], db: Session = Depends(get_db)):
    sec = db.query(ClassSection).filter(ClassSection.id == section_id).first()
    if not sec:
        raise HTTPException(status_code=404, detail="Section not found.")
    subject_id = str(payload.get("subject_id") or "").strip()
    subj = db.query(Subject).filter(Subject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    existing = (
        db.query(SectionSubjectAssignment)
        .filter(SectionSubjectAssignment.section_id == section_id, SectionSubjectAssignment.subject_id == subject_id)
        .first()
    )
    if existing is None:
        existing = SectionSubjectAssignment(
            section_id=section_id,
            subject_id=subject_id,
            syllabus_id=payload.get("syllabus_id"),
            teacher_name=str(payload.get("teacher_name") or sec.teacher_name or subj.teacher_name),
        )
        db.add(existing)
        db.commit()
        db.refresh(existing)
    return {"id": existing.id, "section_id": section_id, "subject_id": subject_id}


@router.get("/sections/{section_id}/progress")
def get_section_progress(section_id: str, subject_id: str = Query(...), db: Session = Depends(get_db)):
    sec = db.query(ClassSection).filter(ClassSection.id == section_id).first()
    if not sec:
        raise HTTPException(status_code=404, detail="Section not found.")
    return _compute_section_progress(db, section_id, subject_id)


@router.get("/sections/{section_id}/next-concept")
def get_section_next_concept(section_id: str, subject_id: str = Query(...), db: Session = Depends(get_db)):
    prog = _compute_section_progress(db, section_id, subject_id)
    return {
        "section_id": section_id,
        "subject_id": subject_id,
        "last_completed_concept": prog["last_completed_concept"],
        "recommended_next_concept": prog["recommended_next_concept"],
        "partial_count": prog["partial"],
        "pending_count": prog["pending"],
    }


@router.get("/timetable")
def list_timetable(db: Session = Depends(get_db)):
    slots = db.query(TimetableSlot).order_by(TimetableSlot.day_of_week.asc(), TimetableSlot.start_time.asc()).all()
    classes = {c.id: c.name for c in db.query(Classroom).all()}
    sections = {s.id: s.name for s in db.query(ClassSection).all()}
    subjects = {s.id: s.name for s in db.query(Subject).all()}
    return [
        {
            "id": sl.id,
            "class_id": sl.class_id,
            "class_name": classes.get(sl.class_id, ""),
            "section_id": sl.section_id,
            "section_name": sections.get(sl.section_id, ""),
            "subject_id": sl.subject_id,
            "subject_name": subjects.get(sl.subject_id, ""),
            "teacher_name": sl.teacher_name,
            "day_of_week": sl.day_of_week,
            "start_time": sl.start_time,
            "end_time": sl.end_time,
            "reminder_minutes_before": sl.reminder_minutes_before,
            "reminders_enabled": sl.reminders_enabled,
        }
        for sl in slots
    ]


@router.post("/timetable")
def create_timetable_slot(payload: dict[str, Any], db: Session = Depends(get_db)):
    start_time = str(payload.get("start_time") or "").strip()
    if not start_time or ":" not in start_time:
        raise HTTPException(status_code=400, detail="Valid start_time (HH:MM) is required.")
    slot = TimetableSlot(
        class_id=str(payload["class_id"]),
        section_id=str(payload["section_id"]),
        subject_id=str(payload["subject_id"]),
        teacher_name=str(payload.get("teacher_name") or ""),
        day_of_week=int(payload.get("day_of_week", 0)),
        start_time=start_time,
        end_time=str(payload.get("end_time") or ""),
        reminder_minutes_before=int(payload.get("reminder_minutes_before", 15)),
        reminders_enabled=bool(payload.get("reminders_enabled", True)),
    )
    db.add(slot)
    db.commit()
    db.refresh(slot)
    return {"id": slot.id, "start_time": slot.start_time, "day_of_week": slot.day_of_week}


@router.delete("/timetable/{slot_id}")
def delete_timetable_slot(slot_id: str, db: Session = Depends(get_db)):
    slot = db.query(TimetableSlot).filter(TimetableSlot.id == slot_id).first()
    if not slot:
        raise HTTPException(status_code=404, detail="Timetable slot not found.")
    db.delete(slot)
    db.commit()
    return {"deleted": True}


def _hhmm_to_minutes(hhmm: str) -> int | None:
    try:
        h_s, m_s = hhmm.strip().split(":", 1)
        return int(h_s) * 60 + int(m_s)
    except Exception:
        return None


@router.get("/reminders/upcoming")
def get_upcoming_reminders(
    day_of_week: int | None = Query(default=None),
    now_hhmm: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """
    Checks real configured timetable slots (never invents fake reminders when no timetable exists),
    triggers 15-minute reminders, and computes today's classes + recommended next concept.
    """
    all_slots = db.query(TimetableSlot).all()
    if not all_slots:
        return {"has_timetable": False, "reminders": [], "todays_classes": []}

    now_dt = datetime.now()
    cur_day = now_dt.weekday() if day_of_week is None else day_of_week
    cur_min = _hhmm_to_minutes(now_hhmm) if now_hhmm else (now_dt.hour * 60 + now_dt.minute)

    classes = {c.id: c.name for c in db.query(Classroom).all()}
    sections = {s.id: s.name for s in db.query(ClassSection).all()}
    subjects = {s.id: s.name for s in db.query(Subject).all()}

    todays_slots = [sl for sl in all_slots if sl.day_of_week == cur_day]
    todays_slots.sort(key=lambda s: s.start_time)

    reminders: list[dict[str, Any]] = []
    todays_classes: list[dict[str, Any]] = []

    for sl in todays_slots:
        prog = _compute_section_progress(db, sl.section_id, sl.subject_id)
        rec = prog["recommended_next_concept"]
        cls_name = classes.get(sl.class_id, "Class")
        sec_name = sections.get(sl.section_id, "Section")
        subj_name = subjects.get(sl.subject_id, "Subject")

        entry = {
            "slot_id": sl.id,
            "class_id": sl.class_id,
            "class_name": cls_name,
            "section_id": sl.section_id,
            "section_name": sec_name,
            "subject_id": sl.subject_id,
            "subject_name": subj_name,
            "start_time": sl.start_time,
            "end_time": sl.end_time,
            "last_completed_concept": prog["last_completed_concept"],
            "recommended_next_concept": rec,
            "progress_pct": prog["progress_pct"],
            "pending_count": prog["pending"],
            "partial_count": prog["partial"],
        }
        todays_classes.append(entry)

        start_min = _hhmm_to_minutes(sl.start_time)
        if sl.reminders_enabled and cur_min is not None and start_min is not None:
            mins_until = start_min - cur_min
            window = max(1, int(sl.reminder_minutes_before or 15))
            if 0 <= mins_until <= window:
                rec_line = rec["reason"] if rec else "All approved syllabus concepts are currently complete."
                reminders.append(
                    {
                        **entry,
                        "minutes_until_start": mins_until,
                        "message": (
                            f"Your {subj_name} class for {cls_name} — {sec_name} starts in {mins_until} minutes. "
                            f"{rec_line}"
                        ),
                    }
                )

    return {"has_timetable": True, "reminders": reminders, "todays_classes": todays_classes}


@router.get("/lectures/{session_id}/unclassified")
def list_unclassified_suggestions(session_id: str, db: Session = Depends(get_db)):
    rows = (
        db.query(UnclassifiedConceptSuggestion)
        .filter(
            UnclassifiedConceptSuggestion.session_id == session_id,
            UnclassifiedConceptSuggestion.status == "pending",
        )
        .order_by(UnclassifiedConceptSuggestion.timestamp_sec.asc())
        .all()
    )
    return [
        {
            "id": r.id,
            "session_id": r.session_id,
            "subject_id": r.subject_id,
            "title": r.title,
            "reason": r.reason,
            "transcript_excerpt": r.transcript_excerpt,
            "timestamp_sec": r.timestamp_sec,
            "status": r.status,
        }
        for r in rows
    ]


@router.post("/unclassified/{suggestion_id}/resolve")
def resolve_unclassified_suggestion(suggestion_id: str, payload: dict[str, Any], db: Session = Depends(get_db)):
    sug = db.query(UnclassifiedConceptSuggestion).filter(UnclassifiedConceptSuggestion.id == suggestion_id).first()
    if not sug:
        raise HTTPException(status_code=404, detail="Suggestion not found.")
    action = str(payload.get("action") or "reject")
    if action == "approve":
        node = ConceptNode(
            subject_id=sug.subject_id,
            title=str(payload.get("title") or sug.title)[:240],
            description=sug.transcript_excerpt[:300],
            coverage_state="partial",
            teaching_state="INTRODUCED",
            is_approved=True,
            is_teacher_confirmed=True,
            source_scope="teacher_added",
        )
        db.add(node)
        db.flush()
        sug.status = "approved"
        sug.mapped_concept_id = node.id
    elif action == "map" and payload.get("concept_id"):
        sug.status = "mapped"
        sug.mapped_concept_id = str(payload["concept_id"])
    else:
        sug.status = "rejected"
    db.commit()
    return {"id": sug.id, "status": sug.status, "mapped_concept_id": sug.mapped_concept_id}
