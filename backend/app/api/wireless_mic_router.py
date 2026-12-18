from __future__ import annotations

import base64
from datetime import datetime, timezone
from typing import Any

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.lectures_router import process_lecture_audio_samples
from app.audio.pipeline import resample_audio
from app.config import get_settings
from app.database.models import LectureSession
from app.database.session import get_db, get_session_factory
from app.utils.logger import get_logger
from app.wireless_mic.manager import wireless_mic_manager
from app.wireless_mic.mobile_ui import render_mobile_mic_html

logger = get_logger("api.wireless_mic")

# Desktop-only pairing & control endpoints (kept on 127.0.0.1 in production)
desktop_router = APIRouter(prefix="/api/wireless-mic", tags=["wireless-mic"])

# LAN-accessible phone interface & authenticated pairing endpoints
public_router = APIRouter(tags=["wireless-mic-public"])


class CreatePairingRequest(BaseModel):
    lecture_session_id: str | None = None
    lecture_title: str = ""
    ttl_minutes: int = Field(default=15, ge=2, le=120)


class BindLectureRequest(BaseModel):
    lecture_session_id: str
    lecture_title: str = ""


class AuthenticatePhoneRequest(BaseModel):
    token: str = Field(..., min_length=8)


class PairByCodeRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=6)


class TelemetryReportRequest(BaseModel):
    latency_ms: float | None = None
    packet_loss_pct: float | None = None
    audio_level: float | None = None
    transport: str | None = None
    mic_active: bool | None = None
    verification_status: str | None = None
    verification_detail: str | None = None


@desktop_router.post("/pairings")
def create_wireless_pairing(req: CreatePairingRequest, db: Session = Depends(get_db)):
    title = req.lecture_title.strip()
    if req.lecture_session_id:
        lec = db.query(LectureSession).filter(LectureSession.id == req.lecture_session_id).first()
        if not lec:
            raise HTTPException(status_code=404, detail="Lecture session not found.")
        if not title:
            title = lec.title
    settings = get_settings()
    sess = wireless_mic_manager.create_pairing(
        lecture_session_id=req.lecture_session_id,
        lecture_title=title or "Classroom Microphone Setup",
        ttl_minutes=req.ttl_minutes,
        gateway_port=settings.wireless_mic_port,
    )
    return wireless_mic_manager.serialize_desktop(sess)


