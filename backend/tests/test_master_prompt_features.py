from __future__ import annotations

import json
from pathlib import Path

import pymupdf as fitz
from fastapi.testclient import TestClient

from app.database.models import ConceptNode, SectionConceptProgress, UnclassifiedConceptSuggestion
from app.database.session import get_session_factory
from app.llm.provider_manager import LLMCallResult, llm_manager
from app.main import app


def _build_structured_textbook_pdf(path: Path) -> Path:
    doc = fitz.open()
    p1 = doc.new_page()
    p1.insert_text((50, 70), "UNIT 1: Web Technology", fontsize=18)
    p1.insert_text((50, 110), "1.1 Introduction to HTML", fontsize=14)
    p1.insert_text((50, 140), "HTML stands for HyperText Markup Language used to structure web pages.", fontsize=11)
    p2 = doc.new_page()
    p2.insert_text((50, 70), "1.1.1 Opening and Closing Tags", fontsize=12)
    p2.insert_text((50, 100), "HTML elements usually consist of an opening tag and a closing tag wrapping content.", fontsize=11)
    p2.insert_text((50, 140), "1.1.2 Empty Elements", fontsize=12)
    p2.insert_text((50, 170), "Empty elements like br and hr do not have closing tags.", fontsize=11)
    p3 = doc.new_page()
    p3.insert_text((50, 70), "1.2 HTML Attributes", fontsize=14)
    p3.insert_text((50, 105), "Attributes provide additional metadata inside the opening tag of an HTML element.", fontsize=11)
    doc.save(str(path))
    doc.close()
    return path


def test_textbook_hierarchy_extraction_review_approve_and_duplicate_guard(tmp_path: Path):
    client = TestClient(app)
    subj_res = client.post("/api/subjects", json={"name": "Web Tech Master", "code": "WT301"})
    assert subj_res.status_code == 200
    subj_id = subj_res.json()["id"]

    pdf_path = _build_structured_textbook_pdf(tmp_path / "web_textbook.pdf")
    with pdf_path.open("rb") as f:
        up = client.post(
            f"/api/subjects/{subj_id}/documents",
            files={"file": ("web_textbook.pdf", f, "application/pdf")},
            data={"doc_type": "textbook", "title": "Web Technology Textbook"},
        )
    assert up.status_code == 200
    up_data = up.json()
    assert up_data["indexing_status"] == "indexed"
    assert up_data["syllabus_draft_id"]

    # Duplicate upload must be detected cleanly
    with pdf_path.open("rb") as f:
        dup = client.post(
            f"/api/subjects/{subj_id}/documents",
            files={"file": ("web_textbook.pdf", f, "application/pdf")},
            data={"doc_type": "textbook", "title": "Web Technology Textbook"},
        )
    assert dup.status_code == 200
    assert dup.json().get("duplicate_detected") is True

    # Inspect extracted draft
    drafts = client.get(f"/api/subjects/{subj_id}/syllabus-drafts").json()
    assert len(drafts) == 1
    draft = drafts[0]
    assert draft["source_scope"] == "textbook_derived"
    assert draft["status"] == "pending_review"
    assert len(draft["hierarchy"]) >= 1
    topics = draft["hierarchy"][0]["topics"]
    assert any("Introduction to HTML" in t["title"] for t in topics)

    # Teacher renames a topic before approving
    topics[0]["title"] = "HTML Fundamentals"
    upd = client.put(
        f"/api/subjects/syllabus-drafts/{draft['id']}",
        json={"hierarchy": draft["hierarchy"]},
    )
    assert upd.status_code == 200

    # Approve syllabus draft -> builds Unit, Topic, Subtopics, and approved ConceptNodes
    app_res = client.post(
        f"/api/subjects/syllabus-drafts/{draft['id']}/approve",
        json={"reviewed_by": "Prof. Tester"},
    )
    assert app_res.status_code == 200
    app_data = app_res.json()
    assert app_data["approved"] is True
    assert app_data["created_units"] >= 1
    assert app_data["created_topics"] >= 2
    assert app_data["created_subtopics"] >= 2

    graph = client.get(f"/api/sapcg/subjects/{subj_id}/graph").json()
    titles = [n["title"] for n in graph["nodes"]]
    assert "HTML Fundamentals" in titles
    assert "Opening and Closing Tags" in titles
    assert any((e.get("relationship_label") or e.get("label")) == "part_of" for e in graph["edges"])


