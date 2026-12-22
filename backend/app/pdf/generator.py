from __future__ import annotations

import base64
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, LETTER, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    Image as RLImage,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.config import get_settings
from app.lecture.concept_tracker import is_meta_boilerplate_output, normalize_concept_key
from app.utils.logger import get_logger

logger = get_logger("pdf.generator")

ROSE_GOLD = colors.HexColor("#B76E79")
TEA_ROSE = colors.HexColor("#F4C2C2")
BLUSH_BG = colors.HexColor("#FFF0F5")
CHARCOAL = colors.HexColor("#1E232F")
MUTED = colors.HexColor("#525866")
BEIGE = colors.HexColor("#C8AD7F")


def _esc(text: str) -> str:
    return (
        (text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\n", "<br/>")
    )


def _format_duration(sec: int) -> str:
    mins, rem = divmod(max(0, int(sec)), 60)
    hrs, mins = divmod(mins, 60)
    if hrs > 0:
        return f"{hrs}h {mins}m"
    return f"{mins}m {rem}s"


def _day_from_date(date_str: str) -> str:
    try:
        dt = datetime.fromisoformat(date_str[:10])
        return dt.strftime("%A")
    except Exception:
        return datetime.now().strftime("%A")


def save_diagram_png_from_data_url(session_id: str, content_id: str, data_url: str) -> Path | None:
    if not data_url or "base64," not in data_url:
        return None
    try:
        _, b64 = data_url.split("base64,", 1)
        raw = base64.b64decode(b64)
        out_dir = get_settings().resolved_storage_dir / "sessions" / session_id / "diagrams"
        out_dir.mkdir(parents=True, exist_ok=True)
        dest = out_dir / f"{content_id}.png"
        dest.write_bytes(raw)
        return dest
    except Exception as exc:
        logger.warning("Failed to save diagram PNG: %s", exc)
        return None


def _deduplicate_sections_for_pdf(sections: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merges/filters duplicate concept sections & boilerplate filler before PDF generation."""
    deduped: list[dict[str, Any]] = []
    by_key: dict[str, dict[str, Any]] = {}
    for sec in sections:
        title = str(sec.get("title") or "")
        exp = str(sec.get("explanation") or "")
        if is_meta_boilerplate_output(title, exp):
            continue
        key = normalize_concept_key(title or str(sec.get("topic") or ""))
        if not key or key not in by_key:
            copy_sec = dict(sec)
            deduped.append(copy_sec)
            if key:
                by_key[key] = copy_sec
        else:
            existing = by_key[key]
            for b in sec.get("bullet_points") or []:
                ex_bullets = list(existing.get("bullet_points") or [])
                if b not in ex_bullets and len(ex_bullets) < 6:
                    ex_bullets.append(b)
                existing["bullet_points"] = ex_bullets
            for ex in sec.get("examples") or []:
                ex_list = list(existing.get("examples") or [])
                if ex not in ex_list and len(ex_list) < 3:
                    ex_list.append(ex)
                existing["examples"] = ex_list
            if sec.get("visualization") and not existing.get("visualization"):
                existing["visualization"] = sec["visualization"]
            if sec.get("formula") and not existing.get("formula"):
                existing["formula"] = sec["formula"]
            if sec.get("comparison_data") and not existing.get("comparison_data"):
                existing["comparison_data"] = sec["comparison_data"]
    return deduped


def generate_lecture_notes_pdf(
    canonical: dict[str, Any],
    output_path: Path,
    diagram_images: dict[str, Path] | None = None,
    page_size_name: str = "A4",
    institution_logo_path: str = "",
) -> tuple[Path, int]:
    """
    Generates the structured academic lecture PDF from the canonical LectureDocument model.
    Returns (output_path, page_count).
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    pagesize = LETTER if page_size_name.upper() == "LETTER" else A4
    meta = canonical.get("metadata", {})
    all_sections = canonical.get("sections", [])
    sections = [s for s in all_sections if s.get("approval_status", "approved") != "rejected"]
    if meta.get("require_teacher_approval"):
        approved_only = [s for s in sections if s.get("approval_status") == "approved"]
        if approved_only:
            sections = approved_only
    sections = _deduplicate_sections_for_pdf(sections)
    refs = canonical.get("references", [])
    concept_graph = canonical.get("concept_graph") or {}
    diagram_images = diagram_images or {}

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "LC_Title",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=20,
        leading=25,
        textColor=CHARCOAL,
        spaceAfter=6,
    )
    subtitle_style = ParagraphStyle(
        "LC_Subtitle",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=10.5,
        leading=14,
        textColor=MUTED,
        spaceAfter=10,
    )
    topic_style = ParagraphStyle(
        "LC_Topic",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=14,
        leading=18,
        textColor=ROSE_GOLD,
        spaceBefore=12,
        spaceAfter=4,
    )
    subtopic_style = ParagraphStyle(
        "LC_Subtopic",
        parent=styles["Heading3"],
        fontName="Helvetica-Bold",
        fontSize=11.5,
        leading=15,
        textColor=CHARCOAL,
        spaceBefore=6,
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        "LC_Body",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=10,
        leading=14.5,
        textColor=CHARCOAL,
        spaceAfter=6,
    )
    callout_style = ParagraphStyle(
        "LC_Callout",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13.5,
        textColor=CHARCOAL,
        backColor=BLUSH_BG,
        borderPadding=8,
        spaceAfter=6,
    )
    formula_style = ParagraphStyle(
        "LC_Formula",
        parent=styles["Normal"],
        fontName="Courier-Bold",
        fontSize=10.5,
        leading=15,
        textColor=CHARCOAL,
        backColor=colors.HexColor("#FAF4F6"),
        borderPadding=8,
        spaceAfter=6,
    )
    caption_style = ParagraphStyle(
        "LC_Caption",
        parent=styles["Normal"],
        fontName="Helvetica-Oblique",
        fontSize=8.5,
        leading=12,
        textColor=MUTED,
        spaceAfter=4,
    )

    inst_name = meta.get("institution_name") or "LIVECLASS AI Academic Notes"
    subject_label = f"{meta.get('subject_code', '')} {meta.get('subject_name', '')}".strip() or "Academic Lecture"
    gen_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    def _draw_footer(canvas_obj, doc_obj):
        canvas_obj.saveState()
        canvas_obj.setStrokeColor(TEA_ROSE)
        canvas_obj.setLineWidth(0.6)
        w, _ = pagesize
        canvas_obj.line(18 * mm, 15 * mm, w - 18 * mm, 15 * mm)
        canvas_obj.setFont("Helvetica", 8)
        canvas_obj.setFillColor(MUTED)
        canvas_obj.drawString(18 * mm, 10.5 * mm, f"{inst_name}  |  {subject_label}")
        canvas_obj.drawRightString(w - 18 * mm, 10.5 * mm, f"Generated {gen_date}  |  Page {doc_obj.page}")
        canvas_obj.restoreState()

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=pagesize,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=22 * mm,
        title=meta.get("title", "Lecture Notes"),
        author=meta.get("teacher_name", "Teacher"),
    )

    story: list[Any] = []

    # Cover / Academic Header
    if institution_logo_path and Path(institution_logo_path).exists():
        try:
            logo = RLImage(institution_logo_path, width=26 * mm, height=26 * mm, kind="proportional")
            story.append(logo)
            story.append(Spacer(1, 4))
        except Exception:
            pass

    story.append(Paragraph(_esc(inst_name.upper()), ParagraphStyle("Inst", parent=subtitle_style, fontName="Helvetica-Bold", textColor=ROSE_GOLD)))
    story.append(Paragraph(_esc(meta.get("title") or "Structured Lecture Notes"), title_style))
    story.append(Paragraph(_esc(f"{subject_label} — {meta.get('unit_title') or ''} {meta.get('chapter') or ''}".strip(" —")), subtitle_style))

    lecture_date = meta.get("lecture_date") or gen_date
    meta_rows = [
        ["Department", meta.get("department") or "-", "Class / Year", meta.get("class_year") or "-"],
        ["Teacher", meta.get("teacher_name") or "-", "Date / Day", f"{lecture_date} ({_day_from_date(lecture_date)})"],
        [
            "Time Window",
            f"{meta.get('start_time') or '-'} to {meta.get('end_time') or '-'}",
            "Duration",
            _format_duration(int(meta.get("actual_duration_sec") or 0)),
        ],
    ]
    meta_table = Table(meta_rows, colWidths=[28 * mm, 58 * mm, 28 * mm, 58 * mm])
    meta_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), BLUSH_BG),
                ("BACKGROUND", (2, 0), (2, -1), BLUSH_BG),
                ("TEXTCOLOR", (0, 0), (-1, -1), CHARCOAL),
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.4, TEA_ROSE),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(meta_table)
    story.append(Spacer(1, 10))
    story.append(HRFlowable(width="100%", thickness=1, color=BEIGE))
    story.append(Spacer(1, 8))

    if not sections:
        story.append(Paragraph("No structured lecture sections were recorded in this session.", body_style))

    last_topic = None
    for sec in sections:
        block: list[Any] = []
        topic = sec.get("topic") or "Lecture Concept"
        if topic != last_topic:
            block.append(Paragraph(_esc(topic), topic_style))
            last_topic = topic

        sec_title = sec.get("title") or topic
        sub = f" — {sec.get('subtopic')}" if sec.get("subtopic") else ""
        ctype = (sec.get("content_type") or "explanation").replace("_", " ").title()
        block.append(Paragraph(_esc(f"{sec_title}{sub} [{ctype}]"), subtopic_style))

        if sec.get("explanation"):
            block.append(Paragraph(_esc(sec["explanation"]), body_style))

        for d in sec.get("definitions") or []:
            block.append(Paragraph(f"<b>{_esc(d.get('term', ''))}:</b> {_esc(d.get('definition', ''))}", callout_style))

        bullets = sec.get("bullet_points") or []
        if bullets:
            for b in bullets:
                block.append(Paragraph(f"• {_esc(str(b))}", body_style))

        formula = sec.get("formula")
        if formula and formula.get("latex"):
            f_text = f"Equation: {_esc(formula['latex'])}"
            if formula.get("explanation"):
                f_text += f"<br/>{_esc(formula['explanation'])}"
            block.append(Paragraph(f_text, formula_style))
            for var in formula.get("variables") or []:
                block.append(Paragraph(f"  - <b>{_esc(var.get('symbol', ''))}</b>: {_esc(var.get('meaning', ''))}", caption_style))

        for ex in sec.get("examples") or []:
            ex_lines = [f"<b>Example:</b> {_esc(ex.get('problem', ''))}"]
            for idx, st in enumerate(ex.get("steps") or [], start=1):
                ex_lines.append(f"Step {idx}: {_esc(st)}")
            if ex.get("final_answer"):
                ex_lines.append(f"<b>Answer:</b> {_esc(ex['final_answer'])}")
            block.append(Paragraph("<br/>".join(ex_lines), callout_style))

        comp = sec.get("comparison_data")
        if comp and comp.get("columns") and comp.get("rows"):
            tdata = [comp["columns"]] + comp["rows"]
            col_w = (172 * mm) / max(1, len(comp["columns"]))
            ctable = Table(tdata, colWidths=[col_w] * len(comp["columns"]))
            ctable.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), ROSE_GOLD),
                        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                        ("GRID", (0, 0), (-1, -1), 0.4, TEA_ROSE),
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, BLUSH_BG]),
                        ("TOPPADDING", (0, 0), (-1, -1), 5),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                    ]
                )
            )
            block.append(Spacer(1, 4))
            block.append(ctable)
            block.append(Spacer(1, 6))

        viz = sec.get("visualization")
        sec_id = sec.get("id", "")
        img_path = diagram_images.get(sec_id)
        if img_path and img_path.exists():
            try:
                rl_img = RLImage(str(img_path), width=155 * mm, height=85 * mm, kind="proportional")
                block.append(Spacer(1, 4))
                block.append(rl_img)
                if viz and viz.get("title"):
                    block.append(Paragraph(f"Figure: {_esc(viz['title'])}", caption_style))
            except Exception as exc:
                logger.warning("Failed embedding diagram image %s: %s", img_path, exc)
        elif viz and viz.get("code"):
            block.append(Paragraph(f"<b>Diagram ({_esc(viz.get('engine', 'mermaid'))}):</b> {_esc(viz.get('title', 'Visual'))}", caption_style))

        sec_refs = sec.get("references") or []
        if sec_refs:
            ref_strs = [
                f"{r.get('document_title', 'Textbook')} (p. {r.get('page_number')})"
                for r in sec_refs
                if r.get("page_number")
            ]
            if ref_strs:
                block.append(Paragraph(f"<i>Verified Textbook References: {_esc(', '.join(ref_strs))}</i>", caption_style))
        elif sec.get("source_type") == "unverified_general":
            block.append(Paragraph("<i>Note: Generated from general academic knowledge (no matching textbook citation in uploaded documents).</i>", caption_style))

        block.append(Spacer(1, 6))
        if len(block) >= 2:
            story.append(KeepTogether(block[:2]))
            story.extend(block[2:])
        else:
            story.extend(block)

    # Final References, SA-PCG Coverage & Mapped Questions Section
    graph_nodes = concept_graph.get("nodes") or []
    if graph_nodes:
        story.append(HRFlowable(width="100%", thickness=0.8, color=TEA_ROSE))
        story.append(Paragraph("Syllabus-Anchored Concept Coverage", topic_style))
        counts = concept_graph.get("counts") or {}
        story.append(
            Paragraph(
                f"Covered: {counts.get('covered', 0)} · Partial: {counts.get('partial', 0)} · Pending: {counts.get('pending', 0)} "
                f"(Overall: {concept_graph.get('coverage_pct', 0)}%)",
                body_style,
            )
        )
        pyq_items: list[dict[str, Any]] = []
        practice_items: list[dict[str, Any]] = []
        for gn in graph_nodes:
            if gn.get("coverage_state") in ("covered", "partial"):
                for pq in gn.get("previous_year_questions") or []:
                    pyq_items.append({**pq, "concept": gn.get("title", "")})
                for aq in gn.get("ai_practice_questions") or []:
                    if aq.get("teacher_approved"):
                        practice_items.append({**aq, "concept": gn.get("title", "")})

        if pyq_items:
            story.append(Paragraph("Relevant Previous-Year Examination Questions", subtopic_style))
            for pq in pyq_items[:10]:
                yr = f" ({pq['exam_year']})" if pq.get("exam_year") else ""
                mk = f" [{pq['marks']}m]" if pq.get("marks") else ""
                story.append(
                    Paragraph(
                        f"• <b>[{_esc(pq.get('concept', ''))}{_esc(yr)}{_esc(mk)}]</b> {_esc(pq.get('question_text', ''))}",
                        body_style,
                    )
                )

        if practice_items:
            story.append(Paragraph("Teacher-Approved AI Practice Questions", subtopic_style))
            for aq in practice_items[:8]:
                mk = f" [{aq['marks']}m]" if aq.get("marks") else ""
                story.append(
                    Paragraph(
                        f"• <b>[{_esc(aq.get('concept', ''))}{_esc(mk)}]</b> {_esc(aq.get('question_text', ''))}",
                        body_style,
                    )
                )

    if refs:
        story.append(HRFlowable(width="100%", thickness=0.8, color=TEA_ROSE))
        story.append(Paragraph("Textbook & Document References", topic_style))
        for r in refs:
            p_label = f"Page {r.get('page_number')}" if r.get("page_number") else "Page N/A"
            ch_label = f" | Chapter: {r.get('chapter')}" if r.get("chapter") else ""
            story.append(Paragraph(f"• <b>{_esc(r.get('document_title', 'Document'))}</b> ({p_label}{_esc(ch_label)})", body_style))

    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)

    # Read actual page count via PyMuPDF
    import pymupdf

    with pymupdf.open(str(output_path)) as pdf_doc:
        page_count = len(pdf_doc)
    return output_path, page_count


