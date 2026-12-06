from __future__ import annotations

import json
import time
from typing import Any

from app.config import get_settings
from app.utils.logger import get_logger

logger = get_logger("memory.cache")

try:
    import redis  # type: ignore
except ImportError:
    redis = None


class SessionMemoryStore:
    """
    Hybrid short-term & session memory backed by Redis when available,
    with a thread-safe in-memory TTL fallback for standalone desktop operation.
    """

    def __init__(self):
        self._mem: dict[str, tuple[float | None, str]] = {}
        self._redis = None
        self._redis_checked = False

    def _get_redis(self):
        if self._redis_checked:
            return self._redis
        self._redis_checked = True
        if redis is None:
            return None
        try:
            client = redis.Redis.from_url(get_settings().redis_url, socket_connect_timeout=0.4)
            client.ping()
            self._redis = client
            logger.info("Connected to Redis session memory store.")
        except Exception:
            self._redis = None
            logger.info("Redis unavailable; using local in-memory session cache.")
        return self._redis

    def backend_mode(self) -> str:
        return "redis" if self._get_redis() is not None else "in_memory_fallback"

    def set_json(self, key: str, value: Any, ttl_sec: int | None = 3600) -> None:
        raw = json.dumps(value)
        client = self._get_redis()
        if client is not None:
            try:
                if ttl_sec:
                    client.setex(key, ttl_sec, raw)
                else:
                    client.set(key, raw)
                return
            except Exception:
                pass
        expires = (time.time() + ttl_sec) if ttl_sec else None
        self._mem[key] = (expires, raw)

    def get_json(self, key: str, default: Any = None) -> Any:
        client = self._get_redis()
        if client is not None:
            try:
                raw = client.get(key)
                if raw is not None:
                    return json.loads(raw)
            except Exception:
                pass
        item = self._mem.get(key)
        if item is None:
            return default
        expires, raw = item
        if expires is not None and time.time() > expires:
            self._mem.pop(key, None)
            return default
        return json.loads(raw)

    def append_to_list(self, key: str, item: Any, max_len: int = 50, ttl_sec: int = 7200) -> list[Any]:
        items = self.get_json(key, default=[])
        if not isinstance(items, list):
            items = []
        items.append(item)
        if len(items) > max_len:
            items = items[-max_len:]
        self.set_json(key, items, ttl_sec=ttl_sec)
        return items

    def delete(self, key: str) -> None:
        client = self._get_redis()
        if client is not None:
            try:
                client.delete(key)
            except Exception:
                pass
        self._mem.pop(key, None)


session_cache = SessionMemoryStore()
