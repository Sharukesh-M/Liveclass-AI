from __future__ import annotations

from datetime import datetime, timezone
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
    GeneratedContent,
    LectureReport,
    LectureSession,
    SpeakerProfile,
    Subject,
    TranscriptSegment,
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
from app.stt.whisper_engine import deduplicate_overlap_transcript, stt_engine
from app.websocket.manager import ws_manager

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
        "ai_provider": s.ai_provider,
        "ai_model": s.ai_model,
        "language": s.language,
        "status": s.status,
        "layout_frozen": s.layout_frozen,
        "teacher_voice_filtering": s.teacher_voice_filtering,
        "voice_confidence_threshold": s.voice_confidence_threshold,
        "noise_suppression_enabled": s.noise_suppression_enabled,
        "ocr_enabled": s.ocr_enabled,
        "allow_general_llm_fallback": s.allow_general_llm_fallback,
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
        status=req.status,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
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
        "ai_provider",
        "ai_model",
    }
    for k, v in payload.items():
        if k in allowed:
            setattr(session, k, v)

    if payload.get("status") == "completed":
        session.end_time = datetime.now().strftime("%H:%M")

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
    elif "layout_frozen" in payload:
        await ws_manager.emit(
            session.id,
            "layout_updated",
            {"canonical_document": canonical, "layout_frozen": session.layout_frozen},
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

    raw = await file.read()
    try:
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV chunk: {exc}") from exc

    samples_16k = resample_audio(samples, sr, 16000)
    cleaned = suppress_noise(samples_16k, 16000, enabled=session.noise_suppression_enabled)
    metrics = detect_voice_activity(cleaned, 16000)

    profile = (
        db.query(SpeakerProfile).filter(SpeakerProfile.id == session.speaker_profile_id).first()
        if session.speaker_profile_id
        else None
    )
    speaker_res = verify_teacher_speaker(
        cleaned,
        profile.embedding_vector if profile else None,
        confidence_threshold=session.voice_confidence_threshold,
        filtering_enabled=session.teacher_voice_filtering,
        sample_rate=16000,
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
            speaker_label=speaker_res.speaker_label,
            speaker_confidence=speaker_res.confidence,
            file_path="",
        )
    )
    session.actual_duration_sec = max(session.actual_duration_sec, int(round(end_sec)))
    db.commit()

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
        },
    )

    if not metrics.has_speech:
        return {"processed": True, "has_speech": False, "stt_available": stt_engine.status()["installed"]}

    if speaker_res.speaker_label == "teacher":
        await ws_manager.emit(
            session.id,
            "teacher_speech_detected",
            {"confidence": speaker_res.confidence, "start_sec": start_sec, "end_sec": end_sec},
        )
    elif speaker_res.is_uncertain:
        await ws_manager.emit(
            session.id,
            "speaker_uncertain",
            {
                "speaker_label": speaker_res.speaker_label,
                "confidence": speaker_res.confidence,
                "start_sec": start_sec,
                "end_sec": end_sec,
            },
        )

    stt_res = stt_engine.transcribe(cleaned, 16000, language=session.language)
    if not stt_res.available:
        return {
            "processed": True,
            "has_speech": True,
            "stt_available": False,
            "stt_message": stt_res.message,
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
        return {"processed": True, "has_speech": True, "stt_available": True, "deduplicated_empty": True}

    seg = TranscriptSegment(
        session_id=session.id,
        chunk_index=chunk_index,
        start_sec=start_sec,
        end_sec=end_sec,
        original_text=deduped,
        speaker_label=speaker_res.speaker_label,
        speaker_confidence=speaker_res.confidence,
        is_uncertain=speaker_res.is_uncertain,
        language=stt_res.language,
    )
    db.add(seg)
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
    if speaker_res.speaker_label == "teacher":
        should_run, window_text = should_trigger_generation(session.id, deduped)
        if should_run:
            generated = await process_transcript_window(db, session, window_text, end_sec)

    return {
        "processed": True,
        "has_speech": True,
        "stt_available": True,
        "segment": seg_payload,
        "generated": generated,
    }


@router.post("/{session_id}/transcript")
async def ingest_transcript_text(
    session_id: str,
    req: TranscriptIngestRequest,
    db: Session = Depends(get_db),
):
    session = db.query(LectureSession).filter(LectureSession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Lecture session not found.")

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
        should_run, window_text = should_trigger_generation(session.id, deduped)
        if should_run:
            generated = await process_transcript_window(db, session, window_text, req.end_sec)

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
        recent = (
            db.query(TranscriptSegment)
            .filter(TranscriptSegment.session_id == session_id)
            .order_by(TranscriptSegment.chunk_index.desc())
            .limit(4)
            .all()
        )
        window = " ".join((t.corrected_text or t.original_text) for t in reversed(recent)).strip()

    if not window:
        raise HTTPException(status_code=400, detail="No verified teacher transcript available yet.")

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
