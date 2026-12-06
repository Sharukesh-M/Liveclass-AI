from __future__ import annotations

from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.models import DocumentChunk, Subject, UploadedDocument
from app.database.session import Base
from app.rag.hybrid_rag import hybrid_rag
from app.rag.pdf_ingest import extract_pdf_chunks


def _create_sample_textbook_pdf(path: Path) -> Path:
    c = canvas.Canvas(str(path), pagesize=A4)
    c.drawString(72, 760, "CHAPTER 1: DEADLOCK FUNDAMENTALS")
    c.drawString(
        72,
        730,
        "A deadlock is a state where each process in a set waits for an event held by another process.",
    )
    c.drawString(
        72,
        710,
        "The four Coffman conditions are mutual exclusion, hold and wait, no preemption, and circular wait.",
    )
    c.showPage()
    c.drawString(72, 760, "CHAPTER 2: BANKER ALGORITHM")
    c.drawString(
        72,
        730,
        "Dijkstra Banker algorithm checks safe state allocation before granting requested resource instances.",
    )
    c.showPage()
    c.save()
    return path


def test_pdf_extraction_and_hybrid_rag(tmp_path: Path):
    pdf_file = _create_sample_textbook_pdf(tmp_path / "os_textbook.pdf")
    page_count, chunks, headings = extract_pdf_chunks(pdf_file)

    assert page_count == 2
    assert len(chunks) >= 2
    assert chunks[0].page_number == 1
    assert chunks[-1].page_number == 2
    assert any("DEADLOCK" in h.upper() for h in headings)

    # Set up isolated in-memory SQLite DB
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine)
    db = SessionLocal()

    subj = Subject(name="Operating Systems", code="CS301")
    db.add(subj)
    db.flush()

    doc = UploadedDocument(
        subject_id=subj.id,
        doc_type="textbook",
        title="OS Concepts Textbook",
        original_filename="os_textbook.pdf",
        file_path=str(pdf_file),
        file_size_bytes=pdf_file.stat().st_size,
        page_count=page_count,
        chunk_count=len(chunks),
        indexing_status="indexed",
    )
    db.add(doc)
    db.flush()

    for ch in chunks:
        db.add(
            DocumentChunk(
                document_id=doc.id,
                subject_id=subj.id,
                heading=ch.heading,
                page_number=ch.page_number,
                chunk_index=ch.chunk_index,
                content=ch.content,
            )
        )
    db.commit()

    res = hybrid_rag.retrieve(
        db=db,
        subject_id=subj.id,
        query="Coffman conditions mutual exclusion deadlock",
        selected_textbook_id=doc.id,
    )
    assert res["verified_found"] is True
    assert len(res["hits"]) >= 1
    assert res["hits"][0]["page_number"] == 1
    assert res["hits"][0]["document_title"] == "OS Concepts Textbook"

    # Unrelated query should NOT fabricate textbook references
    empty_res = hybrid_rag.retrieve(
        db=db,
        subject_id=subj.id,
        query="photosynthesis chlorophyll botanical taxonomy",
    )
    assert empty_res["verified_found"] is False
    assert empty_res["hits"] == []
    db.close()
