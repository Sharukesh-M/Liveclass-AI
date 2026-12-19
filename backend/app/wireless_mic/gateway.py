from __future__ import annotations

import asyncio
from contextlib import suppress

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.wireless_mic_router import public_router
from app.config import get_settings
from app.utils.logger import get_logger
from app.wireless_mic.manager import wireless_mic_manager
from app.wireless_mic.tls import detect_lan_ipv4, ensure_lan_tls_cert

logger = get_logger("wireless_mic.gateway")


def build_mobile_gateway_app() -> FastAPI:
    """
    Isolated LAN ASGI sub-app exposing ONLY the smartphone microphone interface,
    token authentication, and pairing-scoped signaling/fallback WebSocket.
    Never exposes settings, API keys, textbooks, or lecture history endpoints on the LAN.
    """
    gw = FastAPI(title="LIVECLASS AI Mobile Microphone Gateway", docs_url=None, redoc_url=None)
    gw.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )
    gw.include_router(public_router)
    return gw


class WirelessMicGatewayRunner:
    def __init__(self) -> None:
        self._server: uvicorn.Server | None = None
        self._task: asyncio.Task | None = None

    async def _serve_guarded(self, server: uvicorn.Server) -> None:
        try:
            await server.serve()
        except SystemExit as exc:
            raise RuntimeError(f"Gateway server exited with code {exc.code}") from exc

    async def start(self) -> None:
        settings = get_settings()
        if not settings.wireless_mic_gateway_enabled:
            wireless_mic_manager.gateway_active = False
            wireless_mic_manager.gateway_error = "Gateway disabled in settings."
            return

        port = int(settings.wireless_mic_port)
        wireless_mic_manager.gateway_port = port
        try:
            lan_ip = detect_lan_ipv4()
            cert_path, key_path = ensure_lan_tls_cert(
                settings.resolved_storage_dir / "security",
                lan_ip=lan_ip,
            )
            config = uvicorn.Config(
                build_mobile_gateway_app(),
                host="0.0.0.0",
                port=port,
                ssl_certfile=str(cert_path),
                ssl_keyfile=str(key_path),
                log_level="warning",
                access_log=False,
            )
            self._server = uvicorn.Server(config)
            self._server.install_signal_handlers = lambda: None  # Managed cleanly by parent app lifespan
            self._task = asyncio.create_task(self._serve_guarded(self._server))
            # Give socket bind a brief moment to report startup success or conflict
            await asyncio.sleep(0.25)
            if self._task.done():
                exc = None
                with suppress(BaseException):
                    exc = self._task.exception()
                self._task = None
                self._server = None
                raise RuntimeError(str(exc) if exc else f"Gateway could not bind port {port}.")
            wireless_mic_manager.gateway_active = True
            wireless_mic_manager.gateway_protocol = "https"
            wireless_mic_manager.gateway_error = ""
            logger.info("Wireless Mic LAN HTTPS Gateway listening at https://%s:%s", lan_ip, port)
        except BaseException as exc:
            if isinstance(exc, KeyboardInterrupt):
                raise
            self._server = None
            self._task = None
            wireless_mic_manager.gateway_active = False
            wireless_mic_manager.gateway_error = str(exc)
            logger.warning("Wireless Mic LAN HTTPS Gateway failed to start on port %s: %s", port, exc)

    async def stop(self) -> None:
        if self._server:
            self._server.should_exit = True
        if self._task:
            try:
                await asyncio.wait_for(self._task, timeout=2.0)
            except BaseException as exc:
                if isinstance(exc, KeyboardInterrupt):
                    raise
                self._task.cancel()
                with suppress(BaseException):
                    await self._task
        self._server = None
        self._task = None
        wireless_mic_manager.gateway_active = False


gateway_runner = WirelessMicGatewayRunner()
