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


_CHAPTER_UNIT_RE = re.compile(
    r"^(?:UNIT|MODULE|CHAPTER)\s*[-–:#]?\s*([0-9IVX]+)\s*[:.\-–]?\s*(.*)$",
    re.IGNORECASE,
)
_NUMBERED_TOPIC_RE = re.compile(r"^(\d+(?:\.\d+){0,2})\s+([A-Za-z][^\n]{2,110})$")


def _extract_toc_hierarchy(doc: Any) -> list[dict[str, object]]:
    """Extracts hierarchical Unit/Topic/Subtopic structure from PDF bookmarks (TOC)."""
    toc = doc.get_toc(simple=True) or []
    if len(toc) < 2:
        return []

    units: list[dict[str, object]] = []
    current_unit: dict[str, object] | None = None
    current_topic: dict[str, object] | None = None

    for level, raw_title, page_no in toc:
        title = re.sub(r"\s+", " ", str(raw_title or "")).strip()
        if not title or len(title) < 2:
            continue
        lower = title.lower()
        if lower in {"contents", "table of contents", "index", "preface", "bibliography", "references"}:
            continue
        pnum = int(page_no) if page_no and int(page_no) > 0 else None

        if level == 1 or _CHAPTER_UNIT_RE.match(title):
            current_unit = {
                "unit_number": len(units) + 1,
                "title": title[:220],
                "page_start": pnum,
                "topics": [],
            }
            units.append(current_unit)
            current_topic = None
        elif level == 2:
            if current_unit is None:
                current_unit = {"unit_number": 1, "title": "Unit 1", "page_start": pnum, "topics": []}
                units.append(current_unit)
            current_topic = {
                "title": title[:220],
                "page_number": pnum,
                "subtopics": [],
                "concepts": [title[:160]],
            }
            current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
        elif level >= 3:
            if current_unit is None:
                current_unit = {"unit_number": 1, "title": "Unit 1", "page_start": pnum, "topics": []}
                units.append(current_unit)
            if current_topic is None:
                current_topic = {
                    "title": title[:220],
                    "page_number": pnum,
                    "subtopics": [],
                    "concepts": [title[:160]],
                }
                current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
            else:
                current_topic["subtopics"].append(  # type: ignore[union-attr]
                    {"title": title[:220], "page_number": pnum, "concepts": [title[:160]]}
                )
    return [u for u in units if u.get("topics")]


def _parse_roman_or_int(token: str) -> int | None:
    tok = (token or "").strip().upper()
    if tok.isdigit():
        return int(tok)
    romans = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6, "VII": 7, "VIII": 8, "IX": 9, "X": 10}
    return romans.get(tok)


def detect_single_unit_from_name(name: str) -> int | None:
    m = re.search(r"(?:unit|module)[_\s\-:]*([0-9]+|[IVX]+)\b", name or "", re.IGNORECASE)
    if not m:
        return None
    return _parse_roman_or_int(m.group(1))


