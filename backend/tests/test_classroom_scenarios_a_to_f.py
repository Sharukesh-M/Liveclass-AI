from __future__ import annotations

import json
import numpy as np
from fastapi.testclient import TestClient

from app.database.models import ConceptNode, GeneratedContent, Subject, Topic, Unit
from app.database.session import get_session_factory
from app.llm.provider_manager import LLMCallResult, llm_manager
from app.main import app
from app.speaker.verifier import (
    _calibrated_confidence,
    _calibrated_ecapa_confidence,
    extract_voice_embedding,
    is_digital_loopback_or_tts_stream,
    verify_teacher_speaker,
)
from app.stt.whisper_engine import apply_contextual_vocabulary_correction


def _make_voice(f0: float, duration_sec: float = 3.0, sr: int = 16000, noise_amp: float = 0.004) -> np.ndarray:
    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False)
    sig = 0.35 * np.sin(2 * np.pi * f0 * t) + 0.18 * np.sin(2 * np.pi * (2 * f0) * t) + 0.08 * np.sin(2 * np.pi * (3 * f0) * t)
    rng = np.random.default_rng(int(f0))
    return (sig + noise_amp * rng.normal(size=len(t))).astype(np.float32)


def test_stt_contextual_vocabulary_correction_preserves_raw_and_fixes_terms():
    raw = "What is in BCSS? Gascaring Style Sheet applies to Human elements using style at it."
    corrected, was_corrected, notes = apply_contextual_vocabulary_correction(
        raw,
        domain_terms=["Cascading Style Sheets", "HTML elements", "style attribute", "CSS"],
        subject_hint="Web Technology CSS",
    )
    assert was_corrected is True
    assert "CSS" in corrected
    assert "Cascading Style Sheets" in corrected
    assert "HTML elements" in corrected
    assert "style attribute" in corrected
    assert len(notes) >= 3
    # Raw text must remain distinct for auditability
    assert "BCSS" in raw


def test_scenario_d_and_e_reject_background_voice_and_digital_loopback():
    # Enrolled teacher at 128 Hz
    teacher_wav = _make_voice(128.0, duration_sec=3.0, noise_amp=0.005)
    emb = extract_voice_embedding(teacher_wav, 16000)

    # Scenario D: Background / other speaker at 245 Hz must be rejected
    other_wav = _make_voice(245.0, duration_sec=3.0, noise_amp=0.005)
    res_other = verify_teacher_speaker(other_wav, emb, confidence_threshold=0.62, filtering_enabled=True, sample_rate=16000)
    assert res_other.speaker_label != "teacher"
    assert res_other.confidence < 0.62

    # Scenario E1: Direct digital loopback / TTS stream (near-zero noise floor, high SNR)
    loopback_wav = _make_voice(130.0, duration_sec=2.0, noise_amp=0.0)
    is_lb, reason = is_digital_loopback_or_tts_stream(loopback_wav, noise_floor=1e-6, snr_db=60.0, sample_rate=16000)
    assert is_lb is True
    assert "loopback" in reason.lower()

    # Scenario E2: Tightened ECAPA & fallback calibration keeps borderline TTS/other speaker below 0.62
    assert _calibrated_ecapa_confidence(0.35) < 0.62
    assert _calibrated_confidence(0.75) < 0.62


