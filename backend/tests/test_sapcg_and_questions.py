from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.database.models import (
    ConceptCoverageHistory,
    ConceptNode,
    ConceptRelationship,
    ExamQuestion,
    LectureSession,
    Subject,
    Topic,
    Unit,
    UploadedDocument,
    DocumentChunk,
)
from app.database.session import Base, ensure_schema_columns, reset_engine
from app.llm.provider_manager import LLMCallResult
from app.main import app
from app.rag.pdf_ingest import extract_pdf_chunks
from app.sapcg.alignment import align_transcript_to_concept_graph, apply_teacher_alignment_decision
from app.sapcg.graph_builder import build_initial_concept_graph
from app.sapcg.questions import ingest_question_paper_pdf
from app.utils.metrics import compute_latency_summary, record_latency


def _make_textbook_pdf(path: Path) -> Path:
    c = canvas.Canvas(str(path), pagesize=A4)
    c.drawString(72, 760, "CHAPTER 1: TOKENIZATION AND NORMALIZATION")
    c.drawString(72, 735, "Tokenization splits input text into meaningful lexical tokens and word units.")
    c.drawString(72, 715, "Stemming strips suffixes heuristically while lemmatization uses morphological vocabulary.")
    c.showPage()
    c.save()
    return path


def _make_question_paper_pdf(path: Path) -> Path:
    c = canvas.Canvas(str(path), pagesize=A4)
    c.drawString(72, 770, "UNIVERSITY EXAMINATION 2024 - NATURAL LANGUAGE PROCESSING")
    c.drawString(72, 740, "1. Explain the steps involved in tokenization with an example. [10 marks]")
    c.drawString(72, 715, "2. Differentiate stemming and lemmatization with morphological analysis. [8 marks]")
    c.showPage()
    c.save()
    return path


def test_backward_compatible_column_migration(tmp_path: Path):
    db_path = tmp_path / "legacy.db"
    engine = create_engine(f"sqlite:///{db_path}")
    # Simulate an older schema missing new SA-PCG columns
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE lecture_sessions (id VARCHAR(36) PRIMARY KEY, title VARCHAR(260))"))
        conn.execute(text("CREATE TABLE generated_contents (id VARCHAR(36) PRIMARY KEY, title VARCHAR(300))"))

    ensure_schema_columns(engine)
    insp = inspect(engine)
    ls_cols = {c["name"] for c in insp.get_columns("lecture_sessions")}
    gc_cols = {c["name"] for c in insp.get_columns("generated_contents")}
    assert "require_teacher_approval" in ls_cols
    assert "visual_budget_max_cards" in ls_cols
    assert "confidence_high_threshold" in ls_cols
    assert "concept_id" in gc_cols
    assert "approval_status" in gc_cols
    engine.dispose()


