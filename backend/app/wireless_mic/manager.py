from __future__ import annotations

import asyncio
import hmac
import secrets
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

import qrcode
import qrcode.image.svg
from fastapi import WebSocket

from app.audio.pipeline import OverlappingChunkBuffer
from app.utils.logger import get_logger
from app.websocket.manager import ws_manager
from app.wireless_mic.tls import detect_lan_ipv4

logger = get_logger("wireless_mic.manager")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def generate_qr_svg(url: str) -> str:
    factory = qrcode.image.svg.SvgPathImage
    img = qrcode.make(url, image_factory=factory, box_size=10, border=4)
    svg = img.to_string(encoding="unicode")
    # Ensure explicit solid white quiet-zone background for dark-mode phone cameras
    if "<rect" not in svg:
        svg = svg.replace(">", '><rect width="100%" height="100%" fill="#FFFFFF"/>', 1)
    return svg


@dataclass
class PairingSession:
    pairing_id: str
    pairing_token: str
    desktop_secret: str
    short_code: str
    lecture_session_id: str | None
    lecture_title: str
    lan_ip: str
    gateway_port: int
    mobile_url: str
    qr_svg: str
    created_at: datetime
    expires_at: datetime
    last_seen_at: datetime | None = None
    status: str = "waiting"  # waiting | paired | streaming | disconnected | expired | revoked
    mic_active: bool = False
    transport: str = "idle"  # idle | webrtc | ws-fallback
    phone_label: str = ""
    latency_ms: float = 0.0
    packet_loss_pct: float = 0.0
    audio_level: float = 0.0
    connection_quality: str = "disconnected"  # excellent | good | fair | poor | disconnected
    verification_status: str = "no_teacher_speech"
    verification_detail: str = "Waiting for registered teacher speech"
    fallback_chunk_buffer: OverlappingChunkBuffer = field(
        default_factory=lambda: OverlappingChunkBuffer(sample_rate=16000, chunk_sec=10.0, overlap_sec=2.0),
        repr=False,
    )


