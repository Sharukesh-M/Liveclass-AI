from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import time
from typing import Any

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from app.audio.pipeline import (
    decode_wav_bytes,
    detect_voice_activity,
    resample_audio,
    suppress_noise,
)
from app.api.schemas import (
    ContentUpdateRequest,
    LectureCreate,
    TranscriptCorrectRequest,
    TranscriptIngestRequest,
)
from app.database.models import (
    AudioSegmentMetadata,
    ConceptNode,
    GeneratedContent,
    LectureReport,
    LectureSession,
    SpeakerProfile,
    Subject,
    TranscriptSegment,
)
from app.ptavo.intent import detect_teaching_intent
from app.ptavo.screen_controller import (
    execute_voice_screen_command,
    get_screen_state,
    update_manual_screen_control,
)
from app.database.session import get_db
from app.lecture.intelligence import (
    process_transcript_window,
    rebuild_canonical_document,
    should_trigger_generation,
)
from app.memory.session_cache import session_cache
from app.ocr.screen_ocr import screen_ocr
from app.reports.generator import build_lecture_report_data
from app.speaker.verifier import verify_teacher_speaker
from app.stt.whisper_engine import (
    apply_contextual_vocabulary_correction,
    classify_stt_confidence,
    deduplicate_overlap_transcript,
    is_incomplete_or_noisy_transcript,
    stt_engine,
    suggest_contextual_vocabulary_corrections,
)
from app.utils.logger import get_logger
from app.utils.metrics import record_latency
from app.websocket.manager import ws_manager

logger = get_logger("api.lectures")

router = APIRouter(prefix="/api/lectures", tags=["lectures"])


def _serialize_session_summary(s: LectureSession, subject_map: dict[str, Subject]) -> dict[str, Any]:
    subj = subject_map.get(s.subject_id) if s.subject_id else None
    return {
        "id": s.id,
        "subject_id": s.subject_id,
        "subject_name": subj.name if subj else "",
        "subject_code": subj.code if subj else "",
        "unit_id": s.unit_id,
        "chapter": s.chapter,
        "institution_name": s.institution_name,
        "department": s.department,
        "class_year": s.class_year,
        "teacher_name": s.teacher_name,
        "title": s.title,
        "lecture_date": s.lecture_date,
        "start_time": s.start_time,
        "end_time": s.end_time,
        "planned_duration_min": s.planned_duration_min,
        "actual_duration_sec": s.actual_duration_sec,
        "projector_display_id": s.projector_display_id,
        "ai_provider": s.ai_provider,
        "ai_model": s.ai_model,
        "language": s.language,
        "status": s.status,
        "layout_frozen": s.layout_frozen,
        "teacher_voice_filtering": s.teacher_voice_filtering,
        "voice_confidence_threshold": s.voice_confidence_threshold,
        "noise_suppression_enabled": s.noise_suppression_enabled,
        "audio_device_id": s.audio_device_id,
        "audio_source_mode": getattr(s, "audio_source_mode", "laptop") or "laptop",
        "wireless_pairing_id": getattr(s, "wireless_pairing_id", None),
        "speaker_profile_id": s.speaker_profile_id,
        "manual_speaker_fallback": bool(getattr(s, "manual_speaker_fallback", False)),
        "active_board_index": int(getattr(s, "active_board_index", 0) or 0),
        "manual_layout_overrides": getattr(s, "manual_layout_overrides", {}) or {},
        "ocr_enabled": s.ocr_enabled,
        "allow_general_llm_fallback": s.allow_general_llm_fallback,
        "require_teacher_approval": s.require_teacher_approval,
        "visual_budget_max_cards": s.visual_budget_max_cards,
        "confidence_high_threshold": s.confidence_high_threshold,
        "confidence_medium_threshold": s.confidence_medium_threshold,
        "notes_count": len([c for c in s.contents if not c.is_deleted]),
        "created_at": s.created_at.isoformat() if s.created_at else "",
    }


@router.get("")
def list_lectures(
    search: str = Query("", alias="q"),
    subject_id: str = Query(""),
    status: str = Query(""),
    db: Session = Depends(get_db),
):
    query = db.query(LectureSession)
    if subject_id:
        query = query.filter(LectureSession.subject_id == subject_id)
    if status:
        query = query.filter(LectureSession.status == status)
    if search.strip():
        like = f"%{search.strip()}%"
        query = query.filter(
            (LectureSession.title.ilike(like))
            | (LectureSession.teacher_name.ilike(like))
            | (LectureSession.chapter.ilike(like))
        )
    sessions = query.order_by(LectureSession.created_at.desc()).all()
    subjects = {sub.id: sub for sub in db.query(Subject).all()}
    return [_serialize_session_summary(s, subjects) for s in sessions]


