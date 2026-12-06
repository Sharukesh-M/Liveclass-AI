from __future__ import annotations

import numpy as np

from app.audio.pipeline import (
    OverlappingChunkBuffer,
    decode_wav_bytes,
    detect_voice_activity,
    encode_wav_bytes,
    resample_audio,
    suppress_noise,
)
from app.speaker.verifier import extract_voice_embedding, verify_teacher_speaker
from app.stt.whisper_engine import deduplicate_overlap_transcript


def _make_speech_like_signal(freq: float, duration_sec: float = 3.0, sr: int = 16000) -> np.ndarray:
    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False)
    envelope = 0.5 + 0.5 * np.sin(2 * np.pi * 2.5 * t)
    sig = 0.25 * envelope * (
        np.sin(2 * np.pi * freq * t)
        + 0.45 * np.sin(2 * np.pi * (freq * 2.1) * t)
        + 0.25 * np.sin(2 * np.pi * (freq * 3.3) * t)
    )
    return sig.astype(np.float32)


def test_wav_encode_decode_and_resample():
    sig = _make_speech_like_signal(220.0, 1.0, 16000)
    wav = encode_wav_bytes(sig, 16000)
    decoded, sr = decode_wav_bytes(wav)
    assert sr == 16000
    assert len(decoded) == len(sig)
    resampled = resample_audio(decoded, 16000, 8000)
    assert len(resampled) == 8000


def test_noise_suppression_and_vad():
    rng = np.random.default_rng(42)
    silence_noise = (0.001 * rng.standard_normal(16000 * 2)).astype(np.float32)
    vad_quiet = detect_voice_activity(silence_noise, 16000)
    assert vad_quiet.has_speech is False

    speech = _make_speech_like_signal(190.0, 2.0, 16000) + (0.005 * rng.standard_normal(16000 * 2)).astype(np.float32)
    cleaned = suppress_noise(speech, 16000, enabled=True)
    vad_speech = detect_voice_activity(cleaned, 16000)
    assert vad_speech.has_speech is True
    assert vad_speech.snr_db > 5.0


def test_overlapping_chunk_buffer_timestamps():
    buf = OverlappingChunkBuffer(sample_rate=16000, chunk_sec=10.0, overlap_sec=2.0)
    sig = _make_speech_like_signal(200.0, 19.0, 16000)
    chunks = buf.push(sig)
    assert len(chunks) == 2
    assert chunks[0][0] == 0
    assert chunks[0][1] == 0.0 and chunks[0][2] == 10.0
    assert chunks[1][0] == 1
    assert chunks[1][1] == 8.0 and chunks[1][2] == 18.0
    tail = buf.flush()
    assert tail is not None
    assert tail[1] == 16.0


def test_speaker_embedding_and_teacher_verification():
    teacher_sample = _make_speech_like_signal(165.0, 3.0, 16000)
    enrolled_vec = extract_voice_embedding(teacher_sample, 16000)
    assert len(enrolled_vec) == 40

    # Same speaker should match with high confidence
    same_probe = _make_speech_like_signal(165.0, 2.5, 16000)
    res_same = verify_teacher_speaker(same_probe, enrolled_vec, confidence_threshold=0.62, filtering_enabled=True)
    assert res_same.speaker_label == "teacher"
    assert res_same.is_uncertain is False

    # Filtering disabled passes through
    res_disabled = verify_teacher_speaker(same_probe, None, filtering_enabled=False)
    assert res_disabled.speaker_label == "teacher"


def test_transcript_overlap_deduplication():
    prev = "Deadlock occurs when four Coffman conditions hold simultaneously in the system"
    curr = "conditions hold simultaneously in the system and circular wait closes the cycle."
    deduped = deduplicate_overlap_transcript(prev, curr)
    assert deduped == "and circular wait closes the cycle."
