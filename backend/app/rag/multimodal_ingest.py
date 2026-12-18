from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from PIL import Image
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import TextbookFigure, UploadedDocument
from app.rag.pdf_ingest import ExtractedChunk
from app.utils.logger import get_logger
from app.utils.text import extract_keywords

logger = get_logger("rag.multimodal")

_CAPTION_RE = re.compile(
    r"^(?:Fig(?:\.|ure)?|Diagram|Table|Chart|Algorithm|Plate)\s*[0-9]+(?:\.[0-9]+)?[:.\-\s]+.*$",
    re.IGNORECASE,
)

_PADDLE_OCR_INSTANCE: Any = None
_PADDLE_OCR_TRIED: bool = False


def _get_paddle_ocr() -> Any:
    """Lazily initializes PaddleOCR when installed and outside offline pytest runs."""
    global _PADDLE_OCR_INSTANCE, _PADDLE_OCR_TRIED
    if _PADDLE_OCR_TRIED:
        return _PADDLE_OCR_INSTANCE
    _PADDLE_OCR_TRIED = True
    try:
        if os.environ.get("PYTEST_CURRENT_TEST"):
            return None
        from paddleocr import PaddleOCR  # type: ignore

        _PADDLE_OCR_INSTANCE = PaddleOCR(use_angle_cls=False, lang="en", show_log=False)
    except Exception as exc:
        logger.info("PaddleOCR unavailable or offline (%s); using PyMuPDF fallback.", exc)
        _PADDLE_OCR_INSTANCE = None
    return _PADDLE_OCR_INSTANCE


def _ocr_image_text(img_path: Path) -> str:
    ocr = _get_paddle_ocr()
    if ocr is None or not img_path.exists():
        return ""
    try:
        arr = np.array(Image.open(img_path).convert("RGB"))
        result = ocr.ocr(arr, cls=False)
        lines: list[str] = []
        for block in result or []:
            for entry in block or []:
                if isinstance(entry, (list, tuple)) and len(entry) >= 2 and isinstance(entry[1], (list, tuple)):
                    txt = str(entry[1][0]).strip()
                    if txt:
                        lines.append(txt)
        return " ".join(lines).strip()
    except Exception:
        return ""


@dataclass
class ExtractedFigureRecord:
    page_number: int
    figure_label: str
    caption: str
    kind: str  # figure|table|equation|scanned_page
    image_path: str
    related_text: str
    keywords: list[str] = field(default_factory=list)
    width: int = 0
    height: int = 0


