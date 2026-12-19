from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
import pymupdf
from fastapi.testclient import TestClient
from PIL import Image as PILImage

from app.audio.pipeline import encode_wav_bytes, suppress_noise
from app.config import get_settings
from app.database.session import reset_engine
from app.llm.provider_manager import LLMCallResult
from app.main import app
from app.speaker.verifier import (
    extract_voice_embedding,
    validate_enrollment_audio,
    verify_teacher_speaker,
)
from app.stt.whisper_engine import STTResult


def _voice_wave(
    f0: float,
    dur: float = 4.0,
    amp: float = 0.25,
    formants: tuple[float, ...] = (1.0, 0.7, 0.3, 0.1),
    sr: int = 16000,
) -> np.ndarray:
    t = np.linspace(0, dur, int(sr * dur), endpoint=False)
    envelope = 0.65 + 0.35 * np.sin(2 * np.pi * 2.8 * t)
    sig = np.zeros_like(t)
    for k, gain in enumerate(formants, start=1):
        sig += gain * np.sin(2 * np.pi * (f0 * k + 1.5 * np.sin(2 * np.pi * 4.0 * t)) * t)
    return (amp * envelope * sig / sum(formants)).astype(np.float32)


def test_speaker_verification_all_classroom_scenarios():
    sr = 16000
    rng = np.random.default_rng(12)

    teacher_ref = suppress_noise(_voice_wave(145.0, 4.0, 0.25, (1.0, 0.7, 0.3, 0.1), sr), sr, True)
    quality = validate_enrollment_audio(teacher_ref, sr)
    assert quality["valid"] is True
    assert quality["voiced_duration_sec"] >= 1.5
    teacher_vec = extract_voice_embedding(teacher_ref, sr)

    # 1. Registered teacher speaking alone
    res_teacher = verify_teacher_speaker(teacher_ref, teacher_vec, 0.62, True, sr)
    assert res_teacher.speaker_label == "teacher"
    assert res_teacher.is_uncertain is False
    assert res_teacher.status_code == "registered_teacher_verified"

    # 2. Student speaking alone (even 2.5x louder / closer to microphone)
    student_loud = suppress_noise(_voice_wave(265.0, 4.0, 0.65, (0.3, 1.0, 0.8, 0.4), sr), sr, True)
    res_student = verify_teacher_speaker(student_loud, teacher_vec, 0.62, True, sr)
    assert res_student.speaker_label == "other"
    assert res_student.is_uncertain is True
    assert res_student.status_code == "unregistered_voice_ignored"

    # 3. Background multi-speaker conversation
    bg_convo = suppress_noise(
        _voice_wave(250.0, 4.0, 0.24, (0.4, 0.9, 0.6, 0.3), sr)
        + _voice_wave(310.0, 4.0, 0.22, (0.2, 0.7, 0.9, 0.5), sr),
        sr,
        True,
    )
    res_bg = verify_teacher_speaker(bg_convo, teacher_vec, 0.62, True, sr)
    assert res_bg.speaker_label != "teacher"
    assert res_bg.is_uncertain is True

    # 4. Teacher and student speaking simultaneously (simultaneous overlap must not be accepted blindly)
    overlap = suppress_noise(
        _voice_wave(145.0, 4.0, 0.25, (1.0, 0.7, 0.3, 0.1), sr)
        + _voice_wave(265.0, 4.0, 0.28, (0.3, 1.0, 0.8, 0.4), sr),
        sr,
        True,
    )
    res_overlap = verify_teacher_speaker(overlap, teacher_vec, 0.62, True, sr)
    assert res_overlap.speaker_label != "teacher"
    assert res_overlap.is_uncertain is True

    # 5. Different microphone distances (far quiet vs close loud same teacher)
    teacher_far = suppress_noise(_voice_wave(145.0, 4.0, 0.05, (1.0, 0.7, 0.3, 0.1), sr), sr, True)
    res_far = verify_teacher_speaker(teacher_far, teacher_vec, 0.62, True, sr)
    assert res_far.speaker_label == "teacher"

    # 6. Moderate classroom background noise + sparse conversational cadence inside 10s chunk
    noisy_teacher = suppress_noise(
        _voice_wave(145.0, 4.0, 0.25, (1.0, 0.7, 0.3, 0.1), sr)
        + 0.018 * rng.standard_normal(sr * 4).astype(np.float32),
        sr,
        True,
    )
    res_noisy = verify_teacher_speaker(noisy_teacher, teacher_vec, 0.62, True, sr)
    assert res_noisy.speaker_label == "teacher"

    # Sparse utterance (2s speech + 0.5s consonant burst + 7.5s room silence inside 10s chunk)
    fricative_burst = (0.04 * rng.standard_normal(int(sr * 0.5))).astype(np.float32)
    sparse_10s = np.concatenate(
        [
            np.zeros(sr * 3, dtype=np.float32),
            _voice_wave(145.0, 2.0, 0.25, (1.0, 0.7, 0.3, 0.1), sr),
            fricative_burst,
            np.zeros(int(sr * 4.5), dtype=np.float32),
        ]
    )
    res_sparse = verify_teacher_speaker(suppress_noise(sparse_10s, sr, True), teacher_vec, 0.62, True, sr)
    assert res_sparse.speaker_label == "teacher"

    # 7. High confidence threshold turning borderline match into uncertain
    res_borderline = verify_teacher_speaker(overlap, teacher_vec, 0.90, True, sr)
    assert res_borderline.speaker_label != "teacher"
    assert res_borderline.is_uncertain is True

    # 8. Missing or invalid teacher enrollment
    res_missing = verify_teacher_speaker(teacher_ref, None, 0.62, True, sr)
    assert res_missing.speaker_label == "uncertain"
    assert res_missing.status_code == "verification_unavailable"
    assert res_missing.is_uncertain is True

    silent = np.zeros(sr * 3, dtype=np.float32)
    assert validate_enrollment_audio(silent, sr)["valid"] is False