@router.post("")
def create_lecture(req: LectureCreate, db: Session = Depends(get_db)):
    now = datetime.now()
    session = LectureSession(
        subject_id=req.subject_id or None,
        unit_id=req.unit_id or None,
        class_id=req.class_id or None,
        section_id=req.section_id or None,
        syllabus_id=req.syllabus_id or None,
        planned_concept_ids=req.planned_concept_ids,
        chapter=req.chapter,
        institution_name=req.institution_name,
        department=req.department,
        class_year=req.class_year,
        teacher_name=req.teacher_name,
        title=req.title,
        lecture_date=req.lecture_date or now.strftime("%Y-%m-%d"),
        start_time=req.start_time or now.strftime("%H:%M"),
        planned_duration_min=req.planned_duration_min,
        selected_textbook_id=req.selected_textbook_id or None,
        selected_syllabus_id=req.selected_syllabus_id or None,
        audio_device_id=req.audio_device_id,
        audio_source_mode=req.audio_source_mode,
        wireless_pairing_id=req.wireless_pairing_id,
        speaker_profile_id=req.speaker_profile_id or None,
        projector_display_id=req.projector_display_id,
        ai_provider=req.ai_provider,
        ai_model=req.ai_model,
        language=req.language,
        pdf_preferences=req.pdf_preferences,
        allow_general_llm_fallback=req.allow_general_llm_fallback,
        teacher_voice_filtering=req.teacher_voice_filtering,
        voice_confidence_threshold=req.voice_confidence_threshold,
        noise_suppression_enabled=req.noise_suppression_enabled,
        ocr_enabled=req.ocr_enabled,
        require_teacher_approval=req.require_teacher_approval,
        visual_budget_max_cards=req.visual_budget_max_cards,
        confidence_high_threshold=req.confidence_high_threshold,
        confidence_medium_threshold=req.confidence_medium_threshold,
        manual_speaker_fallback=req.manual_speaker_fallback,
        status=req.status,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    if session.wireless_pairing_id:
        from app.wireless_mic.manager import wireless_mic_manager

        wireless_mic_manager.bind_lecture(session.wireless_pairing_id, session.id, session.title)
    canonical = rebuild_canonical_document(db, session)
    subjects = {sub.id: sub for sub in db.query(Subject).all()}
    return {
        "session": _serialize_session_summary(session, subjects),
        "canonical_document": canonical,
    }


@router.get("/{session_id}")
def get_lecture_detail(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    canonical = rebuild_canonical_document(db, session)
    transcripts = [
        {
            "id": t.id,
            "chunk_index": t.chunk_index,
            "start_sec": t.start_sec,
            "end_sec": t.end_sec,
            "original_text": t.original_text,
            "corrected_text": t.corrected_text,
            "display_text": t.corrected_text or t.original_text,
            "speaker_label": t.speaker_label,
            "speaker_confidence": t.speaker_confidence,
            "stt_confidence": getattr(t, "stt_confidence", 0.0) or 0.0,
            "is_uncertain": t.is_uncertain,
            "is_corrected": t.is_corrected,
            "language": t.language,
        }
        for t in sorted(session.transcripts, key=lambda x: (x.start_sec, x.chunk_index))
    ]
    subjects = {sub.id: sub for sub in db.query(Subject).all()}
    return {
        "session": _serialize_session_summary(session, subjects),
        "transcripts": transcripts,
        "canonical_document": canonical,
    }


@router.patch("/{session_id}/state")
async def update_lecture_state(
    session_id: str,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    allowed = {
        "status",
        "actual_duration_sec",
        "layout_frozen",
        "teacher_voice_filtering",
        "voice_confidence_threshold",
        "noise_suppression_enabled",
        "allow_general_llm_fallback",
        "ocr_enabled",
        "require_teacher_approval",
        "visual_budget_max_cards",
        "confidence_high_threshold",
        "confidence_medium_threshold",
        "speaker_profile_id",
        "audio_device_id",
        "audio_source_mode",
        "wireless_pairing_id",
        "manual_speaker_fallback",
        "active_board_index",
        "manual_layout_overrides",
        "ai_provider",
        "ai_model",
    }
    for k, v in payload.items():
        if k in allowed:
            setattr(session, k, v)

    if payload.get("wireless_pairing_id"):
        from app.wireless_mic.manager import wireless_mic_manager

        wireless_mic_manager.bind_lecture(str(payload["wireless_pairing_id"]), session.id, session.title)

    if payload.get("status") == "completed":
        session.end_time = datetime.now().strftime("%H:%M")

    if "active_board_index" in payload and payload["active_board_index"] is not None:
        from app.ptavo.screen_controller import sync_board_index

        sync_board_index(session.id, int(session.active_board_index or 0))

    db.commit()
    db.refresh(session)
    canonical = rebuild_canonical_document(db, session)

    if session.status == "completed":
        report_data = build_lecture_report_data(db, session, canonical)
        rep = db.query(LectureReport).filter(LectureReport.session_id == session.id).first()
        if rep is None:
            rep = LectureReport(
                session_id=session.id,
                report_data=report_data,
                syllabus_progress_pct=report_data.get("syllabus_progress_pct", 0.0),
                is_estimated_coverage=True,
            )
            db.add(rep)
        else:
            rep.report_data = report_data
            rep.syllabus_progress_pct = report_data.get("syllabus_progress_pct", 0.0)
        db.commit()
        await ws_manager.emit(session.id, "lecture_completed", {"session_id": session.id})
    elif any(k in payload for k in ("layout_frozen", "active_board_index", "manual_layout_overrides")):
        await ws_manager.emit(
            session.id,
            "layout_updated",
            {
                "canonical_document": canonical,
                "layout_frozen": session.layout_frozen,
                "active_board_index": int(getattr(session, "active_board_index", 0) or 0),
                "manual_layout_overrides": getattr(session, "manual_layout_overrides", {}) or {},
            },
        )

    subjects = {sub.id: sub for sub in db.query(Subject).all()}
    return {
        "session": _serialize_session_summary(session, subjects),
        "canonical_document": canonical,
    }


@router.delete("/{session_id}")
def delete_lecture(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    session_cache.delete(f"session:{session_id}:pending_transcript")
    db.delete(session)
    db.commit()
    return {"deleted": True, "session_id": session_id}


async def _maybe_handle_voice_screen_command(
    db: Session,
    session: LectureSession,
    text: str,
) -> dict[str, Any] | None:
    intent_res = detect_teaching_intent(text)
    if not intent_res.is_screen_command or not intent_res.screen_action or intent_res.requires_command_confirmation:
        return None
    concepts_list = (
        [
            {"id": cn.id, "title": cn.title}
            for cn in db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id).all()
        ]
        if session.subject_id
        else []
    )
    board_count = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
        .count()
    )
    new_state = execute_voice_screen_command(
        session.id,
        intent_res.screen_action,
        target=intent_res.command_target,
        concepts=concepts_list,
        total_boards=board_count,
    )
    should_sync_board = bool(
        (voice_text and new_state.get("last_action") == "next_topic")
        or ("active_board_index" in payload and payload["active_board_index"] is not None)
    )
    if should_sync_board and isinstance(new_state.get("active_board_index"), int) and new_state["active_board_index"] != session.active_board_index:
        session.active_board_index = new_state["active_board_index"]
        db.commit()
    await ws_manager.emit(
        session.id,
        "voice_screen_command",
        {
            "action": intent_res.screen_action,
            "target": intent_res.command_target,
            "confidence": intent_res.confidence,
            "transcript": text,
            "screen_state": new_state,
        },
    )
    await ws_manager.emit(session.id, "screen_state_updated", {"screen_state": new_state})
    return {
        "ok": True,
        "screen_command_executed": True,
        "screen_action": intent_res.screen_action,
        "command_target": intent_res.command_target,
        "screen_state": new_state,
    }


def _build_session_stt_vocabulary(db: Session, session: LectureSession) -> tuple[str, list[str], str]:
    """Builds subject/syllabus initial prompt and domain vocabulary terms for STT accuracy."""
    terms: list[str] = []
    subject_name = ""
    if session.subject_id:
        subj = db.query(Subject).filter(Subject.id == session.subject_id).first()
        if subj:
            subject_name = subj.name
            terms.append(subj.name)
        concepts = (
            db.query(ConceptNode)
            .filter(ConceptNode.subject_id == session.subject_id)
            .limit(40)
            .all()
        )
        for cn in concepts:
            if cn.title:
                terms.append(cn.title)
            for kw in (cn.keywords or [])[:4]:
                if isinstance(kw, str) and len(kw) >= 3:
                    terms.append(kw)
    if session.title:
        terms.append(session.title)
    if session.chapter:
        terms.append(session.chapter)
    dedup_terms = list(dict.fromkeys(t.strip() for t in terms if t and t.strip()))[:35]
    prompt = (
        f"Academic classroom lecture on {subject_name or session.title}. "
        f"Key technical terms: {', '.join(dedup_terms[:18])}."
        if dedup_terms
        else "Academic university lecture with technical and mathematical terms."
    )
    return prompt, dedup_terms, subject_name


def _load_confirmed_corrections(db: Session, subject_id: str | None) -> dict[str, str]:
    """Load prior teacher-confirmed phrase corrections for this subject (if any)."""
    q = (
        db.query(TranscriptSegment)
        .join(LectureSession, TranscriptSegment.session_id == LectureSession.id)
        .filter(
            TranscriptSegment.is_corrected.is_(True),
            TranscriptSegment.corrected_text != "",
        )
    )
    if subject_id:
        q = q.filter(LectureSession.subject_id == subject_id)
    rows = q.order_by(TranscriptSegment.created_at.desc()).limit(40).all()
    mapping: dict[str, str] = {}
    for r in rows:
        orig = (r.original_text or "").strip()
        corr = (r.corrected_text or "").strip()
        if not orig or not corr or orig.lower() == corr.lower():
            continue
        # Only store concise phrase-level pairs where a specific term changed
        orig_words = orig.split()
        corr_words = corr.split()
        if len(orig_words) <= 6 and len(corr_words) <= 6:
            mapping[orig] = corr
    return mapping


async def process_lecture_audio_samples(
    db: Session,
    session: LectureSession,
    samples_16k,
    chunk_index: int,
    start_sec: float,
    end_sec: float,
) -> dict[str, Any]:
    if session.status == "completed":
        return {"processed": False, "has_speech": False, "ignored": True, "reason": "session_completed"}
    """
    Shared audio verification pipeline used across Laptop Mic, External Mic, and Wireless Phone Mic:
    Audio Input -> Noise Suppression & VAD -> Registered Teacher Verification
    -> Accepted Teacher Speech ONLY -> Faster-Whisper -> Lecture Intelligence -> SA-PCG.
    """
    # Prevent duplicate or stale out-of-order audio chunks from corrupting transcript order
    existing_same_idx = (
        db.query(TranscriptSegment)
        .filter(
            TranscriptSegment.session_id == session.id,
            TranscriptSegment.chunk_index == chunk_index,
        )
        .first()
    )
    if existing_same_idx is not None:
        logger.info(
            "AUDIO_CHUNK_DUPLICATE session=%s chunk=%d start=%.2f end=%.2f",
            session.id,
            chunk_index,
            start_sec,
            end_sec,
        )
        return {
            "processed": False,
            "ignored": True,
            "duplicate_chunk": True,
            "chunk_index": chunk_index,
        }

    latest_seg = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.session_id == session.id)
        .order_by(TranscriptSegment.chunk_index.desc())
        .first()
    )
    if latest_seg is not None and (chunk_index < latest_seg.chunk_index or end_sec <= latest_seg.start_sec):
        logger.warning(
            "AUDIO_CHUNK_OUT_OF_ORDER session=%s chunk=%d latest=%d start=%.2f end=%.2f",
            session.id,
            chunk_index,
            latest_seg.chunk_index,
            start_sec,
            end_sec,
        )
        return {
            "processed": False,
            "ignored": True,
            "out_of_order": True,
            "chunk_index": chunk_index,
        }

    duration_sec = max(0.0, float(end_sec) - float(start_sec))
    logger.info(
        "AUDIO_CHUNK_RECEIVED session=%s chunk=%d start=%.2f end=%.2f duration=%.2fs sr=16000",
        session.id,
        chunk_index,
        start_sec,
        end_sec,
        duration_sec,
    )

    cleaned = suppress_noise(samples_16k, 16000, enabled=session.noise_suppression_enabled)
    metrics = detect_voice_activity(cleaned, 16000)

    async def _sync_phone_verification(status: str, detail: str, level: float | None = None) -> None:
        pid = getattr(session, "wireless_pairing_id", None)
        if not pid:
            return
        from app.wireless_mic.manager import wireless_mic_manager

        p = wireless_mic_manager.get(pid)
        if p:
            p.verification_status = status
            p.verification_detail = detail
            if level is not None:
                p.audio_level = min(1.0, max(0.0, level))
            await wireless_mic_manager.broadcast_status(pid)

    profile = (
        db.query(SpeakerProfile).filter(SpeakerProfile.id == session.speaker_profile_id).first()
        if session.speaker_profile_id
        else None
    )
    filtering_effective = bool(session.teacher_voice_filtering and not getattr(session, "manual_speaker_fallback", False))

    if not metrics.has_speech:
        no_speech_status = (
            "manual_fallback_active"
            if getattr(session, "manual_speaker_fallback", False)
            else "no_teacher_speech"
        )
        no_speech_reason = (
            "No speech detected yet (Manual all-speaker fallback active)."
            if getattr(session, "manual_speaker_fallback", False)
            else "No speech activity detected."
        )
        db.add(
            AudioSegmentMetadata(
                session_id=session.id,
                chunk_index=chunk_index,
                start_sec=start_sec,
                end_sec=end_sec,
                sample_rate=16000,
                rms_level=metrics.rms_level,
                noise_floor=metrics.noise_floor,
                vad_speech_ratio=metrics.vad_speech_ratio,
                speaker_label="uncertain",
                speaker_confidence=0.0,
                file_path="",
            )
        )
        session.actual_duration_sec = max(session.actual_duration_sec, int(round(end_sec)))
        db.commit()
        await _sync_phone_verification(no_speech_status, no_speech_reason, metrics.rms_level * 5.0)
        await ws_manager.emit(
            session.id,
            "speaker_verification_status",
            {
                "status": no_speech_status,
                "speaker_label": "none",
                "confidence": 0.0,
                "reason": no_speech_reason,
            },
        )
        await ws_manager.emit(
            session.id,
            "audio_status",
            {
                "rms_level": metrics.rms_level,
                "noise_floor": metrics.noise_floor,
                "snr_db": metrics.snr_db,
                "vad_speech_ratio": metrics.vad_speech_ratio,
                "has_speech": False,
                "speaker_label": "none",
                "speaker_confidence": 0.0,
                "verification_status": no_speech_status,
            },
        )
        return {
            "processed": True,
            "has_speech": False,
            "ignored": True,
            "verification_status": no_speech_status,
            "stt_available": stt_engine.status()["installed"],
        }

    await ws_manager.emit(
        session.id,
        "speaker_verification_status",
        {"status": "verifying_speaker", "start_sec": start_sec, "end_sec": end_sec},
    )

    valid_models = ("ecapa-tdnn-192", "harmonic-spectral-v2")
    speaker_res = await asyncio.to_thread(
        verify_teacher_speaker,
        cleaned,
        profile.embedding_vector if (profile and profile.embedding_model in valid_models) else None,
        confidence_threshold=session.voice_confidence_threshold,
        filtering_enabled=filtering_effective,
        sample_rate=16000,
    )
    if getattr(session, "manual_speaker_fallback", False):
        verification_status = "manual_fallback_active"
    elif session.teacher_voice_filtering and (not profile or profile.embedding_model not in valid_models):
        verification_status = "verification_unavailable"
        if profile and profile.embedding_model not in valid_models:
            speaker_res.reason = "Legacy voiceprint detected. Please re-enroll your voice profile (4s) for neural ECAPA-TDNN verification."
    elif speaker_res.speaker_label == "teacher":
        verification_status = "registered_teacher_verified"
    else:
        verification_status = "unregistered_voice_ignored"

    db.add(
        AudioSegmentMetadata(
            session_id=session.id,
            chunk_index=chunk_index,
            start_sec=start_sec,
            end_sec=end_sec,
            sample_rate=16000,
            rms_level=metrics.rms_level,
            noise_floor=metrics.noise_floor,
            vad_speech_ratio=metrics.vad_speech_ratio,
            speaker_label=speaker_res.speaker_label,
            speaker_confidence=speaker_res.confidence,
            file_path="",
        )
    )
    session.actual_duration_sec = max(session.actual_duration_sec, int(round(end_sec)))
    db.commit()

    await _sync_phone_verification(verification_status, speaker_res.reason, metrics.rms_level * 5.0)
    await ws_manager.emit(
        session.id,
        "audio_status",
        {
            "rms_level": metrics.rms_level,
            "noise_floor": metrics.noise_floor,
            "snr_db": metrics.snr_db,
            "vad_speech_ratio": metrics.vad_speech_ratio,
            "has_speech": metrics.has_speech,
            "speaker_label": speaker_res.speaker_label,
            "speaker_confidence": speaker_res.confidence,
            "verification_status": verification_status,
            "overlap_suspected": speaker_res.overlap_suspected,
        },
    )
    await ws_manager.emit(
        session.id,
        "speaker_verification_status",
        {
            "status": verification_status,
            "speaker_label": speaker_res.speaker_label,
            "confidence": speaker_res.confidence,
            "overlap_suspected": speaker_res.overlap_suspected,
            "reason": speaker_res.reason,
            "start_sec": start_sec,
            "end_sec": end_sec,
        },
    )

    if filtering_effective and speaker_res.speaker_label != "teacher":
        await ws_manager.emit(
            session.id,
            "speaker_uncertain",
            {
                "speaker_label": speaker_res.speaker_label,
                "confidence": speaker_res.confidence,
                "verification_status": verification_status,
                "overlap_suspected": speaker_res.overlap_suspected,
                "reason": speaker_res.reason,
                "start_sec": start_sec,
                "end_sec": end_sec,
            },
        )
        return {
            "processed": True,
            "has_speech": True,
            "ignored": True,
            "verification_status": verification_status,
            "speaker": {
                "label": speaker_res.speaker_label,
                "confidence": speaker_res.confidence,
                "is_uncertain": speaker_res.is_uncertain,
                "overlap_suspected": speaker_res.overlap_suspected,
                "reason": speaker_res.reason,
            },
            "stt_available": stt_engine.status()["installed"],
        }

    await ws_manager.emit(
        session.id,
        "teacher_speech_detected",
        {"confidence": speaker_res.confidence, "start_sec": start_sec, "end_sec": end_sec},
    )

    stt_samples = speaker_res.filtered_teacher_samples if speaker_res.filtered_teacher_samples is not None else cleaned
    stt_prompt, domain_terms, subj_name = _build_session_stt_vocabulary(db, session)
    if latest_seg is not None:
        prev_tail = (latest_seg.corrected_text or latest_seg.original_text or "").strip()[-160:]
        if prev_tail:
            stt_prompt = f"{stt_prompt} Recent context: {prev_tail}"
    stt_t0 = time.perf_counter()
    stt_res = await asyncio.to_thread(
        stt_engine.transcribe,
        stt_samples,
        16000,
        language=session.language,
        initial_prompt=stt_prompt,
    )
    record_latency(db, "stt", (time.perf_counter() - stt_t0) * 1000.0, session.id)
    if not stt_res.available:
        return {
            "processed": True,
            "has_speech": True,
            "stt_available": False,
            "stt_message": stt_res.message,
            "verification_status": verification_status,
            "speaker": {
                "label": speaker_res.speaker_label,
                "confidence": speaker_res.confidence,
                "is_uncertain": speaker_res.is_uncertain,
            },
        }

    last_seg = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.session_id == session.id)
        .order_by(TranscriptSegment.chunk_index.desc())
        .first()
    )
    deduped = deduplicate_overlap_transcript(last_seg.original_text if last_seg else "", stt_res.text)
    if not deduped:
        return {
            "processed": True,
            "has_speech": True,
            "stt_available": True,
            "deduplicated_empty": True,
            "verification_status": verification_status,
        }

    confirmed_map = _load_confirmed_corrections(db, session.subject_id)
    sug_res = suggest_contextual_vocabulary_corrections(
        deduped,
        domain_terms=domain_terms,
        subject_hint=f"{subj_name} {session.title} {session.chapter}",
        stt_confidence=stt_res.confidence,
        confirmed_corrections=confirmed_map,
    )
    auto_applied = bool(sug_res.get("auto_applied"))
    needs_confirmation = bool(sug_res.get("needs_confirmation"))
    suggested_text = str(sug_res.get("suggested_text") or "") if sug_res.get("has_suggestions") else ""

    seg = TranscriptSegment(
        session_id=session.id,
        chunk_index=chunk_index,
        start_sec=start_sec,
        end_sec=end_sec,
        original_text=deduped,
        corrected_text=suggested_text if auto_applied else "",
        is_corrected=auto_applied,
        speaker_label=speaker_res.speaker_label,
        speaker_confidence=speaker_res.confidence,
        stt_confidence=stt_res.confidence,
        is_uncertain=speaker_res.is_uncertain,
        language=stt_res.language,
    )
    db.add(seg)
    db.commit()
    db.refresh(seg)

    effective_text = seg.corrected_text or seg.original_text
    stt_tier = classify_stt_confidence(stt_res.confidence)
    incomplete, incomplete_reason = is_incomplete_or_noisy_transcript(effective_text, stt_res.confidence)
    low_confidence_blocked = stt_res.confidence > 0.0 and stt_tier == "low" and not auto_applied
    skip_reason = incomplete_reason or ("low_stt_confidence" if low_confidence_blocked else "")

    logger.info(
        "STT_PROCESSED session=%s chunk=%d spk=%s(%.2f) stt_conf=%.3f(%s) corrected=%s needs_confirm=%s skip=%s text=%r",
        session.id,
        chunk_index,
        speaker_res.speaker_label,
        speaker_res.confidence,
        stt_res.confidence,
        stt_tier,
        auto_applied,
        needs_confirmation,
        skip_reason or "none",
        effective_text[:120],
    )

    seg_payload = {
        "id": seg.id,
        "chunk_index": seg.chunk_index,
        "start_sec": seg.start_sec,
        "end_sec": seg.end_sec,
        "original_text": seg.original_text,
        "corrected_text": seg.corrected_text,
        "suggested_text": suggested_text,
        "needs_confirmation": needs_confirmation,
        "correction_suggestions": sug_res.get("suggestions") or [],
        "display_text": effective_text,
        "is_corrected": seg.is_corrected,
        "speaker_label": seg.speaker_label,
        "speaker_confidence": seg.speaker_confidence,
        "stt_confidence": seg.stt_confidence,
        "stt_confidence_tier": stt_tier,
        "is_uncertain": seg.is_uncertain,
        "generation_skipped_reason": skip_reason,
    }
    await ws_manager.emit(session.id, "transcript_update", seg_payload)

    generated = None
    if speaker_res.speaker_label == "teacher" and not incomplete and not low_confidence_blocked:
        cmd_res = await _maybe_handle_voice_screen_command(db, session, effective_text)
        if cmd_res is not None:
            generated = cmd_res
        else:
            should_run, window_text = should_trigger_generation(
                session.id, effective_text, stt_confidence=stt_res.confidence
            )
            if should_run:
                generated = await process_transcript_window(
                    db, session, window_text, end_sec, transcript_segment_id=seg.id
                )
            else:
                await ws_manager.emit(
                    session.id,
                    "pipeline_status",
                    {"status": "listening_for_more", "message": "Listening for more explanation"},
                )
    elif speaker_res.speaker_label == "teacher":
        status_msg = (
            "Transcript requires confirmation"
            if (needs_confirmation or low_confidence_blocked)
            else "Listening for more explanation"
        )
        await ws_manager.emit(
            session.id,
            "pipeline_status",
            {"status": "awaiting_confirmation" if low_confidence_blocked else "listening_for_more", "message": status_msg},
        )

    return {
        "processed": True,
        "has_speech": True,
        "stt_available": True,
        "verification_status": verification_status,
        "segment": seg_payload,
        "generated": generated,
    }


