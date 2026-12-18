from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.audio.pipeline import (
    decode_wav_bytes,
    detect_voice_activity,
    list_audio_input_devices,
    resample_audio,
    suppress_noise,
)
from app.config import get_settings
from app.database.models import SpeakerProfile
from app.database.session import get_db
from app.speaker.verifier import (
    extract_voice_embedding_with_model,
    validate_enrollment_audio,
    verify_teacher_speaker,
)
from app.stt.whisper_engine import stt_engine
from app.utils.logger import get_logger

logger = get_logger("api.audio")

router = APIRouter(prefix="/api/audio", tags=["audio"])


@router.get("/devices")
def get_audio_devices():
    return {
        "devices": list_audio_input_devices(),
        "stt": stt_engine.status(),
    }


@router.post("/test-microphone")
async def test_microphone_sample(file: UploadFile = File(...)):
    raw = await file.read()
    if len(raw) > get_settings().max_audio_chunk_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio test sample too large.")
    try:
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV audio payload: {exc}") from exc

    samples_16k = resample_audio(samples, sr, 16000)
    cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    metrics = detect_voice_activity(cleaned, 16000)
    return {
        "rms_level": metrics.rms_level,
        "noise_floor": metrics.noise_floor,
        "snr_db": metrics.snr_db,
        "vad_speech_ratio": metrics.vad_speech_ratio,
        "has_speech": metrics.has_speech,
        "duration_sec": metrics.duration_sec,
    }


@router.get("/voice-profiles")
def list_voice_profiles(db: Session = Depends(get_db)):
    profiles = db.query(SpeakerProfile).order_by(SpeakerProfile.created_at.desc()).all()
    return [
        {
            "id": p.id,
            "teacher_name": p.teacher_name,
            "consent_given": p.consent_given,
            "consent_timestamp": p.consent_timestamp.isoformat() if p.consent_timestamp else None,
            "embedding_model": p.embedding_model,
            "sample_duration_sec": p.sample_duration_sec,
            "enrollment_snr_db": p.enrollment_snr_db,
            "voiced_duration_sec": p.voiced_duration_sec,
            "quality_score": p.quality_score,
            "created_at": p.created_at.isoformat() if p.created_at else "",
        }
        for p in profiles
    ]


