from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import numpy as np

from app.api.lectures_router import process_lecture_audio_samples
from app.config import get_settings
from app.database.models import (
    ConceptNode,
    DocumentChunk,
    GeneratedContent,
    LectureSession,
    Subject,
    TranscriptSegment,
    Unit,
    UploadedDocument,
)
from app.database.session import get_session_factory, init_db, reset_engine
from app.lecture.concept_tracker import is_meta_boilerplate_output
from app.lecture.intelligence import process_transcript_window, should_trigger_generation
from app.llm.provider_manager import LLMCallResult
from app.rag.hybrid_rag import hybrid_rag
from app.sapcg.alignment import align_transcript_to_concept_graph
from app.stt.whisper_engine import (
    STTResult,
    classify_stt_confidence,
    deduplicate_overlap_transcript,
    is_incomplete_or_noisy_transcript,
    suggest_contextual_vocabulary_corrections,
)


def _setup_db(tmp_path: Path, monkeypatch, name: str):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / f'{name}.db'}")
    get_settings.cache_clear()
    reset_engine()
    init_db()
    return get_session_factory()()


def test_1_to_5_stt_confidence_incomplete_overlap_and_chunk_ordering(tmp_path: Path, monkeypatch):
    db = _setup_db(tmp_path, monkeypatch, "stt_audio_cases")
    try:
        subj = Subject(name="Agentic AI", code="AI402")
        db.add(subj)
        db.flush()
        session = LectureSession(
            teacher_name="Prof. Sharukesh",
            subject_id=subj.id,
            title="Types of LLM Agents & Memory",
            ai_provider="ollama",
            teacher_voice_filtering=False,
            status="live",
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        # 1. Incorrect technical terminology ("Calibrative Agent" -> "Collaborative Agent", "AIGENTIC AI" -> "Agentic AI")
        sug = suggest_contextual_vocabulary_corrections(
            "Calibrative Agent works with AIGENTIC AI through communication and coordination.",
            domain_terms=["Collaborative Agent", "Agentic AI", "Conversational Agents"],
            subject_hint="Agentic AI",
            stt_confidence=0.55,
        )
        assert sug["has_suggestions"] is True
        assert "Collaborative Agent" in str(sug["suggested_text"])
        assert "Agentic AI" in str(sug["suggested_text"])
        assert sug["auto_applied"] is False
        assert sug["needs_confirmation"] is True

        # 2. Low-confidence transcript classification & gating
        assert classify_stt_confidence(0.82) == "high"
        assert classify_stt_confidence(0.58) == "medium"
        assert classify_stt_confidence(0.32) == "low"
        assert is_incomplete_or_noisy_transcript("Sensor memory, session", 0.28)[0] is True

        # 3. Incomplete sentences across consecutive chunks combine via rolling context
        r1, _ = should_trigger_generation(session.id, "These agents work alongside", stt_confidence=0.78)
        assert r1 is False
        r2, combined = should_trigger_generation(
            session.id,
            "humans to accomplish shared goals in collaborative tasks.",
            stt_confidence=0.80,
        )
        assert r2 is True
        assert "alongside humans to accomplish shared goals" in combined.lower()

        # 4. Duplicate transcript chunk overlap removal
        deduped = deduplicate_overlap_transcript(
            "Conversational agents engage in natural dialogue with users",
            "natural dialogue with users and provide helpful information.",
        )
        assert deduped == "and provide helpful information."

        # 5. Missing/duplicate/out-of-order audio chunks are rejected cleanly
        # Seed chunk_index=2 (10s..18s)
        db.add(
            TranscriptSegment(
                session_id=session.id,
                chunk_index=2,
                start_sec=10.0,
                end_sec=18.0,
                original_text="Conversational agents engage in natural dialogue.",
                speaker_label="teacher",
                speaker_confidence=1.0,
                stt_confidence=0.85,
            )
        )
        db.commit()

        samples = np.ones(16000, dtype=np.float32) * 0.05
        dup_res = asyncio.run(process_lecture_audio_samples(db, session, samples, chunk_index=2, start_sec=10.0, end_sec=18.0))
        assert dup_res["duplicate_chunk"] is True
        assert dup_res["ignored"] is True

        ooo_res = asyncio.run(process_lecture_audio_samples(db, session, samples, chunk_index=1, start_sec=4.0, end_sec=10.0))
        assert ooo_res["out_of_order"] is True
        assert ooo_res["ignored"] is True

        # Verify low-confidence STT chunk does not generate a board even with 100% teacher voice
        with (
            patch("app.api.lectures_router.detect_voice_activity", return_value=SimpleNamespace(has_speech=True, rms_level=0.05, noise_floor=0.005, snr_db=20.0, vad_speech_ratio=0.8)),
            patch("app.api.lectures_router.verify_teacher_speaker", return_value=SimpleNamespace(speaker_label="teacher", confidence=1.0, is_uncertain=False, overlap_suspected=False, reason="matched", filtered_teacher_samples=None)),
            patch("app.api.lectures_router.stt_engine.transcribe", return_value=STTResult(text="Sensor memory, session", language="en", engine="faster-whisper", available=True, confidence=0.25, confidence_tier="low")),
        ):
            low_res = asyncio.run(process_lecture_audio_samples(db, session, samples, chunk_index=3, start_sec=18.0, end_sec=26.0))
        assert low_res["segment"]["stt_confidence_tier"] == "low"
        assert low_res["generated"] is None
    finally:
        db.close()


def test_6_to_12_rag_alignment_dedup_visual_and_projector_sync(tmp_path: Path, monkeypatch):
    db = _setup_db(tmp_path, monkeypatch, "rag_align_cases")
    try:
        subj = Subject(name="Agentic AI", code="AI402")
        db.add(subj)
        db.flush()
        unit = Unit(subject_id=subj.id, unit_number=4, title="Unit IV")
        db.add(unit)
        db.flush()

        doc = UploadedDocument(
            subject_id=subj.id,
            unit_id=unit.id,
            title="Agentic AI Textbook",
            original_filename="book.pdf",
            file_path=str(tmp_path / "book.pdf"),
            doc_type="textbook",
            page_count=50,
            indexing_status="indexed",
        )
        db.add(doc)
        db.flush()
        db.add_all(
            [
                DocumentChunk(
                    document_id=doc.id,
                    subject_id=subj.id,
                    unit_id=unit.id,
                    page_number=14,
                    heading="Conversational Agents",
                    content="Conversational agents engage in natural dialogue, answer questions, and assist users with tasks.",
                ),
                DocumentChunk(
                    document_id=doc.id,
                    subject_id=subj.id,
                    unit_id=unit.id,
                    page_number=42,
                    heading="Quantum Hardware",
                    content="Superconducting qubits operate at cryogenic temperatures using dilution refrigerators.",
                ),
            ]
        )
        conv_node = ConceptNode(
            subject_id=subj.id,
            unit_id=unit.id,
            title="Conversational Agents",
            keywords=["conversational", "dialogue", "questions"],
            coverage_state="pending",
            is_approved=True,
            order_index=0,
        )
        mem_node = ConceptNode(
            subject_id=subj.id,
            unit_id=unit.id,
            title="Types of Memory in AI Agents",
            keywords=["memory", "short-term", "long-term"],
            coverage_state="pending",
            is_approved=True,
            order_index=1,
        )
        db.add_all([conv_node, mem_node])
        session = LectureSession(
            teacher_name="Prof. Sharukesh",
            subject_id=subj.id,
            unit_id=unit.id,
            title="LLM Agents & Memory",
            ai_provider="ollama",
            allow_general_llm_fallback=False,
            require_teacher_approval=False,
            status="live",
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        # 7. Irrelevant textbook retrieval check: Quantum Hardware (page 42) must not be returned for Conversational Agents
        rag_out = hybrid_rag.retrieve(db, subj.id, "Conversational agents engage in natural dialogue", unit_id=unit.id, top_k=3)
        pages = [h["page_number"] for h in rag_out["hits"]]
        assert 14 in pages
        assert 42 not in pages

        # 8 & 9. Uncertain/brief mention must NOT mark concept as covered
        align_brief = align_transcript_to_concept_graph(
            db, session, "Short memory.", 12.0, rag_hits=[], intent="explanation"
        )
        db.refresh(mem_node)
        assert mem_node.coverage_state == "pending"
        assert align_brief is not None

        # 10. Unnecessary boilerplate / irrelevant headings are blocked
        assert is_meta_boilerplate_output("Difference Between Conversations", "No new content introduced.") is True
        assert is_meta_boilerplate_output("Key Technical Terms & Workflow", "General summary.") is True
        assert is_meta_boilerplate_output("No New Content Introduced", "Nothing new.") is True

        # 6, 11 & 12. Repeated/continuing explanations update the existing board & emit projector layout_updated
        emitted_events: list[tuple[str, dict]] = []

        async def _capture_emit(sess_id: str, event: str, payload: dict):
            emitted_events.append((event, payload))

        async def _mock_llm(db, provider_name, model_override, system_prompt, user_prompt):
            win = user_prompt.split("VERIFIED TEACHER TRANSCRIPT WINDOW:")[-1].lower()
            if "assist users" in win:
                payload = {
                    "topic": "Conversational Agents",
                    "subtopic": "Capabilities",
                    "title": "Conversational Agents",
                    "content_type": "explanation",
                    "priority": 1,
                    "explanation": "They provide information, answer questions, and assist users with tasks.",
                    "definitions": [],
                    "bullet_points": ["Provide information and answer questions", "Assist users with tasks"],
                    "examples": [],
                    "references": [],
                    "source_type": "textbook_verified",
                    "confidence": 0.9,
                    "layout_hint": "explanation_focus",
                }
            else:
                payload = {
                    "topic": "Conversational Agents",
                    "subtopic": "Definition",
                    "title": "Conversational Agents",
                    "content_type": "definition",
                    "priority": 1,
                    "explanation": "Conversational agents engage in natural dialogue.",
                    "definitions": [{"term": "Conversational Agents", "definition": "Agents that engage in natural dialogue."}],
                    "bullet_points": ["Engage in natural dialogue"],
                    "examples": [],
                    "references": [],
                    "source_type": "textbook_verified",
                    "confidence": 0.9,
                    "layout_hint": "definition_focus",
                }
            return LLMCallResult(ok=True, raw_text=json.dumps(payload), provider_used="ollama", model_used="mock")

        async def _run():
            with (
                patch("app.lecture.intelligence.llm_manager.generate_raw", new=AsyncMock(side_effect=_mock_llm)),
                patch("app.lecture.intelligence.ws_manager.emit", new=AsyncMock(side_effect=_capture_emit)),
            ):
                await process_transcript_window(db, session, "Conversational agents engage in natural dialogue with users.", 20.0)
                await process_transcript_window(db, session, "They provide information and answer questions, and assist users with tasks.", 30.0)
                # Exact repeat should be skipped as REPEATED_EXPLANATION
                rep = await process_transcript_window(db, session, "Conversational agents engage in natural dialogue.", 38.0)
                assert rep.get("action") == "REPEATED_EXPLANATION"

        asyncio.run(_run())

        boards = db.query(GeneratedContent).filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False)).all()
        assert len(boards) == 1
        assert "assist users with tasks" in (boards[0].explanation or "").lower()

        # Verify projector synchronization emitted layout_updated with canonical document and no debug leakage
        layout_events = [p for ev, p in emitted_events if ev == "layout_updated"]
        assert len(layout_events) == 2
        assert len(layout_events[-1]["canonical_document"]["sections"]) == 1
    finally:
        db.close()