@router.post("/{session_id}/audio-chunk")
async def ingest_audio_chunk(
    session_id: str,
    chunk_index: int = Form(0),
    start_sec: float = Form(0.0),
    end_sec: float = Form(10.0),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    if session.status == "completed":
        return {"processed": False, "ignored": True, "reason": "session_completed"}

    raw = await file.read()
    try:
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV chunk: {exc}") from exc

    samples_16k = resample_audio(samples, sr, 16000)
    return await process_lecture_audio_samples(db, session, samples_16k, chunk_index, start_sec, end_sec)


@router.post("/{session_id}/transcript")
async def ingest_transcript_text(
    session_id: str,
    req: TranscriptIngestRequest,
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    if session.status == "completed":
        return {"processed": False, "ignored": True, "reason": "session_completed"}

    last_seg = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.session_id == session.id)
        .order_by(TranscriptSegment.chunk_index.desc())
        .first()
    )
    next_idx = (last_seg.chunk_index + 1) if last_seg else 0
    deduped = deduplicate_overlap_transcript(last_seg.original_text if last_seg else "", req.text)
    if not deduped:
        return {"skipped_duplicate": True}

    is_uncertain = req.speaker_label != "teacher" or (
        session.teacher_voice_filtering and req.speaker_confidence < session.voice_confidence_threshold
    )
    seg = TranscriptSegment(
        session_id=session.id,
        chunk_index=next_idx,
        start_sec=req.start_sec,
        end_sec=req.end_sec,
        original_text=deduped,
        speaker_label=req.speaker_label,
        speaker_confidence=req.speaker_confidence,
        is_uncertain=is_uncertain,
        language=session.language,
    )
    db.add(seg)
    session.actual_duration_sec = max(session.actual_duration_sec, int(round(req.end_sec)))
    db.commit()
    db.refresh(seg)

    seg_payload = {
        "id": seg.id,
        "chunk_index": seg.chunk_index,
        "start_sec": seg.start_sec,
        "end_sec": seg.end_sec,
        "original_text": seg.original_text,
        "display_text": seg.original_text,
        "speaker_label": seg.speaker_label,
        "speaker_confidence": seg.speaker_confidence,
        "is_uncertain": seg.is_uncertain,
    }
    await ws_manager.emit(session.id, "transcript_update", seg_payload)

    generated = None
    if req.trigger_ai and not is_uncertain:
        cmd_res = await _maybe_handle_voice_screen_command(db, session, deduped)
        if cmd_res is not None:
            generated = cmd_res
        else:
            should_run, window_text = should_trigger_generation(session.id, deduped)
            if should_run:
                generated = await process_transcript_window(
                    db, session, window_text, req.end_sec, transcript_segment_id=seg.id
                )

    return {"segment": seg_payload, "generated": generated}