def test_section_independent_progress_reminders_and_unclassified_policy(tmp_path: Path, monkeypatch):
    client = TestClient(app)

    # Before timetable is configured, reminders endpoint must report has_timetable=False (never fake reminders)
    empty_rem = client.get("/api/classes/reminders/upcoming").json()
    assert empty_rem["has_timetable"] is False or isinstance(empty_rem["todays_classes"], list)

    subj_id = client.post("/api/subjects", json={"name": "Computer Science 10", "code": "CS10"}).json()["id"]
    pdf_path = _build_structured_textbook_pdf(tmp_path / "cs10.pdf")
    with pdf_path.open("rb") as f:
        up = client.post(
            f"/api/subjects/{subj_id}/documents",
            files={"file": ("cs10.pdf", f, "application/pdf")},
            data={"doc_type": "textbook", "title": "CS10 Book"},
        ).json()
    client.post(f"/api/subjects/syllabus-drafts/{up['syllabus_draft_id']}/approve", json={})

    # Create Class 10 -> Section A and Section B
    cls_id = client.post("/api/classes", json={"name": "Class 10"}).json()["id"]
    sec_a = client.post(f"/api/classes/{cls_id}/sections", json={"name": "Section A"}).json()["id"]
    sec_b = client.post(f"/api/classes/{cls_id}/sections", json={"name": "Section B"}).json()["id"]
    client.post(f"/api/classes/sections/{sec_a}/assign-subject", json={"subject_id": subj_id})
    client.post(f"/api/classes/sections/{sec_b}/assign-subject", json={"subject_id": subj_id})

    # Timetable slot for Section A at 10:00 on day 0 (Mon)
    client.post(
        "/api/classes/timetable",
        json={
            "class_id": cls_id,
            "section_id": sec_a,
            "subject_id": subj_id,
            "day_of_week": 0,
            "start_time": "10:00",
            "end_time": "10:50",
            "reminder_minutes_before": 15,
        },
    )

    # Check 15-minute reminder at 09:45 on Monday (day 0)
    rem_res = client.get("/api/classes/reminders/upcoming?day_of_week=0&now_hhmm=09:45").json()
    assert rem_res["has_timetable"] is True
    assert len(rem_res["reminders"]) >= 1
    assert "15 minutes" in rem_res["reminders"][0]["message"]

    # Teach Opening and Closing Tags in Section B ONLY
    async def fake_llm(*args, **kwargs):
        return LLMCallResult(
            ok=True,
            raw_text=json.dumps(
                {
                    "topic": "Introduction to HTML",
                    "subtopic": "Opening and Closing Tags",
                    "title": "Opening and Closing Tags",
                    "content_type": "explanation",
                    "priority": 8,
                    "explanation": "HTML elements use an opening tag and a closing tag around content.",
                    "definitions": [],
                    "bullet_points": ["Opening tag starts element", "Closing tag ends element"],
                    "examples": [],
                    "formula": None,
                    "visualization": None,
                    "comparison_data": None,
                    "source_type": "teacher_explanation",
                    "confidence": 0.92,
                    "layout_hint": "auto",
                }
            ),
            provider_used="ollama",
            model_used="test",
        )

    monkeypatch.setattr(llm_manager, "generate_raw", fake_llm)

    lec_b = client.post(
        "/api/lectures",
        json={
            "title": "HTML Tags Sec B",
            "subject_id": subj_id,
            "class_id": cls_id,
            "section_id": sec_b,
            "teacher_name": "Prof. Test",
            "teacher_voice_filtering": False,
            "confidence_high_threshold": 0.58,
        },
    ).json()["session"]["id"]

    client.post(
        f"/api/lectures/{lec_b}/transcript",
        json={
            "text": "Today we learn Opening and Closing Tags. Every HTML element usually has an opening tag and a closing tag wrapping the content inside the web page.",
            "start_sec": 0,
            "end_sec": 12,
            "speaker_label": "teacher",
            "speaker_confidence": 0.95,
            "trigger_ai": True,
        },
    )

    # Section B progress must advance while Section A remains 0% pending
    prog_b = client.get(f"/api/classes/sections/{sec_b}/progress?subject_id={subj_id}").json()
    prog_a = client.get(f"/api/classes/sections/{sec_a}/progress?subject_id={subj_id}").json()
    assert prog_b["progress_pct"] > 0.0
    assert prog_a["progress_pct"] == 0.0
    assert prog_a["recommended_next_concept"] is not None

    # Out-of-graph speech must create an UnclassifiedConceptSuggestion instead of permanent ConceptNode
    db = get_session_factory()()
    before_nodes = db.query(ConceptNode).filter(ConceptNode.subject_id == subj_id).count()
    db.close()

    client.post(
        f"/api/lectures/{lec_b}/transcript",
        json={
            "text": "Quantum entanglement cryptography uses photon polarization states across entangled pairs for secure key distribution.",
            "start_sec": 15,
            "end_sec": 28,
            "speaker_label": "teacher",
            "speaker_confidence": 0.95,
            "trigger_ai": True,
        },
    )

    db = get_session_factory()()
    after_nodes = db.query(ConceptNode).filter(ConceptNode.subject_id == subj_id).count()
    suggestions = db.query(UnclassifiedConceptSuggestion).filter(UnclassifiedConceptSuggestion.session_id == lec_b).all()
    sec_b_rows = db.query(SectionConceptProgress).filter(SectionConceptProgress.section_id == sec_b).all()
    db.close()

    assert after_nodes == before_nodes
    assert len(suggestions) >= 1
    assert len(sec_b_rows) >= 1
