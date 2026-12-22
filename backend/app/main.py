from __future__ import annotations

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api.audio_router import router as audio_router
from app.api.classes_router import router as classes_router
from app.api.dashboard_router import router as dashboard_router
from app.api.documents_router import router as documents_router
from app.api.lectures_router import router as lectures_router
from app.api.sapcg_router import router as sapcg_router
from app.api.settings_router import router as settings_router
from app.api.subjects_router import router as subjects_router
from app.api.wireless_mic_router import (
    desktop_router as wireless_desktop_router,
    public_router as wireless_public_router,
)
from app.config import get_settings
from app.database.bootstrap import seed_defaults
from app.database.session import check_db_health, get_session_factory, init_db
from app.utils.logger import configure_logging, get_logger
from app.websocket.manager import ws_manager
from app.wireless_mic.gateway import gateway_runner

settings = get_settings()
configure_logging(settings.log_level)
logger = get_logger("main")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.resolved_storage_dir
    init_db()
    db = get_session_factory()()
    try:
        seed_defaults(db)
    finally:
        db.close()
    logger.info("LIVECLASS AI backend started successfully.")
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        await gateway_runner.start()
    yield
    await gateway_runner.stop()
    logger.info("LIVECLASS AI backend shutting down.")


app = FastAPI(
    title="LIVECLASS AI Backend",
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(dashboard_router)
app.include_router(classes_router)
app.include_router(subjects_router)
app.include_router(audio_router)
app.include_router(lectures_router)
app.include_router(sapcg_router)
app.include_router(documents_router)
app.include_router(settings_router)
app.include_router(wireless_desktop_router)
app.include_router(wireless_public_router)


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.app_version,
        "database": check_db_health(),
    }


@app.websocket("/ws/lecture/{session_id}")
async def lecture_websocket(websocket: WebSocket, session_id: str):
    await ws_manager.connect(session_id, websocket)
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"event_type": "pong", "session_id": session_id})
    except WebSocketDisconnect:
        await ws_manager.disconnect(session_id, websocket)
    except Exception:
        await ws_manager.disconnect(session_id, websocket)
