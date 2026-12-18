from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.schemas import ReportApprovalRequest
from app.config import get_settings
from app.database.models import (
    ApplicationSettings,
    ERPSubmissionLog,
    LectureReport,
    LectureSession,
    PDFDocument,
    TextbookFigure,
)
from app.database.session import get_db
from app.lecture.intelligence import rebuild_canonical_document
from app.pdf.generator import (
    generate_lecture_notes_pdf,
    generate_visualizations_pdf,
    save_diagram_png_from_data_url,
)
from app.reports.generator import build_lecture_report_data, export_report_csv, export_report_pdf
from app.security.crypto import KeyVault, sanitize_filename
from app.websocket.manager import ws_manager

router = APIRouter(prefix="/api/documents", tags=["documents"])


@router.post("/lectures/{session_id}/generate-pdf")
async def generate_lecture_pdf(
    session_id: str,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    payload = payload or {}
    canonical = rebuild_canonical_document(db, session)

    diagram_images: dict[str, Path] = {}
    for cid, data_url in (payload.get("diagram_pngs") or {}).items():
        saved = save_diagram_png_from_data_url(session_id, str(cid), str(data_url))
        if saved:
            diagram_images[str(cid)] = saved

    settings = get_settings()
    app_cfg = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    doc_cfg = (app_cfg.settings_json or {}).get("document", {}) if app_cfg else {}
    gen_cfg = (app_cfg.settings_json or {}).get("general", {}) if app_cfg else {}

    safe_title = sanitize_filename(session.title).replace(".pdf", "")
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    out_path = settings.resolved_storage_dir / "generated_pdfs" / f"{safe_title}_{ts}.pdf"

    _, page_count = generate_lecture_notes_pdf(
        canonical=canonical,
        output_path=out_path,
        diagram_images=diagram_images,
        page_size_name=str(doc_cfg.get("page_size", "A4")),
        institution_logo_path=str(gen_cfg.get("institution_logo_path", "")),
    )

    pdf_row = PDFDocument(
        session_id=session.id,
        doc_kind="lecture_notes",
        title=f"{session.title} — Academic Notes",
        file_path=str(out_path),
        page_count=page_count,
        file_size_bytes=out_path.stat().st_size,
    )
    db.add(pdf_row)
    db.commit()
    db.refresh(pdf_row)

    await ws_manager.emit(
        session_id,
        "pdf_generation_status",
        {"status": "ready", "pdf_id": pdf_row.id, "page_count": page_count},
    )

    return {
        "id": pdf_row.id,
        "session_id": pdf_row.session_id,
        "title": pdf_row.title,
        "page_count": pdf_row.page_count,
        "file_size_bytes": pdf_row.file_size_bytes,
        "file_path": pdf_row.file_path,
        "created_at": pdf_row.created_at.isoformat() if pdf_row.created_at else "",
    }


@router.post("/lectures/{session_id}/export-visualizations-pdf")
async def export_visualizations_pdf(
    session_id: str,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
):
    """Generates a standalone landscape presentation PDF with each visualization board on its own page."""
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    payload = payload or {}
    canonical = rebuild_canonical_document(db, session)

    diagram_images: dict[str, Path] = {}
    for cid, data_url in (payload.get("diagram_pngs") or {}).items():
        saved = save_diagram_png_from_data_url(session_id, str(cid), str(data_url))
        if saved:
            diagram_images[str(cid)] = saved

    board_images: list[dict[str, Any]] = []
    for idx, b in enumerate(payload.get("boards") or []):
        data_url = str(b.get("png_data_url") or "")
        saved = save_diagram_png_from_data_url(session_id, f"board_{idx}", data_url) if data_url else None
        if saved:
            board_images.append(
                {
                    "title": str(b.get("title") or b.get("topic") or f"Board {idx + 1}"),
                    "image_path": saved,
                }
            )

    settings = get_settings()
    app_cfg = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    doc_cfg = (app_cfg.settings_json or {}).get("document", {}) if app_cfg else {}

    safe_title = sanitize_filename(session.title).replace(".pdf", "")
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    out_path = settings.resolved_storage_dir / "generated_pdfs" / f"{safe_title}_visualizations_{ts}.pdf"

    _, page_count = generate_visualizations_pdf(
        canonical=canonical,
        output_path=out_path,
        board_images=board_images,
        diagram_images=diagram_images,
        page_size_name=str(doc_cfg.get("page_size", "A4")),
    )

    pdf_row = PDFDocument(
        session_id=session.id,
        doc_kind="visualizations",
        title=f"{session.title} — Visualizations",
        file_path=str(out_path),
        page_count=page_count,
        file_size_bytes=out_path.stat().st_size,
    )
    db.add(pdf_row)
    db.commit()
    db.refresh(pdf_row)

    await ws_manager.emit(
        session_id,
        "pdf_generation_status",
        {"status": "ready", "pdf_id": pdf_row.id, "doc_kind": "visualizations", "page_count": page_count},
    )

    return {
        "id": pdf_row.id,
        "session_id": pdf_row.session_id,
        "doc_kind": pdf_row.doc_kind,
        "title": pdf_row.title,
        "page_count": pdf_row.page_count,
        "file_size_bytes": pdf_row.file_size_bytes,
        "file_path": pdf_row.file_path,
        "created_at": pdf_row.created_at.isoformat() if pdf_row.created_at else "",
    }


@router.get("/pdfs")
def list_generated_pdfs(db: Session = Depends(get_db)):
    rows = (
        db.query(PDFDocument, LectureSession.title, LectureSession.teacher_name)
        .join(LectureSession, LectureSession.id == PDFDocument.session_id)
        .order_by(PDFDocument.created_at.desc())
        .all()
    )
    return [
        {
            "id": p.id,
            "session_id": p.session_id,
            "lecture_title": l_title,
            "teacher_name": t_name,
            "doc_kind": p.doc_kind,
            "title": p.title,
            "page_count": p.page_count,
            "file_size_bytes": p.file_size_bytes,
            "file_path": p.file_path,
            "created_at": p.created_at.isoformat() if p.created_at else "",
        }
        for p, l_title, t_name in rows
    ]


@router.get("/pdfs/{pdf_id}/file")
def get_generated_pdf_file(pdf_id: str, db: Session = Depends(get_db)):
    row = db.query(PDFDocument).filter(PDFDocument.id == pdf_id).first()
    if not row or not Path(row.file_path).exists():
        raise HTTPException(status_code=404, detail="Generated PDF not found.")
    return FileResponse(row.file_path, media_type="application/pdf", filename=Path(row.file_path).name)


@router.delete("/pdfs/{pdf_id}")
def delete_generated_pdf(pdf_id: str, db: Session = Depends(get_db)):
    row = db.query(PDFDocument).filter(PDFDocument.id == pdf_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Generated PDF not found.")
    try:
        Path(row.file_path).unlink(missing_ok=True)
    except OSError:
        pass
    db.delete(row)
    db.commit()
    return {"deleted": True, "pdf_id": pdf_id}


@router.post("/lectures/{session_id}/report")
def generate_or_refresh_report(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    canonical = rebuild_canonical_document(db, session)
    report_data = build_lecture_report_data(db, session, canonical)

    rep = db.query(LectureReport).filter(LectureReport.session_id == session.id).first()
    if rep is None:
        rep = LectureReport(
            session_id=session.id,
            report_data=report_data,
            syllabus_progress_pct=report_data.get("syllabus_progress_pct", 0.0),
            is_estimated_coverage=True,
        )
        db.add(rep)
    else:
        rep.report_data = report_data
        rep.syllabus_progress_pct = report_data.get("syllabus_progress_pct", 0.0)
    db.commit()
    db.refresh(rep)
    return {
        "id": rep.id,
        "session_id": rep.session_id,
        "report_data": rep.report_data,
        "syllabus_progress_pct": rep.syllabus_progress_pct,
        "is_estimated_coverage": rep.is_estimated_coverage,
        "approval_status": rep.approval_status,
        "remarks": rep.remarks,
        "created_at": rep.created_at.isoformat() if rep.created_at else "",
    }


@router.get("/reports")
def list_reports(db: Session = Depends(get_db)):
    rows = db.query(LectureReport).order_by(LectureReport.updated_at.desc()).all()
    logs = db.query(ERPSubmissionLog).order_by(ERPSubmissionLog.created_at.desc()).limit(30).all()
    return {
        "reports": [
            {
                "id": r.id,
                "session_id": r.session_id,
                "report_data": r.report_data,
                "syllabus_progress_pct": r.syllabus_progress_pct,
                "is_estimated_coverage": r.is_estimated_coverage,
                "approval_status": r.approval_status,
                "remarks": r.remarks,
                "created_at": r.created_at.isoformat() if r.created_at else "",
                "updated_at": r.updated_at.isoformat() if r.updated_at else "",
            }
            for r in rows
        ],
        "erp_logs": [
            {
                "id": log.id,
                "report_id": log.report_id,
                "endpoint_url": log.endpoint_url,
                "status_code": log.status_code,
                "status": log.status,
                "response_summary": log.response_summary,
                "submitted_by": log.submitted_by,
                "created_at": log.created_at.isoformat() if log.created_at else "",
            }
            for log in logs
        ],
    }


@router.patch("/reports/{report_id}/approval")
def update_report_approval(report_id: str, req: ReportApprovalRequest, db: Session = Depends(get_db)):
    rep = db.query(LectureReport).filter(LectureReport.id == report_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Lecture report not found.")
    rep.approval_status = req.approval_status
    rep.remarks = req.remarks
    db.commit()
    return {
        "id": rep.id,
        "approval_status": rep.approval_status,
        "remarks": rep.remarks,
    }


@router.get("/reports/{report_id}/export/{fmt}")
def export_report_file(report_id: str, fmt: str, db: Session = Depends(get_db)):
    rep = db.query(LectureReport).filter(LectureReport.id == report_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Lecture report not found.")

    reports_dir = get_settings().resolved_storage_dir / "reports"
    base = sanitize_filename(rep.report_data.get("lecture_title", f"report_{rep.id[:8]}"))
    if fmt.lower() == "csv":
        dest = reports_dir / f"{base}_report.csv"
        export_report_csv(rep.report_data, rep.approval_status, rep.remarks, dest)
        rep.csv_path = str(dest)
        db.commit()
        return FileResponse(dest, media_type="text/csv", filename=dest.name)
    if fmt.lower() == "pdf":
        dest = reports_dir / f"{base}_report.pdf"
        export_report_pdf(rep.report_data, rep.approval_status, rep.remarks, dest)
        rep.pdf_path = str(dest)
        db.commit()
        return FileResponse(dest, media_type="application/pdf", filename=dest.name)
    raise HTTPException(status_code=400, detail="Unsupported export format. Use 'pdf' or 'csv'.")


@router.post("/reports/{report_id}/submit-erp")
async def submit_report_to_erp(report_id: str, db: Session = Depends(get_db)):
    rep = db.query(LectureReport).filter(LectureReport.id == report_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Lecture report not found.")

    if rep.approval_status != "approved":
        raise HTTPException(
            status_code=400,
            detail="Teacher or authorized administrator approval is required before submitting to ERP.",
        )

    app_cfg = db.query(ApplicationSettings).filter(ApplicationSettings.id == 1).first()
    erp_cfg = (app_cfg.settings_json or {}).get("erp", {}) if app_cfg else {}
    endpoint = (erp_cfg.get("endpoint_url") or "").strip()
    if not erp_cfg.get("enabled") or not endpoint:
        raise HTTPException(
            status_code=400,
            detail="No institutional ERP endpoint is configured. Export report locally as PDF/CSV or configure ERP in Settings.",
        )

    token = KeyVault().decrypt(erp_cfg.get("encrypted_token", "")) if erp_cfg.get("encrypted_token") else ""
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    payload = {
        "report_id": rep.id,
        "approval_status": rep.approval_status,
        "remarks": rep.remarks,
        "report_data": rep.report_data,
    }

    status_code = None
    status = "failed"
    summary = ""
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(endpoint, json=payload, headers=headers)
            status_code = resp.status_code
            status = "submitted" if resp.is_success else "failed"
            summary = resp.text[:300]
    except Exception as exc:
        summary = str(exc)

    log = ERPSubmissionLog(
        report_id=rep.id,
        endpoint_url=endpoint,
        status_code=status_code,
        status=status,
        response_summary=summary,
        submitted_by=rep.report_data.get("teacher", "Teacher"),
    )
    db.add(log)
    db.commit()
    return {
        "status": status,
        "status_code": status_code,
        "response_summary": summary,
    }


@router.get("/subjects/{subject_id}/figures")
def list_subject_figures(subject_id: str, db: Session = Depends(get_db)):
    figs = (
        db.query(TextbookFigure)
        .filter(TextbookFigure.subject_id == subject_id)
        .order_by(TextbookFigure.page_number.asc())
        .all()
    )
    return [
        {
            "id": f.id,
            "document_id": f.document_id,
            "subject_id": f.subject_id,
            "unit_id": f.unit_id,
            "page_number": f.page_number,
            "figure_label": f.figure_label,
            "caption": f.caption,
            "kind": f.kind,
            "image_url": f"/api/documents/figures/{f.id}/image",
            "width": f.width,
            "height": f.height,
        }
        for f in figs
    ]


@router.get("/figures/{figure_id}/image")
def get_textbook_figure_image(figure_id: str, db: Session = Depends(get_db)):
    fig = db.query(TextbookFigure).filter(TextbookFigure.id == figure_id).first()
    if not fig or not fig.image_path:
        raise HTTPException(status_code=404, detail="Textbook figure not found.")
    path = Path(fig.image_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Extracted figure image missing from storage.")
    suffix = path.suffix.lower().lstrip(".")
    media_type = "image/jpeg" if suffix in ("jpg", "jpeg") else "image/png"
    return FileResponse(path, media_type=media_type, filename=path.name)


@router.post("/lectures/{session_id}/export-complete-pdf")
async def export_complete_lecture_documentation(
    session_id: str,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
):
    """Exports Complete Lecture Documentation combining structured notes, diagrams, concept graph coverage, and references."""
    return await generate_lecture_pdf(session_id, payload=payload, db=db)