def test_scenarios_a_b_c_f_strict_teacher_only_notes_dedup_and_stop_restart(monkeypatch):
    client = TestClient(app)

    # Seed subject + syllabus concepts (including untaught CSS Specificity & HTML DOCTYPE)
    db = get_session_factory()()
    subj = Subject(name="Web Technology Test", code="WT201")
    db.add(subj)
    db.flush()
    unit = Unit(subject_id=subj.id, title="Unit 1: CSS Basics")
    db.add(unit)
    db.flush()
    t1 = Topic(unit_id=unit.id, title="CSS Introduction")
    t2 = Topic(unit_id=unit.id, title="CSS Specificity")
    db.add_all([t1, t2])
    db.flush()
    db.add_all([
        ConceptNode(
            subject_id=subj.id,
            topic_id=t1.id,
            title="CSS Definition",
            keywords=["css", "cascading", "style", "sheets", "html"],
            coverage_state="pending",
            teaching_state="PENDING",
        ),
        ConceptNode(
            subject_id=subj.id,
            topic_id=t2.id,
            title="CSS Specificity",
            keywords=["specificity", "inline", "id", "class", "weight"],
            coverage_state="pending",
            teaching_state="PENDING",
        ),
    ])
    db.commit()
    subj_id = subj.id
    unit_id = unit.id
    db.close()

    # Create Lecture Session 1
    create_res = client.post(
        "/api/lectures",
        json={
            "title": "CSS Fundamentals Live",
            "subject_id": subj_id,
            "unit_id": unit_id,
            "teacher_name": "Prof. Test",
            "ai_provider": "ollama",
            "teacher_voice_filtering": False,
        },
    )
    assert create_res.status_code == 200
    session_id = create_res.json()["session"]["id"]

    # Mock LLM that attempts to sneak in an untaught definition ("HTML DOCTYPE") and untaught "CSS Specificity"
    call_idx = {"n": 0}

    async def fake_generate_raw(*args, **kwargs):
        call_idx["n"] += 1
        if call_idx["n"] == 1:
            payload = {
                "topic": "CSS",
                "subtopic": "Introduction",
                "title": "CSS Definition",
                "content_type": "definition",
                "priority": 8,
                "explanation": "CSS stands for Cascading Style Sheets and is used to apply styles to HTML elements.",
                "definitions": [
                    {"term": "CSS", "definition": "Cascading Style Sheets used to style HTML elements."},
                    {"term": "HTML DOCTYPE", "definition": "Untaught declaration specifying HTML5 version."},
                ],
                "bullet_points": [
                    "Stands for Cascading Style Sheets",
                    "Applies styles to HTML elements",
                    "Applies styles to HTML elements",
                ],
                "examples": [],
                "formula": None,
                "visualization": None,
                "comparison_data": None,
                "source_type": "teacher_explanation",
                "confidence": 0.9,
                "layout_hint": "auto",
            }
        elif call_idx["n"] == 2:
            payload = {
                "topic": "CSS",
                "subtopic": "Applying CSS",
                "title": "Three Ways to Apply CSS",
                "content_type": "classification",
                "priority": 8,
                "explanation": "Styles can be applied via style attribute, style tag in head, or external CSS file.",
                "definitions": [],
                "bullet_points": [
                    "Inline via style attribute",
                    "Internal via style tag in head section",
                    "External via linked CSS file",
                ],
                "examples": [],
                "formula": None,
                "visualization": None,
                "comparison_data": {
                    "columns": ["Method", "Where Defined"],
                    "rows": [
                        ["Inline CSS", "style attribute on HTML element"],
                        ["Internal CSS", "style tag inside head section"],
                        ["External CSS", "Separate .css file"],
                    ],
                },
                "source_type": "teacher_explanation",
                "confidence": 0.91,
                "layout_hint": "auto",
            }
        else:
            # Test C: Repeat CSS definition with one extra detail
            payload = {
                "topic": "CSS",
                "subtopic": "Introduction",
                "title": "CSS Definition",
                "content_type": "definition",
                "priority": 8,
                "explanation": "CSS separates presentation styling from HTML document structure.",
                "definitions": [{"term": "CSS", "definition": "Cascading Style Sheets used to style HTML elements."}],
                "bullet_points": [
                    "Stands for Cascading Style Sheets",
                    "Separates presentation from HTML structure",
                ],
                "examples": [],
                "formula": None,
                "visualization": None,
                "comparison_data": None,
                "source_type": "teacher_explanation",
                "confidence": 0.9,
                "layout_hint": "auto",
            }
        return LLMCallResult(ok=True, raw_text=json.dumps(payload), provider_used="ollama", model_used="test")

    monkeypatch.setattr(llm_manager, "generate_raw", fake_generate_raw)

    # Test A: Basic CSS introduction
    r1 = client.post(
        f"/api/lectures/{session_id}/transcript",
        json={
            "text": "Good afternoon everyone. Today we are going to discuss CSS. CSS stands for Cascading Style Sheets. It is used to apply styles to HTML elements.",
            "start_sec": 0,
            "end_sec": 10,
            "speaker_label": "teacher",
            "speaker_confidence": 0.95,
            "trigger_ai": True,
        },
    )
    assert r1.status_code == 200
    sec1 = r1.json()["generated"]["content"]
    def_terms = [d["term"] for d in sec1["definitions"]]
    assert "CSS" in def_terms
    assert "HTML DOCTYPE" not in def_terms  # Untaught concept stripped by teacher-grounding guard
    assert len(sec1["bullet_points"]) == 2  # Duplicate bullet removed

    # Test B: Three methods of applying CSS
    r2 = client.post(
        f"/api/lectures/{session_id}/transcript",
        json={
            "text": "Styles can be applied to HTML elements in three ways: using the style attribute, using a style tag in the head section, or using an external CSS file.",
            "start_sec": 10,
            "end_sec": 22,
            "speaker_label": "teacher",
            "speaker_confidence": 0.94,
            "trigger_ai": True,
        },
    )
    assert r2.status_code == 200

    # Test C: Repeat CSS definition with extra info -> updates existing board instead of duplicating
    r3 = client.post(
        f"/api/lectures/{session_id}/transcript",
        json={
            "text": "To repeat the definition of CSS, Cascading Style Sheets separates presentation styling and visual layout from the HTML document structure.",
            "start_sec": 22,
            "end_sec": 30,
            "speaker_label": "teacher",
            "speaker_confidence": 0.96,
            "trigger_ai": True,
        },
    )
    assert r3.status_code == 200

    db2 = get_session_factory()()
    boards = db2.query(GeneratedContent).filter(GeneratedContent.session_id == session_id, GeneratedContent.is_deleted.is_(False)).all()
    css_def_boards = [b for b in boards if b.title == "CSS Definition"]
    assert len(css_def_boards) == 1
    assert "presentation" in css_def_boards[0].explanation.lower()
    # Untaught CSS Specificity concept must remain pending
    spec_node = db2.query(ConceptNode).filter(ConceptNode.subject_id == subj_id, ConceptNode.title == "CSS Specificity").first()
    assert spec_node is not None and spec_node.coverage_state == "pending"
    db2.close()

    # Test F: Stop lecture -> late audio/transcript rejected cleanly, new session starts clean
    stop_res = client.patch(f"/api/lectures/{session_id}/state", json={"status": "completed", "actual_duration_sec": 30})
    assert stop_res.status_code == 200
    assert stop_res.json()["session"]["status"] == "completed"

    late_tx = client.post(
        f"/api/lectures/{session_id}/transcript",
        json={"text": "Late audio after stop", "start_sec": 30, "end_sec": 35, "speaker_label": "teacher", "speaker_confidence": 0.95},
    )
    assert late_tx.status_code == 200
    assert late_tx.json().get("ignored") is True
    assert late_tx.json().get("reason") == "session_completed"

    # Start fresh Session 2 -> zero leaked content from Session 1
    create_res2 = client.post(
        "/api/lectures",
        json={"title": "Fresh Session 2", "subject_id": subj_id, "unit_id": unit_id, "teacher_name": "Prof. Test"},
    )
    assert create_res2.status_code == 200
    detail2 = client.get(f"/api/lectures/{create_res2.json()['session']['id']}").json()
    assert detail2["transcripts"] == []
    assert detail2["canonical_document"]["sections"] == []