class WirelessMicManager:
    """
    Manages secure temporary QR-paired smartphone microphone sessions,
    WebRTC signaling relay (Offer/Answer/ICE), live status synchronization,
    and automatic fallback cleanup without exposing desktop secrets or voice embeddings.
    """

    def __init__(self) -> None:
        self._sessions: dict[str, PairingSession] = {}
        self._desktop_sockets: dict[str, WebSocket] = {}
        self._phone_sockets: dict[str, WebSocket] = {}
        self._lock = asyncio.Lock()
        self.gateway_active: bool = False
        self.gateway_protocol: str = "https"
        self.gateway_port: int = 8766
        self.gateway_error: str = ""

    def _compute_quality(self, latency_ms: float, packet_loss_pct: float, connected: bool) -> str:
        if not connected:
            return "disconnected"
        if latency_ms <= 60 and packet_loss_pct <= 1.0:
            return "excellent"
        if latency_ms <= 140 and packet_loss_pct <= 3.0:
            return "good"
        if latency_ms <= 280 and packet_loss_pct <= 7.0:
            return "fair"
        return "poor"

    def _check_expiry(self, p: PairingSession) -> bool:
        if p.status in ("revoked", "expired"):
            return True
        if _utcnow() > p.expires_at and not (p.status in ("paired", "streaming") and p.last_seen_at and _utcnow() - p.last_seen_at < timedelta(minutes=2)):
            p.status = "expired"
            p.connection_quality = "disconnected"
            p.mic_active = False
            return True
        return False

    def create_pairing(
        self,
        lecture_session_id: str | None = None,
        lecture_title: str = "Classroom Microphone Setup",
        ttl_minutes: int = 15,
        gateway_port: int = 8766,
    ) -> PairingSession:
        # Expire older stale waiting pairings cleanly
        for existing in list(self._sessions.values()):
            self._check_expiry(existing)

        pairing_id = uuid.uuid4().hex[:12]
        pairing_token = secrets.token_urlsafe(24)
        desktop_secret = secrets.token_urlsafe(16)
        short_code = str(secrets.randbelow(900000) + 100000)
        lan_ip = detect_lan_ipv4()
        proto = self.gateway_protocol if self.gateway_active else "http"
        port = self.gateway_port if self.gateway_active else gateway_port
        mobile_url = f"{proto}://{lan_ip}:{port}/mobile-mic?pid={pairing_id}&token={pairing_token}"
        qr_svg = generate_qr_svg(mobile_url)
        now = _utcnow()

        sess = PairingSession(
            pairing_id=pairing_id,
            pairing_token=pairing_token,
            desktop_secret=desktop_secret,
            short_code=short_code,
            lecture_session_id=lecture_session_id or None,
            lecture_title=lecture_title or "Classroom Audio Session",
            lan_ip=lan_ip,
            gateway_port=port,
            mobile_url=mobile_url,
            qr_svg=qr_svg,
            created_at=now,
            expires_at=now + timedelta(minutes=max(2, min(120, ttl_minutes))),
        )
        self._sessions[pairing_id] = sess
        logger.info("Created wireless mic pairing %s for LAN %s:%s", pairing_id, lan_ip, port)
        return sess

    def get(self, pairing_id: str) -> PairingSession | None:
        p = self._sessions.get(pairing_id)
        if p:
            self._check_expiry(p)
        return p

    def verify_phone_token(self, pairing_id: str, token: str, lecture_session_id: str | None = None) -> PairingSession | None:
        p = self.get(pairing_id)
        if not p or p.status in ("revoked", "expired"):
            return None
        if not token or not hmac.compare_digest(p.pairing_token, token):
            return None
        if lecture_session_id and p.lecture_session_id and p.lecture_session_id != lecture_session_id:
            return None
        return p

    def verify_desktop_secret(self, pairing_id: str, secret: str) -> PairingSession | None:
        p = self.get(pairing_id)
        if not p or p.status in ("revoked", "expired"):
            return None
        if not secret or not hmac.compare_digest(p.desktop_secret, secret):
            return None
        return p

    def resolve_short_code(self, code: str) -> PairingSession | None:
        clean = (code or "").strip()
        if not clean:
            return None
        for p in list(self._sessions.values()):
            if not self._check_expiry(p) and hmac.compare_digest(p.short_code, clean):
                return p
        return None

    def bind_lecture(self, pairing_id: str, lecture_session_id: str, lecture_title: str = "") -> PairingSession | None:
        p = self.get(pairing_id)
        if not p:
            return None
        p.lecture_session_id = lecture_session_id
        if lecture_title:
            p.lecture_title = lecture_title
        return p

    def authenticate_phone(self, pairing_id: str, token: str, user_agent: str = "") -> PairingSession | None:
        p = self.verify_phone_token(pairing_id, token)
        if not p:
            return None
        if p.status in ("waiting", "disconnected"):
            p.status = "paired"
        p.last_seen_at = _utcnow()
        # Keep short friendly label without leaking excessive device fingerprint
        ua_low = (user_agent or "").lower()
        if "android" in ua_low:
            p.phone_label = "Android Smartphone"
        elif "iphone" in ua_low or "ipad" in ua_low:
            p.phone_label = "Mobile Browser"
        elif user_agent:
            p.phone_label = "Smartphone Browser"
        else:
            p.phone_label = "Connected Phone"
        # Extend active session window cleanly once paired
        p.expires_at = max(p.expires_at, _utcnow() + timedelta(hours=3))
        p.connection_quality = self._compute_quality(p.latency_ms, p.packet_loss_pct, True)
        return p

    def serialize_desktop(self, p: PairingSession) -> dict[str, Any]:
        return {
            "pairing_id": p.pairing_id,
            "pairing_token": p.pairing_token,
            "desktop_secret": p.desktop_secret,
            "short_code": p.short_code,
            "lecture_session_id": p.lecture_session_id,
            "lecture_title": p.lecture_title,
            "lan_ip": p.lan_ip,
            "gateway_port": p.gateway_port,
            "gateway_active": self.gateway_active,
            "gateway_protocol": self.gateway_protocol,
            "gateway_error": self.gateway_error,
            "mobile_url": p.mobile_url,
            "qr_svg": p.qr_svg,
            "status": p.status,
            "phone_connected": p.status in ("paired", "streaming"),
            "mic_active": p.mic_active,
            "transport": p.transport,
            "phone_label": p.phone_label,
            "latency_ms": round(p.latency_ms, 1),
            "packet_loss_pct": round(p.packet_loss_pct, 2),
            "audio_level": round(p.audio_level, 3),
            "connection_quality": p.connection_quality,
            "verification_status": p.verification_status,
            "verification_detail": p.verification_detail,
            "expires_at": p.expires_at.isoformat(),
        }

    def serialize_public(self, p: PairingSession) -> dict[str, Any]:
        """Sanitized pairing state safe for smartphone consumption (no secrets/API keys/embeddings)."""
        return {
            "pairing_id": p.pairing_id,
            "lecture_bound": bool(p.lecture_session_id),
            "lecture_title": p.lecture_title,
            "status": p.status,
            "phone_connected": p.status in ("paired", "streaming"),
            "mic_active": p.mic_active,
            "transport": p.transport,
            "latency_ms": round(p.latency_ms, 1),
            "packet_loss_pct": round(p.packet_loss_pct, 2),
            "audio_level": round(p.audio_level, 3),
            "connection_quality": p.connection_quality,
            "verification_status": p.verification_status,
            "verification_detail": p.verification_detail,
            "expires_at": p.expires_at.isoformat(),
        }

    async def register_socket(self, pairing_id: str, role: str, ws: WebSocket) -> None:
        async with self._lock:
            if role == "desktop":
                old = self._desktop_sockets.get(pairing_id)
                self._desktop_sockets[pairing_id] = ws
            else:
                old = self._phone_sockets.get(pairing_id)
                self._phone_sockets[pairing_id] = ws
        if old and old is not ws:
            try:
                await old.close(code=1000)
            except Exception:
                pass
        p = self.get(pairing_id)
        if p and role == "phone":
            p.status = "paired"
            p.last_seen_at = _utcnow()
            p.connection_quality = self._compute_quality(p.latency_ms, p.packet_loss_pct, True)
            await self.broadcast_status(pairing_id)

    async def unregister_socket(self, pairing_id: str, role: str, ws: WebSocket) -> None:
        changed = False
        async with self._lock:
            target = self._desktop_sockets if role == "desktop" else self._phone_sockets
            if target.get(pairing_id) is ws:
                target.pop(pairing_id, None)
                changed = True
        p = self.get(pairing_id)
        if changed and role == "phone" and p and p.status != "revoked":
            p.status = "disconnected"
            p.mic_active = False
            p.connection_quality = "disconnected"
            p.audio_level = 0.0
            await self.broadcast_status(pairing_id)

    async def send_to_peer(self, pairing_id: str, target_role: str, message: dict[str, Any]) -> bool:
        async with self._lock:
            ws = (
                self._desktop_sockets.get(pairing_id)
                if target_role == "desktop"
                else self._phone_sockets.get(pairing_id)
            )
        if not ws:
            return False
        try:
            await ws.send_json(message)
            return True
        except Exception:
            return False

    async def broadcast_status(self, pairing_id: str) -> None:
        p = self.get(pairing_id)
        if not p:
            return
        pub = self.serialize_public(p)
        desk = self.serialize_desktop(p)
        await self.send_to_peer(pairing_id, "phone", {"type": "status_update", "state": pub})
        await self.send_to_peer(pairing_id, "desktop", {"type": "status_update", "state": desk})
        if p.lecture_session_id:
            await ws_manager.emit(p.lecture_session_id, "wireless_mic_status", pub)

    async def disconnect_phone(self, pairing_id: str, revoke: bool = False) -> PairingSession | None:
        p = self.get(pairing_id)
        if not p:
            return None
        async with self._lock:
            phone_ws = self._phone_sockets.pop(pairing_id, None)
        if phone_ws:
            try:
                await phone_ws.send_json({"type": "disconnected_by_teacher"})
                await phone_ws.close(code=1000)
            except Exception:
                pass
        p.status = "revoked" if revoke else "disconnected"
        p.mic_active = False
        p.audio_level = 0.0
        p.transport = "idle"
        p.connection_quality = "disconnected"
        await self.broadcast_status(pairing_id)
        return p


wireless_mic_manager = WirelessMicManager()