@router.post("/{session_id}/generate-now")
async def trigger_generation_now(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    buf_key = f"session:{session_id}:pending_transcript"
    pending = session_cache.get_json(buf_key, default=[])
    if pending:
        window = " ".join(pending).strip()
        session_cache.set_json(buf_key, [], ttl_sec=7200)
    else:
        seg_query = db.query(TranscriptSegment).filter(TranscriptSegment.session_id == session_id)
        if session.teacher_voice_filtering and not getattr(session, "manual_speaker_fallback", False):
            seg_query = seg_query.filter(
                TranscriptSegment.speaker_label == "teacher",
                TranscriptSegment.is_uncertain.is_(False),
            )
        recent = (
            seg_query.order_by(TranscriptSegment.chunk_index.desc())
            .limit(4)
            .all()
        )
        window = " ".join((t.corrected_text or t.original_text) for t in reversed(recent)).strip()

    if not window and recent is not None:
        # Teacher explicitly clicked Synthesize Now: check any recent segments as a last fallback if manual mode enabled
        if getattr(session, "manual_speaker_fallback", False):
            any_recent = (
                db.query(TranscriptSegment)
                .filter(TranscriptSegment.session_id == session_id)
                .order_by(TranscriptSegment.chunk_index.desc())
                .limit(4)
                .all()
            )
            window = " ".join((t.corrected_text or t.original_text) for t in reversed(any_recent)).strip()

    if not window:
        return {"ok": False, "error": "No verified teacher transcript available yet. Speak or type a statement first."}

    return await process_transcript_window(db, session, window, float(session.actual_duration_sec))


@router.patch("/{session_id}/transcript/{segment_id}")
async def correct_transcript_segment(
    session_id: str,
    segment_id: str,
    req: TranscriptCorrectRequest,
    db: Session = Depends(get_db),
):
    seg = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.id == segment_id, TranscriptSegment.session_id == session_id)
        .first()
    )
    if not seg:
        raise HTTPException(status_code=404, detail="Transcript segment not found.")
    seg.corrected_text = req.corrected_text.strip()
    seg.is_corrected = True
    if req.speaker_label:
        seg.speaker_label = req.speaker_label
        seg.is_uncertain = req.speaker_label != "teacher"
    db.commit()
    await ws_manager.emit(
        session_id,
        "transcript_update",
        {
            "id": seg.id,
            "original_text": seg.original_text,
            "corrected_text": seg.corrected_text,
            "display_text": seg.corrected_text,
            "speaker_label": seg.speaker_label,
            "is_uncertain": seg.is_uncertain,
            "is_corrected": True,
        },
    )
    return {"id": seg.id, "display_text": seg.corrected_text, "speaker_label": seg.speaker_label}


