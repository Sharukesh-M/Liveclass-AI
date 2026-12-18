from __future__ import annotations

import csv
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy.orm import Session

from app.database.models import (
    ConceptNode,
    ExamQuestion,
    LectureConceptMapping,
    LectureReport,
    LectureSession,
    PDFDocument,
    QuestionConceptMapping,
    Subject,
    Topic,
    Unit,
)
from app.utils.metrics import compute_latency_summary


def build_lecture_report_data(db: Session, session: LectureSession, canonical: dict[str, Any]) -> dict[str, Any]:
    meta = canonical.get("metadata", {})
    sections = canonical.get("sections", [])
    topics_covered = canonical.get("topics_covered", [])
    subtopics_covered = list(dict.fromkeys([s.get("subtopic") for s in sections if s.get("subtopic")]))

    syllabus_progress_pct = 0.0
    syllabus_topics_status: list[dict[str, Any]] = []
    if session.subject_id:
        units = db.query(Unit).filter(Unit.subject_id == session.subject_id).order_by(Unit.unit_number).all()
        unit_ids = [u.id for u in units]
        if unit_ids:
            topics = db.query(Topic).filter(Topic.unit_id.in_(unit_ids)).order_by(Topic.order_index).all()
            total = len(topics)
            score = 0.0
            for t in topics:
                if t.coverage_status == "covered":
                    score += 1.0
                elif t.coverage_status == "partially_covered":
                    score += 0.5
                syllabus_topics_status.append(
                    {
                        "id": t.id,
                        "title": t.title,
                        "coverage_status": t.coverage_status,
                        "is_estimated_coverage": t.is_estimated_coverage,
                    }
                )
            syllabus_progress_pct = round((score / total) * 100, 1) if total > 0 else 0.0

    pdf_exists = (
        db.query(PDFDocument)
        .filter(PDFDocument.session_id == session.id, PDFDocument.doc_kind == "lecture_notes")
        .first()
        is not None
    )

    lecture_date = meta.get("lecture_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        day_name = datetime.fromisoformat(lecture_date[:10]).strftime("%A")
    except Exception:
        day_name = datetime.now().strftime("%A")

    concepts_covered: list[str] = []
    concepts_partial: list[str] = []
    concepts_pending: list[str] = []
    mapped_pyqs: list[dict[str, Any]] = []

    if session.subject_id:
        concepts = (
            db.query(ConceptNode)
            .filter(ConceptNode.subject_id == session.subject_id)
            .order_by(ConceptNode.order_index.asc())
            .all()
        )
        if concepts:
            for c in concepts:
                if c.coverage_state == "covered":
                    concepts_covered.append(c.title)
                elif c.coverage_state == "partial":
                    concepts_partial.append(c.title)
                else:
                    concepts_pending.append(c.title)
            total_c = len(concepts)
            score_c = len(concepts_covered) + 0.5 * len(concepts_partial)
            syllabus_progress_pct = round((score_c / total_c) * 100, 1)

            # Collect PYQs mapped to concepts discussed in this lecture
            lcm_ids = [
                m.concept_id
                for m in db.query(LectureConceptMapping)
                .filter(LectureConceptMapping.session_id == session.id)
                .all()
            ]
            if lcm_ids:
                q_rows = (
                    db.query(ExamQuestion, ConceptNode.title)
                    .join(QuestionConceptMapping, QuestionConceptMapping.question_id == ExamQuestion.id)
                    .join(ConceptNode, ConceptNode.id == QuestionConceptMapping.concept_id)
                    .filter(
                        QuestionConceptMapping.concept_id.in_(lcm_ids),
                        ExamQuestion.question_origin == "previous_year",
                    )
                    .all()
                )
                seen_q: set[str] = set()
                for eq, c_title in q_rows:
                    if eq.id in seen_q:
                        continue
                    seen_q.add(eq.id)
                    mapped_pyqs.append(
                        {
                            "id": eq.id,
                            "concept": c_title,
                            "question_text": eq.question_text,
                            "exam_year": eq.exam_year,
                            "marks": eq.marks,
                            "source_reference": eq.source_reference,
                        }
                    )

    return {
        "session_id": session.id,
        "institution": meta.get("institution_name", ""),
        "department": meta.get("department", ""),
        "class_year": meta.get("class_year", ""),
        "teacher": meta.get("teacher_name", ""),
        "subject": f"{meta.get('subject_code', '')} {meta.get('subject_name', '')}".strip(),
        "unit": meta.get("unit_title", ""),
        "lecture_title": meta.get("title", session.title),
        "lecture_date": lecture_date,
        "day": day_name,
        "start_time": meta.get("start_time", ""),
        "end_time": meta.get("end_time", ""),
        "duration_sec": int(session.actual_duration_sec or 0),
        "topics_covered": topics_covered,
        "subtopics_covered": subtopics_covered,
        "concepts_covered": concepts_covered,
        "concepts_partial": concepts_partial,
        "concepts_pending": concepts_pending,
        "previous_year_questions_mapped": mapped_pyqs,
        "latency_metrics": compute_latency_summary(db, session.id),
        "syllabus_progress_pct": syllabus_progress_pct,
        "coverage_note": "Computed from SA-PCG evidence-backed concept alignment & syllabus verification.",
        "syllabus_topics": syllabus_topics_status,
        "generated_notes_count": len(sections),
        "notes_status": "generated" if sections else "empty",
        "pdf_status": "generated" if pdf_exists else "not_generated",
    }


def export_report_csv(report_data: dict[str, Any], approval_status: str, remarks: str, dest_path: Path) -> Path:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    with dest_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["Field", "Value"])
        rows = [
            ("Institution", report_data.get("institution", "")),
            ("Department", report_data.get("department", "")),
            ("Class", report_data.get("class_year", "")),
            ("Teacher", report_data.get("teacher", "")),
            ("Subject", report_data.get("subject", "")),
            ("Unit", report_data.get("unit", "")),
            ("Lecture Title", report_data.get("lecture_title", "")),
            ("Lecture Date", report_data.get("lecture_date", "")),
            ("Day", report_data.get("day", "")),
            ("Start Time", report_data.get("start_time", "")),
            ("End Time", report_data.get("end_time", "")),
            ("Duration (sec)", report_data.get("duration_sec", 0)),
            ("Topics Covered", "; ".join(report_data.get("topics_covered", []))),
            ("Subtopics Covered", "; ".join(report_data.get("subtopics_covered", []))),
            ("Estimated Syllabus Progress (%)", report_data.get("syllabus_progress_pct", 0.0)),
            ("Notes Status", report_data.get("notes_status", "")),
            ("PDF Status", report_data.get("pdf_status", "")),
            ("Teacher Approval Status", approval_status),
            ("Remarks", remarks),
        ]
        for k, v in rows:
            writer.writerow([k, v])
    return dest_path


