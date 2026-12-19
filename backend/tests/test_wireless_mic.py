from __future__ import annotations

import asyncio
import base64
import json
import socket
from datetime import timedelta
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
from fastapi.testclient import TestClient

from app.audio.pipeline import encode_wav_bytes
from app.config import get_settings
from app.database.session import reset_engine
from app.llm.provider_manager import LLMCallResult
from app.main import app
from app.stt.whisper_engine import STTResult
from app.wireless_mic.gateway import WirelessMicGatewayRunner, build_mobile_gateway_app
from app.wireless_mic.manager import wireless_mic_manager
from app.wireless_mic.tls import ensure_lan_tls_cert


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


def _to_pcm16_b64(samples: np.ndarray) -> str:
    clipped = np.clip(samples, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype(np.int16)
    return base64.b64encode(pcm.tobytes()).decode("ascii")


def test_tls_cert_generation_and_isolated_lan_gateway(tmp_path: Path):
    cert_path, key_path = ensure_lan_tls_cert(tmp_path / "sec", lan_ip="192.168.1.44")
    assert cert_path.exists()
    assert key_path.exists()

    # Isolated LAN gateway must expose ONLY mobile mic routes, never desktop settings/lectures
    gw_client = TestClient(build_mobile_gateway_app())
    assert gw_client.get("/api/settings").status_code == 404
    assert gw_client.get("/api/lectures").status_code == 404


def test_wireless_phone_pairing_webrtc_signaling_and_teacher_gate(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test_wmic.db'}")
    get_settings.cache_clear()


def test_gateway_degrades_gracefully_when_port_already_in_use(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    # Bind an ephemeral port first so gateway startup hits address-in-use SystemExit(3)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("0.0.0.0", 0))
        occupied.listen(1)
        busy_port = occupied.getsockname()[1]
        monkeypatch.setenv("WIRELESS_MIC_PORT", str(busy_port))
        get_settings.cache_clear()

        async def _exercise():
            runner = WirelessMicGatewayRunner()
            await runner.start()
            assert wireless_mic_manager.gateway_active is False
            assert wireless_mic_manager.gateway_error != ""
            await runner.stop()

        asyncio.run(_exercise())

    get_settings.cache_clear()
    reset_engine()
    wireless_mic_manager._sessions.clear()

    sr = 16000
    teacher_samples = _voice_wave(145.0, 3.5, 0.25, (1.0, 0.7, 0.3, 0.1), sr)
    student_samples = _voice_wave(265.0, 3.5, 0.65, (0.3, 1.0, 0.8, 0.4), sr)
    teacher_wav = encode_wav_bytes(teacher_samples, sr)

    with TestClient(app) as client:
        # 1. Enroll registered teacher voice profile
        enroll = client.post(
            "/api/audio/voice-profiles/enroll",
            data={"teacher_name": "Prof. Nair", "consent_given": "true"},
            files={"file": ("teacher.wav", teacher_wav, "audio/wav")},
        )
        assert enroll.status_code == 200
        profile_id = enroll.json()["id"]

        # 2. Create live lecture configured for wireless phone microphone
        lec = client.post(
            "/api/lectures",
            json={
                "teacher_name": "Prof. Nair",
                "title": "Wireless Audio & Networking",
                "audio_source_mode": "wireless_phone",
                "speaker_profile_id": profile_id,
                "teacher_voice_filtering": True,
                "voice_confidence_threshold": 0.62,
                "status": "live",
            },
        )
        assert lec.status_code == 200
        session_id = lec.json()["session"]["id"]

        # 3. Create temporary QR pairing session
        pair_resp = client.post(
            "/api/wireless-mic/pairings",
            json={"lecture_session_id": session_id, "ttl_minutes": 10},
        )
        assert pair_resp.status_code == 200
        pair = pair_resp.json()
        pid = pair["pairing_id"]
        token = pair["pairing_token"]
        secret = pair["desktop_secret"]
        short_code = pair["short_code"]
        assert "<svg" in pair["qr_svg"]
        assert "/mobile-mic?pid=" in pair["mobile_url"]
        assert len(short_code) == 6 and short_code.isdigit()

        # Root portal & 6-digit pairing code exchange
        assert client.get("/").status_code == 200
        code_ok = client.post("/api/wireless-mic/public/pair-code", json={"code": short_code})
        assert code_ok.status_code == 200
        assert code_ok.json()["pairing_id"] == pid
        assert client.post("/api/wireless-mic/public/pair-code", json={"code": "000000"}).status_code == 401

        # Invalid token must fail authentication and mobile UI
        assert (
            client.post(f"/api/wireless-mic/public/{pid}/authenticate", json={"token": "bad-token-123"}).status_code
            == 401
        )
        assert client.get(f"/mobile-mic?pid={pid}&token=bad-token-123").status_code == 403

        # Valid mobile HTML renders one-handed phone microphone UI without desktop secrets
        html_resp = client.get(f"/mobile-mic?pid={pid}&token={token}")
        assert html_resp.status_code == 200
        assert "LIVECLASS AI" in html_resp.text
        assert "Start Microphone" in html_resp.text
        assert "RTCPeerConnection" in html_resp.text
        assert secret not in html_resp.text

        # Authenticate phone and bind pairing to lecture
        auth_resp = client.post(
            f"/api/wireless-mic/public/{pid}/authenticate",
            json={"token": token},
            headers={"User-Agent": "Mozilla/5.0 (Linux; Android 14)"},
        )
        assert auth_resp.status_code == 200
        assert auth_resp.json()["phone_connected"] is True
        bind_resp = client.post(
            f"/api/wireless-mic/pairings/{pid}/bind-lecture",
            json={"lecture_session_id": session_id},
        )
        assert bind_resp.status_code == 200

        # 4. WebRTC Signaling relay (Desktop <-> Android Phone over WebSockets) + PCM fallback speaker gate
        stt_mock = MagicMock(
            return_value=STTResult(
                text="Packet switching routes independent data packets dynamically across network links.",
                language="en",
                engine="faster-whisper",
                available=True,
            )
        )
        llm_mock = AsyncMock(
            return_value=LLMCallResult(
                ok=True,
                provider_used="ollama",
                model_used="llama3.2",
                raw_text=json.dumps(
                    {
                        "topic": "Computer Networks",
                        "subtopic": "Packet Switching",
                        "title": "Packet Switching Architecture",
                        "content_type": "explanation",
                        "priority": 8,
                        "explanation": "Data is segmented into packets routed independently.",
                        "bullet_points": ["Dynamic routing", "Statistical multiplexing"],
                        "source_type": "teacher_explanation",
                        "confidence": 0.9,
                    }
                ),
            )
        )

        with (
            patch("app.api.lectures_router.stt_engine.transcribe", stt_mock),
            patch("app.llm.provider_manager.llm_manager.generate_raw", new=llm_mock),
        ):
            with (
                client.websocket_connect(f"/ws/wireless-mic/{pid}?role=desktop&secret={secret}") as desk_ws,
                client.websocket_connect(f"/ws/wireless-mic/{pid}?role=phone&token={token}") as phone_ws,
            ):
                # Phone sends WebRTC SDP offer -> Desktop receives offer -> Desktop replies answer
                phone_ws.send_json({"type": "offer", "sdp": {"type": "offer", "sdp": "v=0-offer"}})
                got_offer = None
                for _ in range(5):
                    m = desk_ws.receive_json()
                    if m.get("type") == "offer":
                        got_offer = m
                        break
                assert got_offer is not None and got_offer["sdp"]["sdp"] == "v=0-offer"

                desk_ws.send_json({"type": "answer", "sdp": {"type": "answer", "sdp": "v=0-answer"}})
                got_answer = None
                for _ in range(5):
                    m = phone_ws.receive_json()
                    if m.get("type") == "answer":
                        got_answer = m
                        break
                assert got_answer is not None and got_answer["sdp"]["sdp"] == "v=0-answer"

                # Simulate 10.5s of loud STUDENT speech over wireless link -> MUST NOT call STT!
                student_10s = np.tile(student_samples, 3)[: sr * 10 + 1600]
                phone_ws.send_json(
                    {"type": "pcm16_frame", "sr": sr, "data_b64": _to_pcm16_b64(student_10s)}
                )
                phone_ws.send_json({"type": "ping", "client_latency_ms": 28, "mic_active": True})
                for _ in range(4):
                    m = phone_ws.receive_json()
                    if m.get("type") == "pong":
                        break
                assert stt_mock.call_count == 0

                # Flush buffer reset cleanly then stream 10.5s of registered TEACHER speech -> MUST verify & transcribe!
                p_obj = wireless_mic_manager.get(pid)
                assert p_obj is not None
                p_obj.fallback_chunk_buffer.flush()
                teacher_10s = np.tile(teacher_samples, 3)[: sr * 10 + 1600]
                phone_ws.send_json(
                    {"type": "pcm16_frame", "sr": sr, "data_b64": _to_pcm16_b64(teacher_10s)}
                )
                phone_ws.send_json({"type": "ping", "client_latency_ms": 24, "mic_active": True})
                for _ in range(6):
                    m = phone_ws.receive_json()
                    if m.get("type") == "pong":
                        break
                assert stt_mock.call_count == 1

        # Verify only verified teacher speech entered transcript (student rejected cleanly)
        detail = client.get(f"/api/lectures/{session_id}").json()
        assert len(detail["transcripts"]) == 1
        assert detail["transcripts"][0]["speaker_label"] == "teacher"

        # 5. Disconnect phone & switch cleanly back to laptop mic without stopping lecture!
        disc = client.post(f"/api/wireless-mic/pairings/{pid}/disconnect")
        assert disc.status_code == 200
        assert disc.json()["phone_connected"] is False

        sw = client.patch(
            f"/api/lectures/{session_id}/state",
            json={"audio_source_mode": "laptop"},
        )
        assert sw.status_code == 200
        assert sw.json()["session"]["audio_source_mode"] == "laptop"
        assert sw.json()["session"]["status"] == "live"

        # 6. Expired pairing token is rejected cleanly
        p_obj = wireless_mic_manager.get(pid)
        assert p_obj is not None
        p_obj.expires_at = p_obj.created_at - timedelta(minutes=1)
        p_obj.last_seen_at = p_obj.created_at - timedelta(minutes=10)
        assert client.post(f"/api/wireless-mic/public/{pid}/authenticate", json={"token": token}).status_code == 401

    get_settings.cache_clear()


def test_gateway_degrades_gracefully_when_port_already_in_use(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "storage"))
    # Bind an ephemeral port first so gateway startup hits address-in-use SystemExit(3)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("0.0.0.0", 0))
        occupied.listen(1)
        busy_port = occupied.getsockname()[1]
        monkeypatch.setenv("WIRELESS_MIC_PORT", str(busy_port))
        get_settings.cache_clear()

        async def _exercise():
            runner = WirelessMicGatewayRunner()
            await runner.start()
            assert wireless_mic_manager.gateway_active is False
            assert wireless_mic_manager.gateway_error != ""
            await runner.stop()

        asyncio.run(_exercise())

    get_settings.cache_clear()