@router.patch("/{session_id}/content/{content_id}")
async def update_generated_content(
    session_id: str,
    content_id: str,
    req: ContentUpdateRequest,
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    row = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.id == content_id, GeneratedContent.session_id == session_id)
        .first()
    )
    if not session or not row:
        raise HTTPException(status_code=404, detail="Content section not found.")

    data = req.model_dump(exclude_none=True)
    for k, v in data.items():
        if k in ("definitions", "examples") and isinstance(v, list):
            setattr(row, k, [x.model_dump() if hasattr(x, "model_dump") else x for x in v])
        elif k in ("formula", "visualization", "comparison_data") and hasattr(v, "model_dump"):
            setattr(row, k, v.model_dump())
        else:
            setattr(row, k, v)

    db.commit()
    canonical = rebuild_canonical_document(db, session)
    await ws_manager.emit(
        session_id,
        "layout_updated",
        {"canonical_document": canonical, "layout_frozen": session.layout_frozen},
    )
    return canonical


@router.delete("/{session_id}/content/{content_id}")
async def delete_generated_content(session_id: str, content_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    row = (
        db.query(GeneratedContent)
        .filter(GeneratedContent.id == content_id, GeneratedContent.session_id == session_id)
        .first()
    )
    if not session or not row:
        raise HTTPException(status_code=404, detail="Content section not found.")
    row.is_deleted = True
    db.commit()
    canonical = rebuild_canonical_document(db, session)
    await ws_manager.emit(
        session_id,
        "layout_updated",
        {"canonical_document": canonical, "layout_frozen": session.layout_frozen},
    )
    return canonical


@router.post("/{session_id}/ocr-frame")
async def process_ocr_frame(
    session_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    if not session.ocr_enabled:
        raise HTTPException(status_code=400, detail="OCR capture module is disabled for this lecture.")
    raw = await file.read()
    res = screen_ocr.process_frame(session_id, raw)
    return {
        "changed": res.changed,
        "extracted_text": res.extracted_text,
        "headings": res.headings,
        "math_candidates": res.math_candidates,
        "engine": res.engine,
        "available": res.available,
        "message": res.message,
    }


@router.get("/{session_id}/canonical")
def get_canonical_document(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    return rebuild_canonical_document(db, session)


@router.get("/{session_id}/mobile-export")
def export_mobile_compatible_bundle(session_id: str, db: Session = Depends(get_db)):
    """Mobile-compatible JSON feed derived from the exact canonical LectureDocument."""
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    canonical = rebuild_canonical_document(db, session)
    return {
        "schema_version": "1.0",
        "format": "liveclass-mobile-notes",
        "lecture": canonical,
    }


@router.get("/{session_id}/screen-control")
def get_lecture_screen_control(session_id: str, db: Session = Depends(get_db)):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    return get_screen_state(session_id)


@router.post("/{session_id}/screen-control")
async def update_lecture_screen_control(
    session_id: str,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    voice_text = str(payload.get("voice_command") or "").strip()
    if voice_text:
        intent_res = detect_teaching_intent(voice_text)
        if intent_res.is_screen_command and intent_res.screen_action:
            concepts_list = (
                [
                    {"id": cn.id, "title": cn.title}
                    for cn in db.query(ConceptNode).filter(ConceptNode.subject_id == session.subject_id).all()
                ]
                if session.subject_id
                else []
            )
            board_count = (
                db.query(GeneratedContent)
                .filter(GeneratedContent.session_id == session.id, GeneratedContent.is_deleted.is_(False))
                .count()
            )
            new_state = execute_voice_screen_command(
                session_id,
                intent_res.screen_action,
                target=intent_res.command_target,
                concepts=concepts_list,
                total_boards=board_count,
            )
        else:
            new_state = get_screen_state(session_id)
            new_state["last_action"] = "ignored_non_command"
            new_state["last_action_reason"] = "Spoken text interpreted as normal teaching explanation, not a screen command."
    else:
        new_state = update_manual_screen_control(session_id, payload)

    should_sync_board = bool(
        (voice_text and new_state.get("last_action") == "next_topic")
        or ("active_board_index" in payload and payload["active_board_index"] is not None)
    )
    if should_sync_board and isinstance(new_state.get("active_board_index"), int) and new_state["active_board_index"] != session.active_board_index:
        session.active_board_index = new_state["active_board_index"]
        db.commit()

    await ws_manager.emit(session_id, "screen_state_updated", {"screen_state": new_state})
    return new_state
