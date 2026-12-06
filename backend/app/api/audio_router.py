from __future__ import annotations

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
from app.speaker.verifier import extract_voice_embedding, verify_teacher_speaker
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
    duration = len(samples_16k) / 16000.0
    if duration < 1.5:
        raise HTTPException(status_code=400, detail="Please record at least 2 seconds of clear speech.")

    cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    embedding = extract_voice_embedding(cleaned, 16000)

    voice_dir = get_settings().resolved_storage_dir / "voice_profiles"
    voice_dir.mkdir(parents=True, exist_ok=True)

    profile = SpeakerProfile(
        teacher_name=teacher_name.strip(),
        consent_given=True,
        consent_timestamp=datetime.now(timezone.utc),
        embedding_model="spectral-mfcc-v1",
        embedding_vector=embedding,
        sample_duration_sec=round(duration, 2),
        sample_path="",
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
    samples, sr = decode_wav_bytes(raw)
    samples_16k = resample_audio(samples, sr, 16000)
    cleaned = suppress_noise(samples_16k, 16000, enabled=True)
    res = verify_teacher_speaker(cleaned, profile.embedding_vector, threshold, True, 16000)
    return {
        "speaker_label": res.speaker_label,
        "confidence": res.confidence,
        "is_uncertain": res.is_uncertain,
        "model_used": res.model_used,
    }
