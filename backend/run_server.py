from __future__ import annotations

import uvicorn

from app.config import get_settings
from app.main import app


if __name__ == "__main__":
    settings = get_settings()
    uvicorn.run(
        app,
        host=settings.app_host or "127.0.0.1",
        port=int(settings.app_port or 8765),
        log_level="info",
    )
