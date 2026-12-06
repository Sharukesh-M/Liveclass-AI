from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pymupdf
from fastapi.testclient import TestClient
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from app.config import get_settings
from app.database.session import reset_engine
from app.llm.provider_manager import LLMCallResult
from app.main import app


def _make_pdf_bytes(tmp_path: Path) -> bytes:
    p = tmp_path / "sample_syllabus.pdf"
    c = canvas.Canvas(str(p), pagesize=A4)
    c.drawString(72, 760, "UNIT 1: PROCESS SYNCHRONIZATION")
    c.drawString(72, 735, "Critical Section Problem; Semaphores; Deadlocks")
    c.drawString(72, 710, "A semaphore is an integer synchronization variable accessed via wait and signal.")
    c.showPage()
    c.save()
    return p.read_bytes()


def test_full_end_to_end_lecture_workflow(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_liveclass.db'}")
    get_settings.cache_clear()
    reset_engine()

    with TestClient(app) as client:
        # 1. Health & Dashboard
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        # 2. Create Subject
        sub_resp = client.post(
            "/api/subjects",
            json={
                "name": "Operating Systems",
                "code": "CS301",
                "department": "CSE",
                "teacher_name": "Dr. Rao",
                "institution_name": "National Institute",
            },
        )
        assert sub_resp.status_code == 200
        subject_id = sub_resp.json()["id"]

        # 3. Upload Textbook PDF
        pdf_bytes = _make_pdf_bytes(tmp_path)
        upload_resp = client.post(
            f"/api/subjects/{subject_id}/documents",
            files={"file": ("os_notes.pdf", pdf_bytes, "application/pdf")},
            data={"doc_type": "syllabus", "chapter": "Chapter 1"},
        )
        assert upload_resp.status_code == 200
        assert upload_resp.json()["indexing_status"] == "indexed"
        assert upload_resp.json()["page_count"] == 1

        # 4. Create Lecture Session
        lec_resp = client.post(
            "/api/lectures",
            json={
                "subject_id": subject_id,
                "teacher_name": "Dr. Rao",
                "title": "Semaphores & Synchronization",
                "ai_provider": "ollama",
                "status": "live",
            },
        )
        assert lec_resp.status_code == 200
        session_id = lec_resp.json()["session"]["id"]

        # 5. Mock LLM generation & ingest verified teacher transcript
        mocked_json = json.dumps(
            {
                "topic": "Process Synchronization",
                "subtopic": "Semaphores",
                "title": "Semaphore Wait and Signal Mechanism",
                "content_type": "process",
                "priority": 8,
                "explanation": "A semaphore coordinates access to shared resources using atomic wait() and signal() operations.",
                "definitions": [{"term": "Semaphore", "definition": "Integer variable for synchronization."}],
                "bullet_points": ["Wait decrements semaphore", "Signal increments semaphore"],
                "formula": {
                    "latex": "S \\leftarrow S - 1",
                    "explanation": "Atomic decrement on wait(S).",
                    "variables": [{"symbol": "S", "meaning": "Semaphore integer counter"}],
                    "derivation_steps": [],
                },
                "visualization": {
                    "engine": "mermaid",
                    "diagram_type": "flowchart",
                    "title": "Semaphore Flow",
                    "code": "flowchart LR\n  A[Process Requests] --> B[wait S]\n  B --> C[Critical Section]",
                },
                "source_type": "hybrid",
                "confidence": 0.91,
            }
        )

        with patch(
            "app.llm.provider_manager.llm_manager.generate_raw",
            new=AsyncMock(
                return_value=LLMCallResult(
                    ok=True,
                    provider_used="ollama",
                    model_used="llama3.2",
                    raw_text=mocked_json,
                )
            ),
        ):
            t_resp = client.post(
                f"/api/lectures/{session_id}/transcript",
                json={
                    "text": "First let us understand how a semaphore is an integer synchronization variable accessed via wait and signal operations in the critical section problem.",
                    "start_sec": 0.0,
                    "end_sec": 10.0,
                    "speaker_label": "teacher",
                    "speaker_confidence": 0.95,
                    "trigger_ai": True,
                },
            )
            assert t_resp.status_code == 200
            assert t_resp.json()["generated"]["ok"] is True

        # 6. Verify Canonical Document & Mobile Export
        canon_resp = client.get(f"/api/lectures/{session_id}/canonical")
        assert canon_resp.status_code == 200
        canon = canon_resp.json()
        assert len(canon["sections"]) == 1
        assert canon["sections"][0]["title"] == "Semaphore Wait and Signal Mechanism"

        # 7. Complete Lecture & Generate Academic PDF
        done_resp = client.patch(
            f"/api/lectures/{session_id}/state",
            json={"status": "completed", "actual_duration_sec": 1800},
        )
        assert done_resp.status_code == 200
        assert done_resp.json()["session"]["status"] == "completed"

        pdf_resp = client.post(f"/api/documents/lectures/{session_id}/generate-pdf", json={})
        assert pdf_resp.status_code == 200
        pdf_meta = pdf_resp.json()
        assert pdf_meta["page_count"] >= 1
        with pymupdf.open(pdf_meta["file_path"]) as generated:
            full_pdf_text = "\n".join(page.get_text() for page in generated)
        assert "Semaphores & Synchronization" in full_pdf_text
        assert "Semaphore Wait and Signal Mechanism" in full_pdf_text

        # 8. Verify Institutional Report + Teacher Approval Gate for ERP
        reports_resp = client.get("/api/documents/reports")
        assert reports_resp.status_code == 200
        rep = reports_resp.json()["reports"][0]

        # Must reject ERP submission before approval
        erp_blocked = client.post(f"/api/documents/reports/{rep['id']}/submit-erp")
        assert erp_blocked.status_code == 400

        # Approve report & export CSV + PDF
        app_resp = client.patch(
            f"/api/documents/reports/{rep['id']}/approval",
            json={"approval_status": "approved", "remarks": "Verified in class"},
        )
        assert app_resp.status_code == 200
        assert client.get(f"/api/documents/reports/{rep['id']}/export/csv").status_code == 200
        assert client.get(f"/api/documents/reports/{rep['id']}/export/pdf").status_code == 200

    get_settings.cache_clear()
