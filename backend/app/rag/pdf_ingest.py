from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import pymupdf as fitz

from app.utils.logger import get_logger

logger = get_logger("rag.pdf_ingest")


@dataclass
class ExtractedChunk:
    page_number: int
    chunk_index: int
    heading: str
    content: str


_HEADING_RE = re.compile(
    r"^(?:(?:CHAPTER|UNIT|SECTION|MODULE)\s+[0-9IVX]+[:.\s-]*.*|[0-9]+(?:\.[0-9]+)*\s+[A-Z][^\n]{2,90})$"
)


def _detect_heading(lines: Iterable[str], fallback_heading: str) -> str:
    for raw in lines:
        line = raw.strip()
        if not line or len(line) > 100:
            continue
        if _HEADING_RE.match(line):
            return line
        if line.isupper() and 4 <= len(line) <= 80 and any(c.isalpha() for c in line):
            return line.title()
    return fallback_heading


def extract_pdf_chunks(
    pdf_path: Path,
    chunk_size_chars: int = 900,
    chunk_overlap_chars: int = 150,
) -> tuple[int, list[ExtractedChunk], list[str]]:
    """
    Extracts text page-by-page using PyMuPDF, preserving exact 1-based page numbers,
    detected headings, and overlapping semantic chunks.
    Returns: (page_count, chunks, detected_headings)
    """
    if not pdf_path.exists():
        raise FileNotFoundError(f"PDF file not found: {pdf_path}")

    chunks: list[ExtractedChunk] = []
    detected_headings: list[str] = []
    current_heading = ""
    chunk_idx = 0

    with fitz.open(str(pdf_path)) as doc:
        page_count = len(doc)
        for page_zero_idx in range(page_count):
            page_num = page_zero_idx + 1
            page = doc.load_page(page_zero_idx)
            raw_text = (page.get_text("text") or "").strip()
            if not raw_text:
                continue

            lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
            new_heading = _detect_heading(lines[:10], current_heading)
            if new_heading and new_heading != current_heading:
                current_heading = new_heading
                if new_heading not in detected_headings:
                    detected_headings.append(new_heading)

            normalized = re.sub(r"\s+", " ", " ".join(lines)).strip()
            if not normalized:
                continue

            start = 0
            text_len = len(normalized)
            while start < text_len:
                end = min(text_len, start + chunk_size_chars)
                if end < text_len:
                    # Try breaking cleanly on sentence or space boundary
                    period_pos = normalized.rfind(". ", start + chunk_size_chars // 2, end)
                    space_pos = normalized.rfind(" ", start + chunk_size_chars // 2, end)
                    if period_pos != -1:
                        end = period_pos + 1
                    elif space_pos != -1:
                        end = space_pos

                piece = normalized[start:end].strip()
                if len(piece) >= 20 or text_len <= chunk_size_chars:
                    chunks.append(
                        ExtractedChunk(
                            page_number=page_num,
                            chunk_index=chunk_idx,
                            heading=current_heading,
                            content=piece,
                        )
                    )
                    chunk_idx += 1

                if end >= text_len:
                    break
                next_start = max(start + 1, end - chunk_overlap_chars)
                start = next_start

    logger.info(
        "Extracted %d chunks across %d pages from %s",
        len(chunks),
        page_count,
        pdf_path.name,
    )
    return page_count, chunks, detected_headings


def extract_syllabus_topics(pdf_path: Path) -> list[dict[str, object]]:
    """Extracts structured unit/topic candidates from an uploaded syllabus PDF."""
    units: list[dict[str, object]] = []
    current_unit: dict[str, object] | None = None

    with fitz.open(str(pdf_path)) as doc:
        for page_idx in range(len(doc)):
            text = doc.load_page(page_idx).get_text("text") or ""
            for raw_line in text.splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                unit_match = re.match(
                    r"^(?:UNIT|MODULE)\s*[-–:]?\s*([0-9IVX]+)\s*[:.\-–]?\s*(.*)$",
                    line,
                    re.IGNORECASE,
                )
                if unit_match:
                    title = unit_match.group(2).strip() or f"Unit {unit_match.group(1)}"
                    current_unit = {
                        "unit_label": unit_match.group(1),
                        "title": title[:200],
                        "topics": [],
                    }
                    units.append(current_unit)
                elif current_unit is not None and 4 <= len(line) <= 180:
                    # Split comma/semicolon-separated syllabus items
                    parts = [p.strip(" •-*–") for p in re.split(r"[;•]", line) if p.strip(" •-*–")]
                    for part in parts:
                        if 3 <= len(part) <= 160 and part not in current_unit["topics"]:
                            current_unit["topics"].append(part)

    return units
