# Windows Backend Standalone Bundling Script (PyInstaller)
# Run on Windows x64 inside backend/.venv before running `npm run package:win`

$ErrorActionPreference = "Stop"
Write-Host "Building standalone liveclass-backend.exe for Windows..."

if (-not (Test-Path "backend\.venv\Scripts\python.exe")) {
    python -m venv backend\.venv
}

backend\.venv\Scripts\pip install --upgrade pip
backend\.venv\Scripts\pip install -r backend\requirements.txt pyinstaller

backend\.venv\Scripts\pyinstaller `
    --noconfirm `
    --onedir `
    --name liveclass-backend `
    --distpath desktop\build\backend_dist `
    --workpath desktop\build\pyinstaller_work `
    --specpath desktop\build `
    --hidden-import uvicorn.logging `
    --hidden-import uvicorn.loops.auto `
    --hidden-import uvicorn.protocols.http.auto `
    --hidden-import uvicorn.protocols.websockets.auto `
    --hidden-import uvicorn.lifespan.on `
    backend\app\main.py

Write-Host "Standalone backend built at desktop\build\backend_dist\liveclass-backend\liveclass-backend.exe"