def _group_sections_into_boards(sections: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mirrors IDLE deterministic pagination so each board renders cleanly on one landscape slide."""
    if not sections:
        return []
    boards: list[dict[str, Any]] = []
    cur_items: list[dict[str, Any]] = []
    cur_weight = 0
    cur_topic = str(sections[0].get("topic") or "Lecture Concept")

    for sec in sections:
        has_diag = bool((sec.get("visualization") or {}).get("code") and (sec.get("visualization") or {}).get("is_valid", True))
        has_tbl = bool((sec.get("comparison_data") or {}).get("columns"))
        has_formula = bool((sec.get("formula") or {}).get("latex"))
        weight = 1
        if len(sec.get("explanation") or "") > 260 or len(sec.get("bullet_points") or []) > 4:
            weight += 1
        if has_diag or has_tbl:
            weight += 2
        if has_formula:
            weight += 1
        if sec.get("examples"):
            weight += 1
        weight = min(4, weight)

        topic = str(sec.get("topic") or cur_topic)
        topic_changed = bool(topic and cur_topic and topic != cur_topic and cur_items)
        page_full = bool(cur_weight + weight > 4 and cur_items)

        if topic_changed or page_full:
            boards.append({"board_number": len(boards) + 1, "topic": cur_topic, "sections": cur_items})
            cur_items = []
            cur_weight = 0
            cur_topic = topic

        cur_items.append(sec)
        cur_weight += weight

    if cur_items:
        boards.append({"board_number": len(boards) + 1, "topic": cur_topic, "sections": cur_items})
    return boards


def generate_visualizations_pdf(
    canonical: dict[str, Any],
    output_path: Path,
    board_images: list[dict[str, Any]] | None = None,
    diagram_images: dict[str, Path] | None = None,
    page_size_name: str = "A4",
) -> tuple[Path, int]:
    """
    Generates a separate landscape presentation-style PDF containing one board per page.
    Uses captured high-res frontend board PNGs when provided, with full vector fallback
    for definitions, formulas, comparison tables, examples, and diagrams.
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    base_size = LETTER if page_size_name.upper() == "LETTER" else A4
    pagesize = landscape(base_size)
    page_w, page_h = pagesize

    meta = canonical.get("metadata", {})
    all_sections = canonical.get("sections", [])
    sections = [s for s in all_sections if s.get("approval_status", "approved") != "rejected"]
    if meta.get("require_teacher_approval"):
        approved_only = [s for s in sections if s.get("approval_status") == "approved"]
        if approved_only:
            sections = approved_only
    sections = _deduplicate_sections_for_pdf(sections)

    boards = _group_sections_into_boards(sections)
    diagram_images = diagram_images or {}
    board_images = board_images or []

    lecture_title = meta.get("title") or "Lecture Visualizations"
    subject_label = f"{meta.get('subject_code', '')} {meta.get('subject_name', '')}".strip() or "LIVECLASS AI"
    gen_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    styles = getSampleStyleSheet()
    board_kicker = ParagraphStyle(
        "VizKicker",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=9,
        leading=12,
        textColor=ROSE_GOLD,
        spaceAfter=2,
    )
    board_title_style = ParagraphStyle(
        "VizTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=16,
        leading=20,
        textColor=CHARCOAL,
        spaceAfter=6,
    )
    sec_title_style = ParagraphStyle(
        "VizSecTitle",
        parent=styles["Heading3"],
        fontName="Helvetica-Bold",
        fontSize=11.5,
        leading=15,
        textColor=ROSE_GOLD,
        spaceAfter=3,
    )
    body_style = ParagraphStyle(
        "VizBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13.5,
        textColor=CHARCOAL,
        spaceAfter=4,
    )
    formula_style = ParagraphStyle(
        "VizFormula",
        parent=styles["Normal"],
        fontName="Courier-Bold",
        fontSize=10,
        leading=14,
        textColor=CHARCOAL,
        backColor=BLUSH_BG,
        borderPadding=6,
        spaceAfter=4,
    )

    def _draw_landscape_chrome(canvas_obj, doc_obj):
        canvas_obj.saveState()
        if board_images:
            # Dark blackboard canvas background matching the projector view
            canvas_obj.setFillColor(colors.HexColor("#15201C"))
            canvas_obj.rect(0, 0, page_w, page_h, stroke=0, fill=1)
        canvas_obj.setStrokeColor(colors.HexColor("#757D79") if board_images else TEA_ROSE)
        canvas_obj.setLineWidth(0.7)
        canvas_obj.line(12 * mm, 10 * mm, page_w - 12 * mm, 10 * mm)
        canvas_obj.setFont("Helvetica", 8)
        canvas_obj.setFillColor(colors.HexColor("#C7D2CC") if board_images else MUTED)
        board_title = ""
        if board_images and 1 <= doc_obj.page <= len(board_images):
            board_title = str(board_images[doc_obj.page - 1].get("title") or board_images[doc_obj.page - 1].get("topic") or "")
        left_label = f"{lecture_title}  |  {board_title or subject_label}"
        canvas_obj.drawString(12 * mm, 6 * mm, left_label[:110])
        canvas_obj.drawRightString(page_w - 12 * mm, 6 * mm, f"Teacher Blackboard Export  |  {gen_date}  |  Page {doc_obj.page}")
        canvas_obj.restoreState()

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=pagesize,
        leftMargin=8 * mm if board_images else 14 * mm,
        rightMargin=8 * mm if board_images else 14 * mm,
        topMargin=8 * mm if board_images else 12 * mm,
        bottomMargin=13 * mm if board_images else 16 * mm,
        title=f"{lecture_title} — Visualizations",
        author=meta.get("teacher_name", "Teacher"),
    )

    story: list[Any] = []

    if board_images:
        total_b = len(board_images)
        for idx, bi in enumerate(board_images):
            if idx > 0:
                story.append(PageBreak())
            img_path = bi.get("image_path")
            if img_path and Path(img_path).exists():
                story.append(
                    RLImage(
                        str(img_path),
                        width=max(100.0, float(doc.width) - 24.0),
                        height=max(100.0, float(doc.height) - 24.0),
                        kind="proportional",
                    )
                )
            else:
                b_title = str(bi.get("title") or bi.get("topic") or f"Board {idx + 1}")
                story.append(Paragraph(_esc(f"{subject_label.upper()}  ·  BOARD {idx + 1} OF {total_b}: {b_title}"), board_kicker))
                story.append(Paragraph("Board visual image unavailable.", body_style))
    elif not boards:
        story.append(Paragraph(_esc(f"{subject_label.upper()}  ·  VISUALIZATIONS"), board_kicker))
        story.append(Paragraph(_esc(lecture_title), board_title_style))
        story.append(Paragraph("No visualization boards were generated for this lecture session yet.", body_style))
    else:
        total_b = len(boards)
        for idx, board in enumerate(boards):
            if idx > 0:
                story.append(PageBreak())
            story.append(Paragraph(_esc(f"{subject_label.upper()}  ·  BOARD {idx + 1} OF {total_b}"), board_kicker))
            story.append(Paragraph(_esc(board["topic"]), board_title_style))
            story.append(HRFlowable(width="100%", thickness=0.8, color=BEIGE))
            story.append(Spacer(1, 6))

            for sec in board["sections"]:
                ctype = str(sec.get("content_type") or "explanation").replace("_", " ").title()
                story.append(Paragraph(_esc(f"{sec.get('title') or board['topic']} [{ctype}]"), sec_title_style))
                if sec.get("explanation"):
                    story.append(Paragraph(_esc(sec["explanation"]), body_style))
                for d in sec.get("definitions") or []:
                    story.append(Paragraph(f"<b>{_esc(d.get('term', ''))}:</b> {_esc(d.get('definition', ''))}", body_style))
                for b in (sec.get("bullet_points") or [])[:5]:
                    story.append(Paragraph(f"• {_esc(str(b))}", body_style))

                formula = sec.get("formula")
                if formula and formula.get("latex"):
                    story.append(Paragraph(f"Equation: {_esc(formula['latex'])}", formula_style))

                comp = sec.get("comparison_data")
                if comp and comp.get("columns") and comp.get("rows"):
                    tdata = [comp["columns"]] + comp["rows"]
                    col_w = (260 * mm) / max(1, len(comp["columns"]))
                    ctable = Table(tdata, colWidths=[col_w] * len(comp["columns"]))
                    ctable.setStyle(
                        TableStyle(
                            [
                                ("BACKGROUND", (0, 0), (-1, 0), ROSE_GOLD),
                                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                                ("GRID", (0, 0), (-1, -1), 0.4, TEA_ROSE),
                                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, BLUSH_BG]),
                                ("TOPPADDING", (0, 0), (-1, -1), 4),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                            ]
                        )
                    )
                    story.append(ctable)
                    story.append(Spacer(1, 5))

                sec_id = str(sec.get("id") or "")
                img_path = diagram_images.get(sec_id)
                if img_path and img_path.exists():
                    story.append(RLImage(str(img_path), width=200 * mm, height=90 * mm, kind="proportional"))
                elif (sec.get("visualization") or {}).get("code"):
                    viz = sec["visualization"]
                    story.append(Paragraph(f"<i>Diagram ({_esc(viz.get('engine', 'mermaid'))}): {_esc(viz.get('title', ''))}</i>", body_style))

                story.append(Spacer(1, 4))

    doc.build(story, onFirstPage=_draw_landscape_chrome, onLaterPages=_draw_landscape_chrome)

    import pymupdf

    with pymupdf.open(str(output_path)) as pdf_doc:
        page_count = len(pdf_doc)
    return output_path, page_count