@desktop_router.get("/pairings/{pairing_id}")
def get_wireless_pairing_status(pairing_id: str):
    sess = wireless_mic_manager.get(pairing_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Pairing session not found.")
    return wireless_mic_manager.serialize_desktop(sess)


@desktop_router.post("/pairings/{pairing_id}/bind-lecture")
async def bind_pairing_to_lecture(pairing_id: str, req: BindLectureRequest, db: Session = Depends(get_db)):
    lec = db.query(LectureSession).filter(LectureSession.id == req.lecture_session_id).first()
    if not lec:
        raise HTTPException(status_code=404, detail="Lecture session not found.")
    sess = wireless_mic_manager.bind_lecture(pairing_id, lec.id, req.lecture_title or lec.title)
    if not sess:
        raise HTTPException(status_code=404, detail="Pairing session not found or expired.")
    lec.wireless_pairing_id = pairing_id
    lec.audio_source_mode = "wireless_phone"
    db.commit()
    await wireless_mic_manager.broadcast_status(pairing_id)
    return wireless_mic_manager.serialize_desktop(sess)


@desktop_router.post("/pairings/{pairing_id}/disconnect")
async def disconnect_wireless_phone(pairing_id: str, revoke: bool = False):
    sess = await wireless_mic_manager.disconnect_phone(pairing_id, revoke=revoke)
    if not sess:
        raise HTTPException(status_code=404, detail="Pairing session not found.")
    return wireless_mic_manager.serialize_desktop(sess)


@desktop_router.post("/pairings/{pairing_id}/telemetry")
async def update_desktop_telemetry(pairing_id: str, req: TelemetryReportRequest):
    sess = wireless_mic_manager.get(pairing_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Pairing session not found.")
    if req.latency_ms is not None:
        sess.latency_ms = max(0.0, float(req.latency_ms))
    if req.packet_loss_pct is not None:
        sess.packet_loss_pct = max(0.0, min(100.0, float(req.packet_loss_pct)))
    if req.audio_level is not None:
        sess.audio_level = max(0.0, min(1.0, float(req.audio_level)))
    if req.transport:
        sess.transport = req.transport
    if req.mic_active is not None:
        sess.mic_active = req.mic_active
        if sess.status in ("paired", "streaming"):
            sess.status = "streaming" if req.mic_active else "paired"
    if req.verification_status:
        sess.verification_status = req.verification_status
    if req.verification_detail is not None:
        sess.verification_detail = req.verification_detail
    sess.connection_quality = wireless_mic_manager._compute_quality(
        sess.latency_ms,
        sess.packet_loss_pct,
        sess.status in ("paired", "streaming"),
    )
    await wireless_mic_manager.broadcast_status(pairing_id)
    return wireless_mic_manager.serialize_desktop(sess)


@public_router.get("/", response_class=HTMLResponse)
def serve_mobile_code_portal():
    """Short landing URL (`https://<LAN_IP>:8766`) so teachers can connect with a 6-digit code in Chrome."""
    return HTMLResponse(
        content="""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <title>LIVECLASS AI — Wireless Microphone Connect</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:linear-gradient(180deg,#FFF,#FFF0F5);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1E232F;}
    .box{width:100%;max-width:390px;background:#fff;border:1.5px solid #F4C2C2;border-radius:24px;padding:24px;box-shadow:0 12px 30px rgba(183,110,121,.12);text-align:center;}
    h1{font-size:19px;margin:0 0 8px;color:#1E232F;}
    p{font-size:13px;color:#525866;margin:0 0 18px;}
    input{width:100%;font-size:28px;letter-spacing:.3em;text-align:center;font-weight:800;padding:14px;border-radius:16px;border:1.5px solid #F4C2C2;margin-bottom:14px;color:#1E232F;}
    button{width:100%;padding:16px;border:none;border-radius:16px;background:#B76E79;color:#fff;font-size:16px;font-weight:700;cursor:pointer;}
    .err{color:#991B1B;font-size:12px;margin-top:10px;display:none;}
  </style>
</head>
<body>
  <div class="box">
    <div style="font-weight:800;color:#B76E79;font-size:14px;margin-bottom:8px;">LIVECLASS AI</div>
    <h1>Enter 6-Digit Pairing Code</h1>
    <p>Type the temporary 6-digit code displayed on your classroom laptop.</p>
    <form id="f">
      <input id="code" type="tel" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required />
      <button type="submit">Connect Wireless Microphone</button>
    </form>
    <div id="err" class="err"></div>
  </div>
  <script>
    document.getElementById("f").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("err");
      err.style.display = "none";
      const code = document.getElementById("code").value.trim();
      try {
        const res = await fetch("/api/wireless-mic/public/pair-code", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({ code })
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          err.textContent = d.detail || "Invalid or expired pairing code.";
          err.style.display = "block";
          return;
        }
        const data = await res.json();
        location.href = "/mobile-mic?pid=" + encodeURIComponent(data.pairing_id) + "&token=" + encodeURIComponent(data.pairing_token);
      } catch (_) {
        err.textContent = "Cannot reach classroom laptop on Wi-Fi.";
        err.style.display = "block";
      }
    });
  </script>
</body>
</html>"""
    )


@public_router.post("/api/wireless-mic/public/pair-code")
def exchange_pairing_code(req: PairByCodeRequest):
    sess = wireless_mic_manager.resolve_short_code(req.code)
    if not sess:
        raise HTTPException(status_code=401, detail="Invalid or expired 6-digit pairing code.")
    return {"pairing_id": sess.pairing_id, "pairing_token": sess.pairing_token}


@public_router.get("/mobile-mic", response_class=HTMLResponse)
def serve_mobile_mic_page(pid: str = Query(""), token: str = Query("")):
    sess = wireless_mic_manager.verify_phone_token(pid, token)
    if not sess:
        return HTMLResponse(
            content=(
                "<!doctype html><html><body style='font-family:sans-serif;padding:32px;text-align:center;"
                "background:#FFF0F5;color:#1E232F;'>"
                "<h2 style='color:#B76E79;'>LIVECLASS AI — Pairing Session Unavailable</h2>"
                "<p>This wireless microphone pairing link has expired, been disconnected, or is invalid.</p>"
                "<p>Please generate a fresh QR code from LIVECLASS AI on the classroom laptop.</p>"
                "</body></html>"
            ),
            status_code=403,
        )
    return HTMLResponse(content=render_mobile_mic_html(sess.pairing_id, token, sess.lecture_title))


@public_router.post("/api/wireless-mic/public/{pairing_id}/authenticate")
async def authenticate_mobile_phone(
    pairing_id: str,
    req: AuthenticatePhoneRequest,
    request: Request,
):
    ua = request.headers.get("user-agent", "")
    sess = wireless_mic_manager.authenticate_phone(pairing_id, req.token, user_agent=ua)
    if not sess:
        raise HTTPException(
            status_code=401,
            detail="Invalid, expired, or revoked wireless pairing token.",
        )
    await wireless_mic_manager.broadcast_status(pairing_id)
    return wireless_mic_manager.serialize_public(sess)


@public_router.get("/api/wireless-mic/public/{pairing_id}/status")
def get_public_pairing_status(pairing_id: str, token: str = Query("")):
    sess = wireless_mic_manager.verify_phone_token(pairing_id, token)
    if not sess:
        raise HTTPException(status_code=401, detail="Invalid or expired pairing token.")
    return wireless_mic_manager.serialize_public(sess)


@public_router.websocket("/ws/wireless-mic/{pairing_id}")
async def wireless_mic_websocket(
    websocket: WebSocket,
    pairing_id: str,
    role: str = Query("phone"),
    token: str = Query(""),
    secret: str = Query(""),
):
    if role == "desktop":
        sess = wireless_mic_manager.verify_desktop_secret(pairing_id, secret)
    else:
        role = "phone"
        sess = wireless_mic_manager.verify_phone_token(pairing_id, token)

    if not sess:
        await websocket.close(code=4001)
        return

    await websocket.accept()
    await wireless_mic_manager.register_socket(pairing_id, role, websocket)

    try:
        while True:
            msg: dict[str, Any] = await websocket.receive_json()
            mtype = str(msg.get("type") or "")
            p = wireless_mic_manager.get(pairing_id)
            if not p or p.status in ("revoked", "expired"):
                await websocket.close(code=4001)
                break

            p.last_seen_at = datetime.now(timezone.utc)

            if mtype == "ping":
                if role == "phone":
                    lat = float(msg.get("client_latency_ms") or 0.0)
                    if lat > 0:
                        p.latency_ms = lat
                    if "mic_active" in msg:
                        p.mic_active = bool(msg["mic_active"])
                    p.connection_quality = wireless_mic_manager._compute_quality(
                        p.latency_ms, p.packet_loss_pct, True
                    )
                await websocket.send_json({"type": "pong", "ts": p.last_seen_at.isoformat()})
                await wireless_mic_manager.broadcast_status(pairing_id)

            elif mtype in ("offer", "answer", "ice_candidate"):
                target_role = "desktop" if role == "phone" else "phone"
                await wireless_mic_manager.send_to_peer(pairing_id, target_role, msg)

            elif mtype == "mic_state" and role == "phone":
                p.mic_active = bool(msg.get("mic_active"))
                if msg.get("transport"):
                    p.transport = str(msg["transport"])
                p.status = "streaming" if p.mic_active else "paired"
                p.connection_quality = wireless_mic_manager._compute_quality(
                    p.latency_ms, p.packet_loss_pct, True
                )
                await wireless_mic_manager.broadcast_status(pairing_id)

            elif mtype == "audio_level" and role == "phone":
                p.audio_level = max(0.0, min(1.0, float(msg.get("level") or 0.0)))
                await wireless_mic_manager.send_to_peer(
                    pairing_id,
                    "desktop",
                    {"type": "audio_level", "level": p.audio_level},
                )

            elif mtype == "pcm16_frame" and role == "phone":
                # Fallback path when router blocks UDP WebRTC ICE: decode into 10s overlapping buffer
                # and process identically through VAD -> Registered Teacher Verification -> STT.
                raw_b64 = str(msg.get("data_b64") or "")
                sr = int(msg.get("sr") or 16000)
                if raw_b64:
                    try:
                        pcm_bytes = base64.b64decode(raw_b64)
                        samples = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
                        samples_16k = resample_audio(samples, sr, 16000)
                        p.transport = "ws-fallback"
                        p.mic_active = True
                        p.status = "streaming"
                        chunks = p.fallback_chunk_buffer.push(samples_16k)
                        if chunks and p.lecture_session_id:
                            db = get_session_factory()()
                            try:
                                lec = (
                                    db.query(LectureSession)
                                    .filter(LectureSession.id == p.lecture_session_id)
                                    .first()
                                )
                                if lec and lec.status == "live":
                                    for c_idx, s_sec, e_sec, c_samples in chunks:
                                        await process_lecture_audio_samples(
                                            db, lec, c_samples, c_idx, s_sec, e_sec
                                        )
                            finally:
                                db.close()
                    except Exception as exc:
                        logger.warning("Wireless fallback PCM decode error: %s", exc)

    except WebSocketDisconnect:
        await wireless_mic_manager.unregister_socket(pairing_id, role, websocket)
    except Exception:
        await wireless_mic_manager.unregister_socket(pairing_id, role, websocket)