def extract_textbook_hierarchy(
    pdf_path: Path,
    source_scope: str = "textbook_derived",
    filename_hint: str = "",
) -> list[dict[str, object]]:
    """
    Automatically extracts Units/Chapters -> Topics -> Subtopics -> Concepts with verified
    page numbers from an uploaded textbook or syllabus PDF using:
    1. Embedded PDF Table of Contents (bookmarks)
    2. Font-size, boldness, and numbering hierarchy via PyMuPDF layout blocks
    Preserves single-unit documents (e.g. Unit 4 notes) under their detected unit instead
    of splitting every large heading into a separate syllabus unit.
    """
    if not pdf_path.exists():
        raise FileNotFoundError(f"PDF file not found: {pdf_path}")

    hinted_unit_no = detect_single_unit_from_name(filename_hint or pdf_path.name)

    with fitz.open(str(pdf_path)) as doc:
        toc_units = _extract_toc_hierarchy(doc)
        if toc_units:
            if hinted_unit_no is not None and len(toc_units) > 1:
                # Single-unit notes with TOC chapters: consolidate into the detected unit with a warning flag
                merged_topics = []
                for u in toc_units:
                    for t in (u.get("topics") or []):  # type: ignore[union-attr]
                        merged_topics.append(t)
                return [
                    {
                        "unit_number": hinted_unit_no,
                        "title": f"Unit {hinted_unit_no}: {toc_units[0].get('title') or 'Notes'}",
                        "page_start": toc_units[0].get("page_start"),
                        "multi_unit_warning": False,
                        "topics": merged_topics,
                    }
                ]
            return toc_units

        # Layout-based extraction using font size + bold flags + numbering
        span_samples: list[tuple[int, float, bool, str]] = []
        size_counts: dict[float, int] = {}

        for page_idx in range(len(doc)):
            page_num = page_idx + 1
            page_dict = doc.load_page(page_idx).get_text("dict") or {}
            for block in page_dict.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    line_text_parts: list[str] = []
                    max_size = 0.0
                    is_bold = False
                    for sp in line.get("spans", []):
                        txt = str(sp.get("text") or "").strip()
                        if not txt:
                            continue
                        sz = round(float(sp.get("size") or 10.0), 1)
                        fl = int(sp.get("flags") or 0)
                        line_text_parts.append(txt)
                        max_size = max(max_size, sz)
                        if (fl & 16) or "bold" in str(sp.get("font") or "").lower():
                            is_bold = True
                        size_counts[sz] = size_counts.get(sz, 0) + len(txt)
                    joined = re.sub(r"\s+", " ", " ".join(line_text_parts)).strip()
                    if 3 <= len(joined) <= 130:
                        span_samples.append((page_num, max_size, is_bold, joined))

        body_size = max(size_counts.items(), key=lambda kv: kv[1])[0] if size_counts else 11.0
        units: list[dict[str, object]] = []
        explicit_unit_numbers: set[int] = set()
        current_unit: dict[str, object] | None = None
        current_topic: dict[str, object] | None = None

        for page_num, sz, is_bold, text in span_samples:
            unit_m = _CHAPTER_UNIT_RE.match(text)
            num_m = _NUMBERED_TOPIC_RE.match(text)
            is_large_heading = sz >= body_size + 2.5
            is_sub_heading = (sz >= body_size + 1.0 or is_bold) and len(text.split()) <= 12

            # Only start a new Unit on explicit UNIT/MODULE/CHAPTER headers (or large heading when NOT a single-unit file)
            if unit_m or (hinted_unit_no is None and sz >= body_size + 4.5 and len(text.split()) <= 12):
                parsed_num = _parse_roman_or_int(unit_m.group(1)) if unit_m else None
                if parsed_num is not None:
                    explicit_unit_numbers.add(parsed_num)
                if hinted_unit_no is not None and current_unit is not None:
                    # Keep single-unit document under its single unit, demoting extra headings to Topics
                    demoted = (unit_m.group(2).strip() or text) if unit_m else text
                    current_topic = {
                        "title": demoted[:220],
                        "page_number": page_num,
                        "subtopics": [],
                        "concepts": [demoted[:160]],
                    }
                    current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
                    continue
                title = (unit_m.group(2).strip() or text) if unit_m else text
                u_num = parsed_num or hinted_unit_no or (len(units) + 1)
                current_unit = {
                    "unit_number": u_num,
                    "title": title[:220],
                    "page_start": page_num,
                    "topics": [],
                }
                units.append(current_unit)
                current_topic = None
                continue

            if num_m:
                num_code, heading_title = num_m.group(1), num_m.group(2).strip()
                depth = num_code.count(".")
                if current_unit is None:
                    u_num = hinted_unit_no or 1
                    current_unit = {"unit_number": u_num, "title": f"Unit {u_num}", "page_start": page_num, "topics": []}
                    units.append(current_unit)
                if depth <= 1:
                    current_topic = {
                        "title": heading_title[:220],
                        "page_number": page_num,
                        "subtopics": [],
                        "concepts": [heading_title[:160]],
                    }
                    current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
                else:
                    if current_topic is None:
                        current_topic = {
                            "title": heading_title[:220],
                            "page_number": page_num,
                            "subtopics": [],
                            "concepts": [heading_title[:160]],
                        }
                        current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
                    else:
                        current_topic["subtopics"].append(  # type: ignore[union-attr]
                            {"title": heading_title[:220], "page_number": page_num, "concepts": [heading_title[:160]]}
                        )
                continue

            if is_large_heading and len(text.split()) <= 12 and not text.endswith("."):
                if current_unit is None:
                    u_num = hinted_unit_no or 1
                    current_unit = {"unit_number": u_num, "title": f"Unit {u_num}", "page_start": page_num, "topics": []}
                    units.append(current_unit)
                current_topic = {
                    "title": text[:220],
                    "page_number": page_num,
                    "subtopics": [],
                    "concepts": [text[:160]],
                }
                current_unit["topics"].append(current_topic)  # type: ignore[union-attr]
            elif is_sub_heading and current_topic is not None and not text.endswith("."):
                existing_subs = {s["title"].lower() for s in current_topic["subtopics"]}  # type: ignore[index]
                if text.lower() not in existing_subs and text.lower() != str(current_topic["title"]).lower():
                    current_topic["subtopics"].append(  # type: ignore[union-attr]
                        {"title": text[:220], "page_number": page_num, "concepts": [text[:160]]}
                    )

        # Fallback to legacy syllabus regex if layout produced empty structure
        if not units and source_scope == "official_syllabus":
            legacy = extract_syllabus_topics(pdf_path)
            return [
                {
                    "unit_number": idx,
                    "title": str(u.get("title") or f"Unit {idx}"),
                    "page_start": None,
                    "topics": [
                        {"title": str(t), "page_number": None, "subtopics": [], "concepts": [str(t)]}
                        for t in (u.get("topics") or [])
                    ],
                }
                for idx, u in enumerate(legacy, start=1)
            ]

        valid_units = [u for u in units if u.get("topics")]
        if hinted_unit_no is not None and len(explicit_unit_numbers) > 1 and valid_units:
            valid_units[0]["multi_unit_warning"] = True
        return valid_units


def compute_hierarchy_diff(
    old_hierarchy: list[dict[str, object]],
    new_hierarchy: list[dict[str, object]],
) -> dict[str, object]:
    """Computes added/removed/unchanged topic titles between an existing approved structure and a re-extracted draft."""
    old_topics = {
        str(t.get("title", "")).strip().lower()
        for u in old_hierarchy
        for t in (u.get("topics") or [])  # type: ignore[union-attr]
        if str(t.get("title", "")).strip()
    }
    new_topics = {
        str(t.get("title", "")).strip().lower()
        for u in new_hierarchy
        for t in (u.get("topics") or [])  # type: ignore[union-attr]
        if str(t.get("title", "")).strip()
    }
    return {
        "added_topics": sorted(new_topics - old_topics),
        "removed_topics": sorted(old_topics - new_topics),
        "retained_count": len(old_topics & new_topics),
    }