def export_report_pdf(report_data: dict[str, Any], approval_status: str, remarks: str, dest_path: Path) -> Path:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(str(dest_path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=18 * mm, bottomMargin=18 * mm)
    story: list[Any] = [
        Paragraph("LIVECLASS AI — Institutional Lecture Report", ParagraphStyle("RTitle", parent=styles["Heading1"], fontSize=17, textColor=colors.HexColor("#1E232F"))),
        Spacer(1, 6),
        Paragraph(report_data.get("coverage_note", ""), ParagraphStyle("RNote", parent=styles["Normal"], fontSize=8.5, textColor=colors.HexColor("#525866"))),
        Spacer(1, 10),
    ]

    table_rows = [
        ["Field", "Details"],
        ["Institution", report_data.get("institution", "-")],
        ["Department / Class", f"{report_data.get('department', '-')} / {report_data.get('class_year', '-')}"],
        ["Teacher", report_data.get("teacher", "-")],
        ["Subject / Unit", f"{report_data.get('subject', '-')} — {report_data.get('unit', '-')}"],
        ["Lecture Title", report_data.get("lecture_title", "-")],
        ["Date & Day", f"{report_data.get('lecture_date', '-')} ({report_data.get('day', '-')})"],
        ["Time & Duration", f"{report_data.get('start_time', '-')} - {report_data.get('end_time', '-')} ({report_data.get('duration_sec', 0)}s)"],
        ["Topics Covered", ", ".join(report_data.get("topics_covered", [])) or "None recorded"],
        ["Subtopics Covered", ", ".join(report_data.get("subtopics_covered", [])) or "None recorded"],
        ["Estimated Syllabus Progress", f"{report_data.get('syllabus_progress_pct', 0.0)}% (Estimated)"],
        ["Notes / PDF Status", f"{report_data.get('notes_status', '-')} / {report_data.get('pdf_status', '-')}"],
        ["Teacher Approval", approval_status.replace("_", " ").title()],
        ["Remarks", remarks or "-"],
    ]
    tbl = Table(table_rows, colWidths=[52 * mm, 120 * mm])
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#B76E79")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (0, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#F4C2C2")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#FFF0F5")]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(tbl)
    doc.build(story)
    return dest_path
