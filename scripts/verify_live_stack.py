"""Smoke test verifying live Uvicorn startup and HTTP endpoints."""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
UVICORN = ROOT / "backend" / ".venv" / "bin" / "uvicorn"


def main() -> int:
    proc = subprocess.Popen(
        [str(UVICORN), "app.main:app", "--app-dir", str(ROOT / "backend"), "--host", "127.0.0.1", "--port", "8799"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        base = "http://127.0.0.1:8799"
        for _ in range(30):
            try:
                r = httpx.get(f"{base}/api/health", timeout=1.0)
                if r.status_code == 200:
                    break
            except Exception:
                time.sleep(0.25)
        else:
            print("Backend did not become healthy in time", file=sys.stderr)
            return 1

        for endpoint in (
            "/api/health",
            "/api/dashboard",
            "/api/subjects",
            "/api/audio/devices",
            "/api/settings",
            "/api/settings/providers",
            "/api/settings/diagnostics",
            "/api/documents/pdfs",
            "/api/documents/reports",
        ):
            resp = httpx.get(f"{base}{endpoint}", timeout=3.0)
            assert resp.status_code == 200, f"{endpoint} returned {resp.status_code}"
            print(f"OK {endpoint} -> {resp.status_code}")
        return 0
    finally:
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
