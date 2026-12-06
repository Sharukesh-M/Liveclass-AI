from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

from app.utils.logger import get_logger

logger = get_logger("websocket")


class ConnectionManager:
    """Manages session-scoped WebSocket connections and deduplicated event broadcasts."""

    def __init__(self):
        self._connections: dict[str, set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, session_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections.setdefault(session_id, set()).add(websocket)
        logger.info("WebSocket connected for session=%s", session_id)

    async def disconnect(self, session_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            conns = self._connections.get(session_id)
            if conns and websocket in conns:
                conns.remove(websocket)
            if conns is not None and len(conns) == 0:
                self._connections.pop(session_id, None)
        logger.info("WebSocket disconnected for session=%s", session_id)

    async def emit(
        self,
        session_id: str,
        event_type: str,
        payload: dict[str, Any],
        event_id: str | None = None,
    ) -> dict[str, Any]:
        envelope = {
            "event_id": event_id or uuid.uuid4().hex,
            "event_type": event_type,
            "session_id": session_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        }
        async with self._lock:
            targets = list(self._connections.get(session_id, set())) + list(
                self._connections.get("global", set())
            )
        dead: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(envelope)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    for conns in self._connections.values():
                        conns.discard(ws)
        return envelope


ws_manager = ConnectionManager()