def test_sapcg_graph_alignment_evidence_and_pyq(tmp_path: Path):
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine)
    db = SessionLocal()

    subj = Subject(name="Natural Language Processing", code="CS410")
    db.add(subj)
    db.flush()

    unit = Unit(subject_id=subj.id, unit_number=1, title="Text Preprocessing")
    db.add(unit)
    db.flush()

    t1 = Topic(unit_id=unit.id, title="Tokenization", order_index=0)
    t2 = Topic(unit_id=unit.id, title="Stemming and Lemmatization", order_index=1)
    db.add_all([t1, t2])
    db.flush()

    tb_path = _make_textbook_pdf(tmp_path / "nlp_textbook.pdf")
    pages, chunks, _ = extract_pdf_chunks(tb_path)
    tb_doc = UploadedDocument(
        subject_id=subj.id,
        unit_id=unit.id,
        doc_type="textbook",
        title="Jurafsky NLP Textbook",
        original_filename="nlp_textbook.pdf",
        file_path=str(tb_path),
        file_size_bytes=tb_path.stat().st_size,
        page_count=pages,
        chunk_count=len(chunks),
        indexing_status="indexed",
    )
    db.add(tb_doc)
    db.flush()
    for ch in chunks:
        db.add(
            DocumentChunk(
                document_id=tb_doc.id,
                subject_id=subj.id,
                unit_id=unit.id,
                heading=ch.heading,
                page_number=ch.page_number,
                chunk_index=ch.chunk_index,
                content=ch.content,
            )
        )
    db.commit()

    # 1. Build pre-class SA-PCG
    graph = build_initial_concept_graph(db, subj.id)
    assert graph["total_concepts"] >= 2
    tok_node = next(n for n in graph["nodes"] if "Tokenization" in n["title"])
    assert tok_node["coverage_state"] == "pending"
    assert tok_node["textbook_page"] == 1
    assert any(e["source_kind"] == "textbook" for e in graph["edges"])

    # 2. Ingest Previous-Year Question Paper & check strict separation
    qp_path = _make_question_paper_pdf(tmp_path / "nlp_2024_pyq.pdf")
    qp_doc = UploadedDocument(
        subject_id=subj.id,
        unit_id=unit.id,
        doc_type="question_paper",
        title="NLP EndSem 2024",
        original_filename="nlp_2024_pyq.pdf",
        file_path=str(qp_path),
        file_size_bytes=qp_path.stat().st_size,
        page_count=1,
        chunk_count=1,
        indexing_status="indexed",
    )
    db.add(qp_doc)
    db.flush()
    qp_res = ingest_question_paper_pdf(db, subj, qp_doc, qp_path, exam_year="2024")
    assert qp_res["question_count"] == 2
    pyqs = db.query(ExamQuestion).filter(ExamQuestion.question_origin == "previous_year").all()
    assert len(pyqs) == 2
    assert "Explain the steps involved in tokenization" in pyqs[0].question_text

    # 3. Rule #7: A brief keyword mention must NOT mark a concept as covered
    session = LectureSession(
        subject_id=subj.id,
        teacher_name="Prof. Sen",
        title="NLP Lecture 1",
        confidence_high_threshold=0.72,
        confidence_medium_threshold=0.45,
        status="live",
    )
    db.add(session)
    db.commit()

    brief_res = align_transcript_to_concept_graph(
        db=db,
        session=session,
        transcript_window="Tokenization later.",
        timestamp_sec=5.0,
        rag_hits=[],
    )
    tok_row = db.query(ConceptNode).filter(ConceptNode.id == tok_node["id"]).first()
    assert tok_row is not None
    assert tok_row.coverage_state != "covered"

    # 4. Substantive explanation advances state & creates lecture relationship when cued
    align_res = align_transcript_to_concept_graph(
        db=db,
        session=session,
        transcript_window=(
            "Tokenization splits raw input text into discrete lexical tokens and word units before normalization, "
            "and stemming and lemmatization depends on tokenization outputs to normalize morphological suffixes accurately."
        ),
        timestamp_sec=25.0,
        rag_hits=[{"document_title": "Jurafsky NLP Textbook", "page_number": 1, "heading": "TOKENIZATION", "excerpt": "Tokenization splits input text"}],
        transcript_segment_id="seg-101",
    )
    assert align_res["matched"] is True

    # Medium/pending alignments can be confirmed by the teacher
    first_ev = align_res["alignments"][0]
    if first_ev["approval_status"] == "pending_confirmation":
        dec = apply_teacher_alignment_decision(
            db, first_ev["evidence_id"], action="confirm", target_coverage_state="covered"
        )
        assert dec["coverage_state"] == "covered"

    history_rows = db.query(ConceptCoverageHistory).all()
    assert len(history_rows) >= 1

    # Verify latency computation returns exact non-fabricated percentiles
    record_latency(db, "concept_alignment", 42.0, session.id)
    record_latency(db, "concept_alignment", 84.0, session.id)
    lat = compute_latency_summary(db, session.id)
    assert lat["concept_alignment"]["count"] >= 2
    assert lat["stt"]["count"] == 0
    assert lat["stt"]["p50_ms"] is None

    # Verify lecture edges stay distinct from textbook edges
    lecture_edges = db.query(ConceptRelationship).filter(ConceptRelationship.source_kind == "lecture").all()
    for le in lecture_edges:
        assert le.transcript_segment_id == "seg-101"
        assert le.timestamp_sec == 25.0

    db.close()


def test_sapcg_api_workflow(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'sapcg_api.db'}")
    get_settings.cache_clear()
    reset_engine()

    with TestClient(app) as client:
        sub = client.post("/api/subjects", json={"name": "NLP", "code": "CS410"}).json()
        sid = sub["id"]

        # Create concepts & build graph
        c_resp = client.post(
            f"/api/sapcg/subjects/{sid}/concepts",
            json={"title": "Tokenization", "subtopic": "Unit 1", "textbook_page": 12},
        )
        assert c_resp.status_code == 200
        assert c_resp.json()["total_concepts"] == 1

        # Upload PYQ PDF via subjects document upload endpoint
        qp_bytes = _make_question_paper_pdf(tmp_path / "nlp_2024.pdf").read_bytes()
        up = client.post(
            f"/api/subjects/{sid}/documents",
            files={"file": ("nlp_2024.pdf", qp_bytes, "application/pdf")},
            data={"doc_type": "question_paper", "exam_year": "2024"},
        )
        assert up.status_code == 200

        q_list = client.get(f"/api/sapcg/subjects/{sid}/questions").json()
        assert len(q_list["previous_year_questions"]) == 2
        assert len(q_list["ai_practice_questions"]) == 0

        # Draft AI practice questions (mocked LLM) -> must be tagged ai_practice and teacher_approved=False
        mocked_qs = json.dumps({"questions": [{"question_text": "Compare BPE and WordPiece tokenization.", "marks": 5}]})
        with patch(
            "app.llm.provider_manager.llm_manager.generate_raw",
            new=AsyncMock(return_value=LLMCallResult(True, "gemini", "gemini-3.5-flash-lite", mocked_qs)),
        ):
            gen = client.post(f"/api/sapcg/subjects/{sid}/practice-questions/generate", json={"count": 1, "marks": 5})
            assert gen.status_code == 200
            q_id = gen.json()["generated"][0]["id"]
            assert gen.json()["generated"][0]["question_origin"] == "ai_practice"
            assert gen.json()["generated"][0]["teacher_approved"] is False

        # Teacher approves AI practice question
        app_res = client.patch(f"/api/sapcg/questions/{q_id}/approve?approved=true")
        assert app_res.status_code == 200
        assert app_res.json()["teacher_approved"] is True

    get_settings.cache_clear()
