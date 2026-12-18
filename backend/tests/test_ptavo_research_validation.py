from __future__ import annotations

import io
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch

import numpy as np
import pymupdf
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.audio.pipeline import encode_wav_bytes, suppress_noise
from app.config import get_settings
from app.database.session import reset_engine
from app.llm.provider_manager import LLMCallResult
from app.main import app
from app.ptavo.intent import (
    compute_scope_guardrail,
    detect_teaching_intent,
    sanitize_premature_content,
)
from app.ptavo.screen_controller import (
    apply_automatic_adaptation,
    execute_voice_screen_command,
    get_screen_state,
    update_manual_screen_control,
)
from app.ptavo.state_engine import (
    compute_graph_layout,
    compute_next_teaching_state,
    map_teaching_to_coverage,
)
from app.speaker.verifier import extract_voice_embedding, verify_teacher_speaker


def _make_multimodal_pdf_bytes() -> bytes:
    """Builds a real 2-page PDF: Page 1 has text, figure diagram, caption & table; Page 2 is an image-only scan."""
    doc = pymupdf.open()
    page1 = doc.new_page()
    page1.insert_text(
        (50, 60),
        "Unit 1: Natural Language Processing\n"
        "Natural Language Processing enables computers to analyze human text.\n"
        "Fig. 1.1: Tokenization and Parsing Pipeline Architecture\n",
        fontsize=11,
    )
    # Draw crisp bordered table on page 1 for find_tables / text extraction
    page1.insert_text((50, 140), "Stage          Input            Output", fontsize=10)
    page1.insert_text((50, 158), "Tokenization   Raw Sentence     Tokens", fontsize=10)
    page1.insert_text((50, 176), "Stemming       Tokens           Root Stems", fontsize=10)

    # Create a real raster diagram image on Page 1
    img = Image.new("RGB", (220, 120), color=(255, 240, 245))
    draw = ImageDraw.Draw(img)
    draw.rectangle([15, 30, 85, 85], outline=(183, 110, 121), width=3)
    draw.rectangle([135, 30, 205, 85], outline=(183, 110, 121), width=3)
    draw.line([85, 58, 135, 58], fill=(183, 110, 121), width=3)
    img_buf = io.BytesIO()
    img.save(img_buf, format="PNG")
    page1.insert_image(pymupdf.Rect(50, 210, 270, 330), stream=img_buf.getvalue())

    # Page 2: scanned page with zero text layer
    page2 = doc.new_page()
    scan_img = Image.new("RGB", (320, 180), color=(248, 248, 248))
    s_draw = ImageDraw.Draw(scan_img)
    s_draw.text((20, 40), "Scanned Notebook Architecture Diagram", fill=(40, 40, 40))
    scan_buf = io.BytesIO()
    scan_img.save(scan_buf, format="PNG")
    page2.insert_image(pymupdf.Rect(40, 40, 360, 220), stream=scan_buf.getvalue())

    out = doc.tobytes()
    doc.close()
    return out