@router.post("/voice-profiles/enroll")
async def enroll_teacher_voice(
    teacher_name: str = Form(...),
    consent_given: bool = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    if not consent_given:
        raise HTTPException(
            status_code=400,
            detail="Explicit teacher consent is required before creating a voice profile.",
        )

    raw = await file.read()
    try:
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV audio sample: {exc}") from exc

    samples_16k = resample_audio(samples, sr, 16000)
    cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    quality = validate_enrollment_audio(cleaned, 16000)
    if not quality["valid"]:
        raise HTTPException(status_code=400, detail=str(quality["reason"]))

    emb_model, embedding = await asyncio.to_thread(extract_voice_embedding_with_model, cleaned, 16000)

    profile = SpeakerProfile(
        teacher_name=teacher_name.strip(),
        consent_given=True,
        consent_timestamp=datetime.now(timezone.utc),
        embedding_model=emb_model,
        embedding_vector=embedding,
        sample_duration_sec=float(quality["duration_sec"]),
        enrollment_snr_db=float(quality["snr_db"]),
        voiced_duration_sec=float(quality["voiced_duration_sec"]),
        quality_score=float(quality["quality_score"]),
        sample_path="",  # Never retain unnecessary raw audio recordings
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)

    return {
        "id": profile.id,
        "teacher_name": profile.teacher_name,
        "consent_given": profile.consent_given,
        "embedding_model": profile.embedding_model,
        "sample_duration_sec": profile.sample_duration_sec,
        "enrollment_snr_db": profile.enrollment_snr_db,
        "voiced_duration_sec": profile.voiced_duration_sec,
        "quality_score": profile.quality_score,
    }


@router.put("/voice-profiles/{profile_id}")
async def reenroll_teacher_voice(
    profile_id: str,
    consent_given: bool = Form(True),
    teacher_name: str | None = Form(None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    profile = db.query(SpeakerProfile).filter(SpeakerProfile.id == profile_id).first()
    if not profile:
        raise HTTPException(status_code=404, detail="Voice profile not found.")
    if not consent_given:
        raise HTTPException(status_code=400, detail="Explicit teacher consent is required for voice re-enrollment.")

    raw = await file.read()
    try:
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV audio sample: {exc}") from exc

    samples_16k = resample_audio(samples, sr, 16000)
    cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    quality = validate_enrollment_audio(cleaned, 16000)
    if not quality["valid"]:
        raise HTTPException(status_code=400, detail=str(quality["reason"]))

    emb_model, embedding = await asyncio.to_thread(extract_voice_embedding_with_model, cleaned, 16000)
    if teacher_name and teacher_name.strip():
        profile.teacher_name = teacher_name.strip()
    profile.consent_given = True
    profile.consent_timestamp = datetime.now(timezone.utc)
    profile.embedding_model = emb_model
    profile.embedding_vector = embedding
    profile.sample_duration_sec = float(quality["duration_sec"])
    profile.enrollment_snr_db = float(quality["snr_db"])
    profile.voiced_duration_sec = float(quality["voiced_duration_sec"])
    profile.quality_score = float(quality["quality_score"])
    profile.sample_path = ""
    db.commit()
    db.refresh(profile)

    return {
        "id": profile.id,
        "teacher_name": profile.teacher_name,
        "consent_given": profile.consent_given,
        "embedding_model": profile.embedding_model,
        "sample_duration_sec": profile.sample_duration_sec,
        "enrollment_snr_db": profile.enrollment_snr_db,
        "voiced_duration_sec": profile.voiced_duration_sec,
        "quality_score": profile.quality_score,
    }


@router.delete("/voice-profiles/{profile_id}")
def delete_voice_profile(profile_id: str, db: Session = Depends(get_db)):
    profile = db.query(SpeakerProfile).filter(SpeakerProfile.id == profile_id).first()
    if not profile:
        raise HTTPException(status_code=404, detail="Voice profile not found.")
    if profile.sample_path:
        try:
            Path(profile.sample_path).unlink(missing_ok=True)
        except OSError:
            pass
    db.delete(profile)
    db.commit()
    return {"deleted": True, "profile_id": profile_id}


@router.post("/verify-sample")
async def verify_voice_sample(
    profile_id: str = Form(...),
    threshold: float = Form(0.62),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    profile = db.query(SpeakerProfile).filter(SpeakerProfile.id == profile_id).first()
    if not profile:
        raise HTTPException(status_code=404, detail="Voice profile not found.")
    raw = await file.read()
    try:
        samples, sr = decode_wav_bytes(raw)
        samples_16k = resample_audio(samples, sr, 16000)
        cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    except Exception as exc:
        return {
            "speaker_label": "uncertain",
            "confidence": 0.0,
            "is_uncertain": True,
            "model_used": "audio_decode_error",
            "status_code": "audio_processing_error",
            "ptavo_status": "Audio processing error",
            "teacher_detected": False,
            "has_speech": False,
            "snr_db": 0.0,
            "speech_probability": 0.0,
            "recommended_threshold": threshold,
            "reason": f"Could not decode audio test sample: {exc}",
            "overlap_suspected": False,
        }

    vad = await asyncio.to_thread(detect_voice_activity, cleaned, 16000)
    res = await asyncio.to_thread(verify_teacher_speaker, cleaned, profile.embedding_vector, threshold, True, 16000)

    if not vad.has_speech:
        ptavo_status = "Teacher not detected"
    elif res.speaker_label == "teacher" and not res.is_uncertain:
        ptavo_status = "Teacher detected"
    elif res.speaker_label == "uncertain" or res.overlap_suspected:
        ptavo_status = "Uncertain speaker"
    else:
        ptavo_status = "Teacher not detected"

    recommended_threshold = threshold
    if res.speaker_label == "uncertain" and res.confidence >= 0.48 and not res.overlap_suspected:
        recommended_threshold = round(max(0.50, res.confidence - 0.04), 2)

    return {
        "speaker_label": res.speaker_label,
        "confidence": res.confidence,
        "is_uncertain": res.is_uncertain,
        "model_used": res.model_used,
        "status_code": res.status_code,
        "ptavo_status": ptavo_status,
        "teacher_detected": bool(res.speaker_label == "teacher" and not res.is_uncertain),
        "has_speech": vad.has_speech,
        "snr_db": vad.snr_db,
        "speech_probability": vad.speech_probability,
        "vad_backend": vad.vad_backend,
        "recommended_threshold": recommended_threshold,
        "reason": res.reason,
        "overlap_suspected": res.overlap_suspected,
    }