def extract_multimodal_from_pdf(
    pdf_path: Path,
    subject_id: str,
    document_id: str,
    start_chunk_index: int = 0,
) -> tuple[list[ExtractedFigureRecord], list[ExtractedChunk]]:
    """
    PTAVO Core Module 6:
    Extracts embedded images/diagrams, captions, tables, and scanned-page OCR
    using PyMuPDF (+ PaddleOCR when available on scanned pages) without ever
    fabricating page numbers or citations.
    """
    if not pdf_path.exists():
        return [], []

    settings = get_settings()
    fig_dir = settings.resolved_storage_dir / "figures" / subject_id
    fig_dir.mkdir(parents=True, exist_ok=True)

    figures: list[ExtractedFigureRecord] = []
    extra_chunks: list[ExtractedChunk] = []
    chunk_idx = start_chunk_index

    with fitz.open(str(pdf_path)) as doc:
        for page_zero_idx in range(len(doc)):
            page_num = page_zero_idx + 1
            page = doc.load_page(page_zero_idx)
            raw_text = (page.get_text("text") or "").strip()
            lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
            captions = [ln for ln in lines if _CAPTION_RE.match(ln)]
            page_context = re.sub(r"\s+", " ", " ".join(lines))[:420]

            # 1. Extract embedded raster diagrams / textbook illustrations
            seen_xrefs: set[int] = set()
            page_img_infos = page.get_images(full=True) or []
            fig_counter = 0
            for img_info in page_img_infos:
                xref = int(img_info[0])
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    extracted = doc.extract_image(xref)
                except Exception:
                    continue
                if not extracted or not extracted.get("image"):
                    continue
                w = int(extracted.get("width") or 0)
                h = int(extracted.get("height") or 0)
                if w < 64 or h < 48:
                    continue  # skip tiny decorative bullet/border icons

                fig_counter += 1
                ext = extracted.get("ext", "png").lower()
                if ext not in ("png", "jpg", "jpeg", "webp"):
                    ext = "png"
                out_file = fig_dir / f"{document_id}_p{page_num}_fig{fig_counter}.{ext}"
                out_file.write_bytes(extracted["image"])

                matched_caption = captions[fig_counter - 1] if fig_counter - 1 < len(captions) else ""
                fig_label = (
                    matched_caption.split(":", 1)[0].strip()
                    if ":" in matched_caption
                    else f"Figure p.{page_num}.{fig_counter}"
                )
                ocr_snippet = _ocr_image_text(out_file) if not page_context else ""
                combined_rel = f"{matched_caption} {ocr_snippet} {page_context}".strip()[:600]
                kws = extract_keywords(combined_rel, top_n=10)

                figures.append(
                    ExtractedFigureRecord(
                        page_number=page_num,
                        figure_label=fig_label[:120],
                        caption=matched_caption[:400],
                        kind="table" if "table" in matched_caption.lower() else "figure",
                        image_path=str(out_file),
                        related_text=combined_rel,
                        keywords=kws,
                        width=w,
                        height=h,
                    )
                )

            # 2. Extract structured tables via PyMuPDF find_tables (when supported)
            try:
                tables = page.find_tables()
                for t_idx, tbl in enumerate(getattr(tables, "tables", []) or [], start=1):
                    rows = tbl.extract() or []
                    cleaned_rows = [
                        " | ".join(str(c or "").replace("\n", " ").strip() for c in row)
                        for row in rows
                        if any(str(c or "").strip() for c in row)
                    ]
                    if len(cleaned_rows) >= 2:
                        table_text = f"Table {t_idx} (Page {page_num}): " + " ; ".join(cleaned_rows[:12])
                        extra_chunks.append(
                            ExtractedChunk(
                                page_number=page_num,
                                chunk_index=chunk_idx,
                                heading=f"Table {t_idx} (Page {page_num})",
                                content=table_text[:1200],
                            )
                        )
                        chunk_idx += 1
            except Exception:
                pass

            # 3. Scanned page OCR fallback when embedded text is sparse (< 40 chars)
            if len(raw_text) < 40:
                pix = page.get_pixmap(dpi=160)
                scan_file = fig_dir / f"{document_id}_p{page_num}_scanned.png"
                pix.save(str(scan_file))
                ocr_txt = _ocr_image_text(scan_file)
                related = ocr_txt or f"Scanned textbook page {page_num} preserved for visual inspection."
                figures.append(
                    ExtractedFigureRecord(
                        page_number=page_num,
                        figure_label=f"Scanned Page {page_num}",
                        caption=ocr_txt[:320] if ocr_txt else f"Scanned page {page_num}",
                        kind="scanned_page",
                        image_path=str(scan_file),
                        related_text=related[:600],
                        keywords=extract_keywords(related, top_n=10),
                        width=pix.width,
                        height=pix.height,
                    )
                )
                if ocr_txt and len(ocr_txt) >= 15:
                    extra_chunks.append(
                        ExtractedChunk(
                            page_number=page_num,
                            chunk_index=chunk_idx,
                            heading=f"Scanned Page {page_num} OCR",
                            content=ocr_txt[:1200],
                        )
                    )
                    chunk_idx += 1

    logger.info(
        "Multimodal extraction for doc %s: %d figures/scans, %d table/OCR chunks",
        document_id,
        len(figures),
        len(extra_chunks),
    )
    return figures, extra_chunks


def retrieve_relevant_figures(
    db: Session,
    subject_id: str | None,
    query: str,
    selected_textbook_id: str | None = None,
    top_k: int = 3,
) -> list[dict[str, Any]]:
    """
    Retrieves extracted Original Textbook Figures / Tables / Scanned Diagrams
    matching the active concept/query while preserving exact document & page citations.
    """
    if not subject_id:
        return []

    figs = db.query(TextbookFigure).filter(TextbookFigure.subject_id == subject_id).all()
    if not figs:
        return []

    doc_titles = {
        d.id: d.title
        for d in db.query(UploadedDocument).filter(UploadedDocument.subject_id == subject_id).all()
    }
    q_kws = set(extract_keywords(query, top_n=12))
    q_low = (query or "").lower()

    scored: list[tuple[float, TextbookFigure]] = []
    for f in figs:
        hay = f"{f.figure_label} {f.caption} {f.related_text} {' '.join(f.keywords or [])}".lower()
        overlap = sum(1 for k in q_kws if k in hay)
        score = overlap / max(1, len(q_kws))
        if f.caption and any(tok in q_low for tok in extract_keywords(f.caption, top_n=4)):
            score += 0.25
        if selected_textbook_id and f.document_id == selected_textbook_id:
            score += 0.15
        if score >= 0.12 or (not q_kws and f.kind == "figure"):
            scored.append((round(score, 3), f))

    scored.sort(key=lambda x: x[0], reverse=True)
    out: list[dict[str, Any]] = []
    for score, f in scored[:top_k]:
        out.append(
            {
                "id": f.id,
                "document_id": f.document_id,
                "document_title": doc_titles.get(f.document_id, "Textbook"),
                "page_number": f.page_number,
                "figure_label": f.figure_label,
                "caption": f.caption,
                "kind": f.kind,
                "image_url": f"/api/documents/figures/{f.id}/image",
                "score": score,
                "source_origin": "Original Textbook Figure",
            }
        )
    return out