def test_ptavo_intent_disambiguation_and_anti_premature_scoping():
    # Normal teaching utterance containing the phrase "focus on classification" must NOT trigger a screen command
    teaching = detect_teaching_intent(
        "When we focus on classification in machine learning, classification assigns discrete labels to input samples.",
        rolling_history=["Supervised learning includes both regression and classification tasks."],
    )
    assert teaching.is_screen_command is False
    assert teaching.intent == "classification"
    assert teaching.mapped_content_type == "classification"
    assert teaching.rolling_context_used is True

    # Imperative voice screen commands MUST trigger screen actions cleanly
    cmd_focus = detect_teaching_intent("Focus on Tokenization")
    assert cmd_focus.is_screen_command is True
    assert cmd_focus.intent == "screen_control_command"
    assert cmd_focus.screen_action == "focus_concept"
    assert cmd_focus.command_target.lower() == "tokenization"

    cmd_zoom = detect_teaching_intent("Zoom in")
    assert cmd_zoom.is_screen_command is True and cmd_zoom.screen_action == "zoom_in"

    cmd_fig = detect_teaching_intent("Show textbook diagram")
    assert cmd_fig.is_screen_command is True and cmd_fig.screen_action == "show_textbook_diagram"

    # Anti-premature scope guardrail: teacher only introduced NLP definition
    concepts = [
        {"id": "c1", "title": "Natural Language Processing Definition", "teaching_state": "IN_PROGRESS"},
        {"id": "c2", "title": "Tokenization", "teaching_state": "PENDING"},
        {"id": "c3", "title": "Stemming and Lemmatization", "teaching_state": "PENDING"},
        {"id": "c4", "title": "NLP Challenges", "teaching_state": "PENDING"},
    ]
    tx = "Natural language processing is a branch of artificial intelligence that enables computers to understand human language."
    guardrail = compute_scope_guardrail(tx, [], concepts)
    assert "Natural Language Processing Definition" in guardrail["allowed_concepts"]
    assert "Tokenization" in guardrail["forbidden_upcoming_concepts"]
    assert "Stemming and Lemmatization" in guardrail["forbidden_upcoming_concepts"]

    # Sanitizer strips leaked upcoming syllabus subtopics if LLM over-generates ahead of teacher
    leaked_payload = {
        "topic": "Natural Language Processing",
        "title": "Introduction to NLP",
        "explanation": "NLP enables machines to understand human language.",
        "bullet_points": [
            "Focuses on syntactic and semantic analysis of human text.",
            "Tokenization breaks raw text into discrete word tokens.",
            "Stemming and Lemmatization normalize words to base roots.",
        ],
        "definitions": [
            {"term": "Natural Language Processing", "definition": "AI field for human language understanding."},
            {"term": "Tokenization", "definition": "Splitting text into words."},
        ],
        "examples": [],
    }
    sanitized = sanitize_premature_content(
        leaked_payload,
        forbidden_upcoming_concepts=guardrail["forbidden_upcoming_concepts"],
        transcript_window=tx,
    )
    assert len(sanitized["bullet_points"]) == 1
    assert len(sanitized["definitions"]) == 1


def test_ptavo_progressive_states_networkx_layout_and_screen_controller():
    # Single isolated keyword mention must NOT jump straight to COMPLETED
    s1 = compute_next_teaching_state("PENDING", similarity_score=0.76, evidence_count_after=1, word_count=8, intent="topic_introduction")
    assert s1 == "INTRODUCED"
    assert map_teaching_to_coverage(s1) == "partial"

    s2 = compute_next_teaching_state(s1, similarity_score=0.81, evidence_count_after=2, word_count=26, intent="definition")
    assert s2 == "PARTIALLY_COVERED"

    s3 = compute_next_teaching_state(s2, similarity_score=0.84, evidence_count_after=3, word_count=32, intent="explanation")
    assert s3 == "COMPLETED"
    assert map_teaching_to_coverage(s3) == "covered"

    # NetworkX layout determinism
    nodes = [
        {"id": "n1", "title": "NLP Overview", "order_index": 0},
        {"id": "n2", "title": "Tokenization", "parent_concept_id": "n1", "order_index": 1},
        {"id": "n3", "title": "Lemmatization", "parent_concept_id": "n1", "order_index": 2},
    ]
    edges = [{"source_concept_id": "n1", "target_concept_id": "n2", "relationship_label": "includes", "approval_status": "approved"}]
    layout_a = compute_graph_layout(nodes, edges)
    layout_b = compute_graph_layout(nodes, edges)
    assert layout_a["positions"]["n1"] == layout_b["positions"]["n1"]
    assert layout_a["positions"]["n2"]["depth"] >= 1

    # Adaptive Screen Controller latency & Undo/Lock checks
    sid = "ptavo-screen-test-session"
    t0 = time.perf_counter()
    st1 = apply_automatic_adaptation(sid, "topic_introduction", active_concept_id="n1", active_concept_title="NLP Overview")
    assert st1["view_mode"] == "overview" and st1["show_complete_graph"] is True

    st2 = execute_voice_screen_command(sid, "focus_concept", target="Tokenization", concepts=nodes, total_boards=3)
    assert st2["focused_concept_id"] == "n2"
    assert st2["zoom_level"] == 1.2

    st_back = execute_voice_screen_command(sid, "go_back")
    assert st_back["view_mode"] == "overview"
    assert st_back["last_action"] == "go_back"

    update_manual_screen_control(sid, {"layout_locked": True})
    st_locked = execute_voice_screen_command(sid, "zoom_in")
    assert st_locked["last_action"] == "blocked_zoom_in"
    latency_ms = (time.perf_counter() - t0) * 1000.0
    assert latency_ms < 200.0