def test_audio_pipeline_blocks_unregistered_and_exports_separate_visualizations(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_vf_viz.db'}")
    get_settings.cache_clear()
    reset_engine()

    sr = 16000
    teacher_wav = encode_wav_bytes(_voice_wave(145.0, 3.5, 0.25, (1.0, 0.7, 0.3, 0.1), sr), sr)
    student_wav = encode_wav_bytes(_voice_wave(265.0, 3.5, 0.65, (0.3, 1.0, 0.8, 0.4), sr), sr)

    with TestClient(app) as client:
        # Reject poor/silent enrollment
        silent_wav = encode_wav_bytes(np.zeros(sr * 2, dtype=np.float32), sr)
        bad_enroll = client.post(
            "/api/audio/voice-profiles/enroll",
            data={"teacher_name": "Prof. Sen", "consent_given": "true"},
            files={"file": ("silent.wav", silent_wav, "audio/wav")},
        )
        assert bad_enroll.status_code == 400

        # Valid enrollment + re-enrollment (no raw audio files written)
        enroll = client.post(
            "/api/audio/voice-profiles/enroll",
            data={"teacher_name": "Prof. Sen", "consent_given": "true"},
            files={"file": ("teacher.wav", teacher_wav, "audio/wav")},
        )
        assert enroll.status_code == 200
        profile_id = enroll.json()["id"]
        assert enroll.json()["voiced_duration_sec"] >= 1.5

        reenroll = client.put(
            f"/api/audio/voice-profiles/{profile_id}",
            data={"teacher_name": "Prof. Sen", "consent_given": "true"},
            files={"file": ("teacher_update.wav", teacher_wav, "audio/wav")},
        )
        assert reenroll.status_code == 200

        # Pre-lecture Voice Verification Test endpoint (/api/audio/verify-sample)
        v_teacher = client.post(
            "/api/audio/verify-sample",
            data={"profile_id": profile_id, "threshold": "0.62"},
            files={"file": ("teacher_test.wav", teacher_wav, "audio/wav")},
        )
        assert v_teacher.status_code == 200
        assert v_teacher.json()["teacher_detected"] is True
        assert v_teacher.json()["ptavo_status"] == "Teacher detected"

        v_student = client.post(
            "/api/audio/verify-sample",
            data={"profile_id": profile_id, "threshold": "0.62"},
            files={"file": ("student_test.wav", student_wav, "audio/wav")},
        )
        assert v_student.status_code == 200
        assert v_student.json()["teacher_detected"] is False
        assert v_student.json()["ptavo_status"] in ("Teacher not detected", "Uncertain speaker")

        # Create lecture WITHOUT profile -> missing enrollment must block automatic STT
        lec_no_prof = client.post(
            "/api/lectures",
            json={
                "teacher_name": "Prof. Sen",
                "title": "Unenrolled Verification Check",
                "teacher_voice_filtering": True,
                "status": "live",
            },
        )
        assert lec_no_prof.status_code == 200
        no_prof_id = lec_no_prof.json()["session"]["id"]

        stt_mock = MagicMock(
            return_value=STTResult(
                text=(
                    "Natural language processing is defined as the computational analysis of human language "
                    "across syntax, semantics, and real-world discourse."
                ),
                language="en",
                engine="faster-whisper",
                available=True,
            )
        )
        with patch("app.api.lectures_router.stt_engine.transcribe", stt_mock):
            chunk_unavail = client.post(
                f"/api/lectures/{no_prof_id}/audio-chunk",
                data={"chunk_index": 0, "start_sec": 0.0, "end_sec": 10.0},
                files={"file": ("chunk.wav", teacher_wav, "audio/wav")},
            )
            assert chunk_unavail.status_code == 200
            assert chunk_unavail.json()["ignored"] is True
            assert chunk_unavail.json()["verification_status"] == "verification_unavailable"
            assert stt_mock.call_count == 0

        # Create lecture WITH enrolled teacher profile
        lec_resp = client.post(
            "/api/lectures",
            json={
                "teacher_name": "Prof. Sen",
                "title": "NLP Concepts Lecture",
                "speaker_profile_id": profile_id,
                "teacher_voice_filtering": True,
                "voice_confidence_threshold": 0.62,
                "status": "live",
            },
        )
        assert lec_resp.status_code == 200
        session_id = lec_resp.json()["session"]["id"]

        mock_boards_json = [
            json.dumps(
                {
                    "topic": "Definition of NLP",
                    "subtopic": "Foundations",
                    "title": "Natural Language Processing Definition",
                    "content_type": "definition",
                    "priority": 8,
                    "explanation": "NLP enables computational understanding and generation of human language.",
                    "definitions": [{"term": "NLP", "definition": "Subfield of AI focused on human language."}],
                    "bullet_points": ["Syntax parsing", "Semantic understanding"],
                    "source_type": "teacher_explanation",
                    "confidence": 0.92,
                }
            ),
            json.dumps(
                {
                    "topic": "NLP Architecture",
                    "subtopic": "Pipeline Stages",
                    "title": "Transformer Encoder Architecture",
                    "content_type": "architecture",
                    "priority": 8,
                    "explanation": "Multi-head self-attention layers encode contextual token embeddings.",
                    "visualization": {
                        "engine": "mermaid",
                        "diagram_type": "flowchart",
                        "title": "Transformer Flow",
                        "code": "flowchart LR\n  A[Tokens] --> B[Attention]\n  B --> C[Representation]",
                    },
                    "source_type": "teacher_explanation",
                    "confidence": 0.90,
                }
            ),
        ]

        with (
            patch("app.api.lectures_router.stt_engine.transcribe", stt_mock),
            patch(
                "app.llm.provider_manager.llm_manager.generate_raw",
                new=AsyncMock(
                    side_effect=[
                        LLMCallResult(True, "ollama", "llama3.2", raw_text=mock_boards_json[0]),
                        LLMCallResult(True, "ollama", "llama3.2", raw_text=mock_boards_json[1]),
                    ]
                ),
            ),
        ):
            # A. Student loud audio must be ignored cleanly WITHOUT calling STT
            stu_chunk = client.post(
                f"/api/lectures/{session_id}/audio-chunk",
                data={"chunk_index": 0, "start_sec": 0.0, "end_sec": 10.0},
                files={"file": ("student.wav", student_wav, "audio/wav")},
            )
            assert stu_chunk.status_code == 200
            assert stu_chunk.json()["ignored"] is True
            assert stu_chunk.json()["verification_status"] == "unregistered_voice_ignored"
            assert stu_chunk.json()["speaker"]["label"] == "other"
            assert stt_mock.call_count == 0

            # B. Registered teacher audio passes verification and enters STT + AI pipeline
            tch_chunk = client.post(
                f"/api/lectures/{session_id}/audio-chunk",
                data={"chunk_index": 1, "start_sec": 8.0, "end_sec": 18.0},
                files={"file": ("teacher.wav", teacher_wav, "audio/wav")},
            )
            assert tch_chunk.status_code == 200
            assert stt_mock.call_count == 1
            assert tch_chunk.json()["segment"]["speaker_label"] == "teacher"

            # Add second topic board cleanly (strong 'architecture' cue + >=14 words)
            t2 = client.post(
                f"/api/lectures/{session_id}/transcript",
                json={
                    "text": (
                        "Next let us examine the transformer architecture pipeline where multi-head "
                        "self-attention layers and feed-forward modules process contextual embeddings."
                    ),
                    "start_sec": 20.0,
                    "end_sec": 30.0,
                    "speaker_label": "teacher",
                    "speaker_confidence": 0.96,
                    "trigger_ai": True,
                },
            )
            assert t2.status_code == 200

        # Verify only verified teacher transcript entered database (student audio excluded)
        detail = client.get(f"/api/lectures/{session_id}").json()
        assert len(detail["transcripts"]) == 2
        assert all(t["speaker_label"] == "teacher" for t in detail["transcripts"])
        assert len(detail["canonical_document"]["sections"]) == 2

        # Verify board switching state persistence
        sw = client.patch(
            f"/api/lectures/{session_id}/state",
            json={"active_board_index": 1},
        )
        assert sw.status_code == 200
        assert sw.json()["session"]["active_board_index"] == 1
        assert sw.json()["canonical_document"]["screen_state"]["active_board_index"] == 1

        # Existing Lecture Review PDF still works cleanly
        review_resp = client.post(f"/api/documents/lectures/{session_id}/generate-pdf", json={})
        assert review_resp.status_code == 200
        assert Path(review_resp.json()["file_path"]).exists()

        # Separate Visualization Landscape PDF (with dummy 160x90 PNG board snapshot)
        img_buf = io.BytesIO()
        PILImage.new("RGB", (320, 180), color=(255, 240, 245)).save(img_buf, format="PNG")
        sample_data_url = "data:image/png;base64," + base64.b64encode(img_buf.getvalue()).decode("ascii")

        viz_resp = client.post(
            f"/api/documents/lectures/{session_id}/export-visualizations-pdf",
            json={
                "boards": [
                    {"title": "Natural Language Processing Definition", "topic": "Definition of NLP", "png_data_url": sample_data_url},
                    {"title": "Transformer Encoder Architecture", "topic": "NLP Architecture", "png_data_url": sample_data_url},
                ]
            },
        )
        assert viz_resp.status_code == 200
        viz_meta = viz_resp.json()
        assert viz_meta["doc_kind"] == "visualizations"
        assert viz_meta["page_count"] == 2

        with pymupdf.open(viz_meta["file_path"]) as vdoc:
            assert len(vdoc) == 2
            # Landscape orientation verified (width > height)
            rect0 = vdoc[0].rect
            assert rect0.width > rect0.height
            assert "Definition" in vdoc[0].get_text()
            assert "Architecture" in vdoc[1].get_text()

        # Also verify fallback Landscape Visualization PDF generation without pre-rendered board PNGs
        viz_fallback = client.post(f"/api/documents/lectures/{session_id}/export-visualizations-pdf", json={})
        assert viz_fallback.status_code == 200
        assert viz_fallback.json()["page_count"] == 2

    get_settings.cache_clear()
