from __future__ import annotations

import asyncio
import base64
import io
import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pymupdf
from PIL import Image as PILImage

from app.config import get_settings
from app.database.models import LectureConceptState, LectureSession
from app.database.session import get_session_factory, init_db, reset_engine
from app.lecture.concept_tracker import is_irrelevant_classroom_chatter, is_meta_boilerplate_output
from app.lecture.intelligence import process_transcript_window, rebuild_canonical_document
from app.llm.provider_manager import LLMCallResult
from app.pdf.generator import generate_lecture_notes_pdf, generate_visualizations_pdf


def test_classroom_chatter_and_duplicate_concept_prevention_html_lecture(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_dedup.db'}")
    get_settings.cache_clear()
    reset_engine()
    init_db()

    # 1. Non-educational classroom conversation must be filtered before calling LLM
    assert is_irrelevant_classroom_chatter("Good morning everyone! Am I audible?")[0] is True
    assert is_irrelevant_classroom_chatter("Please mark your attendance and see you tomorrow.")[0] is True
    assert is_irrelevant_classroom_chatter("Good morning, HTML is a markup language used to structure web pages.")[0] is False
    assert is_meta_boilerplate_output("Lecture Continuity", "No new academic concepts were introduced.") is True

    db = get_session_factory()()
    try:
        session = LectureSession(
            teacher_name="Prof. Rao",
            title="HTML Foundations",
            ai_provider="ollama",
            status="live",
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        # Casual chatter must not invoke LLM or generate any board
        chatter_res = asyncio.run(
            process_transcript_window(
                db,
                session,
                "Good morning everyone, can you hear me? Please mark attendance.",
                timestamp_sec=5.0,
            )
        )
        assert chatter_res["skipped"] is True

        # Sequence of realistic HTML lecture utterances:
        # (a) Introduce HTML definition
        # (b) Repeat HTML definition verbatim/paraphrased (must NOT create board 2!)
        # (c) Continue HTML with new tags/elements info (must MERGE into HTML board!)
        # (d) Introduce <!DOCTYPE> declaration (new concept -> board 2)
        # (e) Repeat <!DOCTYPE> declaration (must NOT create board 3!)
        # (f) Meta filler ("Lecture Continuity") -> must be suppressed
        # (g) Truly new concept "CSS Box Model" -> board 3
        scripted_outputs = [
            {
                "topic": "HTML",
                "subtopic": "Introduction",
                "title": "Introduction to HTML",
                "content_type": "definition",
                "explanation": "HTML stands for HyperText Markup Language used to structure web pages.",
                "definitions": [{"term": "HTML", "definition": "Standard markup language for documents designed for web browsers."}],
                "bullet_points": ["Uses tags like head and body"],
                "examples": [],
                "source_type": "teacher_explanation",
                "confidence": 0.92,
                "layout_hint": "auto",
            },
            {
                "topic": "HTML",
                "subtopic": "Overview",
                "title": "What is HTML?",
                "content_type": "definition",
                "explanation": "HTML stands for HyperText Markup Language used to structure web pages.",
                "definitions": [{"term": "HTML", "definition": "Standard markup language for web documents."}],
                "bullet_points": ["Uses tags like head and body"],
                "examples": [],
                "source_type": "teacher_explanation",
                "confidence": 0.90,
                "layout_hint": "auto",
            },
            {
                "topic": "HTML",
                "subtopic": "Attributes",
                "title": "HTML Definition & Attributes",
                "content_type": "explanation",
                "explanation": "HTML elements can carry attributes such as id, class, and href for metadata.",
                "definitions": [],
                "bullet_points": ["Attributes provide extra metadata inside opening tags"],
                "examples": [{"problem": "<a href=\"https://example.com\">Link</a>", "steps": [], "final_answer": "Anchor element with href"}],
                "source_type": "teacher_explanation",
                "confidence": 0.91,
                "layout_hint": "auto",
            },
            {
                "topic": "DOCTYPE",
                "subtopic": "Document Header",
                "title": "<!DOCTYPE> Declaration",
                "content_type": "definition",
                "explanation": "The <!DOCTYPE html> declaration instructs the browser to render using HTML5 standards mode.",
                "definitions": [{"term": "<!DOCTYPE>", "definition": "Instruction telling the browser which HTML version the page uses."}],
                "bullet_points": ["Must appear as the very first line of the HTML document"],
                "examples": [],
                "source_type": "teacher_explanation",
                "confidence": 0.94,
                "layout_hint": "auto",
            },
            {
                "topic": "HTML Doctype",
                "subtopic": "Standards Mode",
                "title": "HTML Doctype Declaration",
                "content_type": "definition",
                "explanation": "The <!DOCTYPE html> declaration instructs the browser to render using HTML5 standards mode.",
                "definitions": [{"term": "DOCTYPE", "definition": "Tells the browser the HTML version."}],
                "bullet_points": ["Must appear as the very first line of the HTML document"],
                "examples": [],
                "source_type": "teacher_explanation",
                "confidence": 0.91,
                "layout_hint": "auto",
            },
            {
                "topic": "HTML",
                "subtopic": "",
                "title": "Lecture Continuity",
                "content_type": "explanation",
                "explanation": "No new academic concepts were introduced in this segment.",
                "definitions": [],
                "bullet_points": [],
                "examples": [],
                "source_type": "teacher_explanation",
                "confidence": 0.50,
                "layout_hint": "auto",
            },
            {
                "topic": "CSS Box Model",
                "subtopic": "Layout",
                "title": "CSS Box Model",
                "content_type": "architecture",
                "explanation": "Every CSS element consists of content, padding, border, and margin.",
                "definitions": [],
                "bullet_points": ["Content -> Padding -> Border -> Margin"],
                "examples": [],
                "visualization": {
                    "engine": "mermaid",
                    "diagram_type": "flowchart",
                    "title": "CSS Box Layers",
                    "code": "flowchart LR\n  C[Content] --> P[Padding] --> B[Border] --> M[Margin]",
                },
                "source_type": "teacher_explanation",
                "confidence": 0.93,
                "layout_hint": "auto",
            },
        ]

        idx_counter = {"i": 0}

        async def _fake_generate(*args, **kwargs):
            payload = scripted_outputs[idx_counter["i"]]
            idx_counter["i"] += 1
            return LLMCallResult(True, "ollama", "llama3.2", json.dumps(payload))

        transcripts = [
            "HTML stands for HyperText Markup Language used to structure web pages.",
            "So again HTML is HyperText Markup Language used for web pages.",
            "HTML elements also take attributes such as id, class, and href inside opening tags.",
            "Next the <!DOCTYPE html> declaration instructs the browser to use HTML5 standards mode.",
            "Remember the doctype declaration must appear as the very first line.",
            "Okay let us continue.",
            "Now CSS Box Model wraps content inside padding, border, and margin layers.",
        ]

        with patch("app.lecture.intelligence.llm_manager.generate_raw", side_effect=_fake_generate):
            for step_idx, txt in enumerate(transcripts):
                asyncio.run(
                    process_transcript_window(
                        db,
                        session,
                        txt,
                        timestamp_sec=float((step_idx + 1) * 10),
                        transcript_segment_id=f"seg-{step_idx}",
                    )
                )

        canonical = rebuild_canonical_document(db, session)
        titles = [s["title"] for s in canonical["sections"]]

        # Must contain ONLY 3 unique concepts (HTML, <!DOCTYPE>, CSS Box Model) — zero duplicates or "Lecture Continuity"!
        assert len(titles) == 3, f"Expected 3 deduplicated sections, got {titles}"
        assert titles == ["Introduction to HTML", "<!DOCTYPE> Declaration", "CSS Box Model"]
        # HTML continuation merged the new attributes explanation & anchor example into section 0
        assert "attributes" in canonical["sections"][0]["explanation"].lower()
        assert len(canonical["sections"][0]["examples"]) == 1

        # Persistent concept state rows created & updated cleanly
        states = db.query(LectureConceptState).filter(LectureConceptState.session_id == session.id).all()
        assert len(states) == 3

        # PDF outputs must match unique boards and embed blackboard board PNGs without duplicates
        img_buf = io.BytesIO()
        PILImage.new("RGB", (640, 360), color=(27, 40, 35)).save(img_buf, format="PNG")
        board_png_path = tmp_path / "board_0.png"
        board_png_path.write_bytes(img_buf.getvalue())

        viz_pdf, viz_pages = generate_visualizations_pdf(
            canonical=canonical,
            output_path=tmp_path / "viz.pdf",
            board_images=[
                {"title": "Introduction to HTML", "image_path": board_png_path},
                {"title": "<!DOCTYPE> Declaration", "image_path": board_png_path},
                {"title": "CSS Box Model", "image_path": board_png_path},
            ],
        )
        assert viz_pages == 3
        with pymupdf.open(str(viz_pdf)) as pdoc:
            assert len(pdoc) == 3
            assert sum(len(page.get_images()) for page in pdoc) == 3

        notes_pdf, notes_pages = generate_lecture_notes_pdf(canonical=canonical, output_path=tmp_path / "notes.pdf")
        assert notes_pages >= 1
        with pymupdf.open(str(notes_pdf)) as ndoc:
            full_text = "\n".join(page.get_text() for page in ndoc)
            assert full_text.count("Introduction to HTML") == 1
            assert "Lecture Continuity" not in full_text
    finally:
        db.close()
        get_settings.cache_clear()