def test_ptavo_multimodal_pdf_teacher_preferences_and_four_exports(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_ptavo_e2e.db'}")
    get_settings.cache_clear()
    reset_engine()

    with TestClient(app) as client:
        # 1. Persistent Teacher Preferences
        pref_res = client.put(
            "/api/settings",
            json={
                "teacher_preferences": {
                    "visualization_mode": "manual",
                    "text_size": "projector_xl",
                    "voice_command_sensitivity": 0.85,
                }
            },
        )
        assert pref_res.status_code == 200
        assert pref_res.json()["teacher_preferences"]["text_size"] == "projector_xl"
        assert pref_res.json()["teacher_preferences"]["voice_command_sensitivity"] == 0.85

        # 2. Subject + Multimodal PDF (Figures + Table + Scanned Page)
        sub = client.post(
            "/api/subjects",
            json={"name": "Natural Language Processing", "code": "CS410", "teacher_name": "Prof. Ananya"},
        ).json()
        subject_id = sub["id"]

        pdf_bytes = _make_multimodal_pdf_bytes()
        doc_res = client.post(
            f"/api/subjects/{subject_id}/documents",
            files={"file": ("nlp_multimodal.pdf", pdf_bytes, "application/pdf")},
            data={"doc_type": "textbook", "title": "NLP Textbook", "chapter": "Chapter 1"},
        )
        assert doc_res.status_code == 200
        assert doc_res.json()["page_count"] == 2

        figs_res = client.get(f"/api/documents/subjects/{subject_id}/figures")
        assert figs_res.status_code == 200
        figs = figs_res.json()
        assert len(figs) >= 2
        assert any(f["page_number"] == 1 and f["kind"] == "figure" for f in figs)
        assert any(f["page_number"] == 2 and f["kind"] == "scanned_page" for f in figs)

        img_res = client.get(figs[0]["image_url"])
        assert img_res.status_code == 200
        assert len(img_res.content) > 100

        # 3. Lecture session + screen control endpoint + voice command
        lec = client.post(
            "/api/lectures",
            json={"subject_id": subject_id, "teacher_name": "Prof. Ananya", "title": "NLP Foundations", "status": "live"},
        ).json()
        session_id = lec["session"]["id"]

        cmd_res = client.post(
            f"/api/lectures/{session_id}/screen-control",
            json={"voice_command": "Show textbook diagram"},
        )
        assert cmd_res.status_code == 200
        assert cmd_res.json()["show_textbook_figure"] is True
        assert get_screen_state(session_id)["view_mode"] == "textbook_figure"

        # Generate content + verify all export endpoints
        with patch(
            "app.llm.provider_manager.llm_manager.generate_raw",
            new=AsyncMock(
                return_value=LLMCallResult(
                    ok=True,
                    provider_used="ollama",
                    model_used="llama3.2",
                    raw_text=(
                        '{"topic":"NLP","subtopic":"Foundations","title":"NLP Definition",'
                        '"content_type":"definition","priority":8,"explanation":"NLP analyses human language.",'
                        '"definitions":[{"term":"NLP","definition":"Branch of AI for text."}],'
                        '"bullet_points":["Analyzes syntax and semantics"],'
                        '"examples":[],"source_type":"textbook_verified","confidence":0.9}'
                    ),
                )
            ),
        ):
            tx_res = client.post(
                f"/api/lectures/{session_id}/transcript",
                json={
                    "text": "Natural language processing is defined as a branch of artificial intelligence that enables computers to understand human language.",
                    "start_sec": 0.0,
                    "end_sec": 12.0,
                    "speaker_label": "teacher",
                    "speaker_confidence": 0.94,
                    "trigger_ai": True,
                },
            )
            assert tx_res.status_code == 200

        notes_pdf = client.post(f"/api/documents/lectures/{session_id}/generate-pdf", json={})
        complete_pdf = client.post(f"/api/documents/lectures/{session_id}/export-complete-pdf", json={})
        viz_pdf = client.post(f"/api/documents/lectures/{session_id}/export-visualizations-pdf", json={"boards": []})
        cov_rep = client.post(f"/api/documents/lectures/{session_id}/report")
        assert notes_pdf.status_code == 200
        assert complete_pdf.status_code == 200
        assert viz_pdf.status_code == 200
        assert cov_rep.status_code == 200
