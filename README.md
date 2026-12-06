# LIVECLASS AI

**An Intelligent, Real-Time, Syllabus-Aware Smart Classroom Desktop Application**

LIVECLASS AI captures authorized classroom lecture audio, prioritizes the teacher's voice, transcribes speech, grounds concepts in uploaded syllabus and textbook PDFs using Hybrid RAG, generates structured educational notes with mathematical formulas and validated diagrams, and projects them onto a classroom board via an **Intelligent Dynamic Layout Engine (IDLE)** — followed by automatic Academic PDF and Institutional Report generation.

---

## Architecture Overview

```
LIVECLASS-AI/
├── desktop/                 # Electron + React + TypeScript + Vite + Tailwind + Framer Motion
│   ├── electron/            # Main process, preload IPC, multi-display ProjectorDisplayManager
│   └── src/
│       ├── components/      # Design system UI, KaTeX FormulaRenderer, Mermaid/Graphviz DiagramRenderer
│       ├── layouts/idle/    # Deterministic Intelligent Dynamic Layout Engine (10 templates + composer)
│       ├── pages/           # All 10 desktop views (Dashboard, New Lecture, Live Classroom, etc.)
│       ├── projector/       # Isolated distraction-free Classroom Projector Board
│       ├── hooks/           # WebSocket client + 10s overlapping WAV recorder
│       └── services/        # Typed REST API client
├── backend/                 # Python + FastAPI + WebSockets + SQLAlchemy + Pydantic + ReportLab
│   ├── app/
│   │   ├── api/             # REST routers (subjects, audio, lectures, documents, settings, dashboard)
│   │   ├── audio/           # Noise suppression, VAD, 10s overlapping chunk buffer
│   │   ├── speaker/         # Consent-based teacher voice enrollment & verification
│   │   ├── stt/             # Faster-Whisper integration & chunk boundary deduplication
│   │   ├── rag/             # PyMuPDF extraction + Hybrid BM25 / Vector RAG + Reranking
│   │   ├── llm/             # Unified LLM Manager (Ollama, Gemini, Groq) + JSON validation/repair
│   │   ├── prompts/         # Modular system/role/safety/formatting prompts
│   │   ├── lecture/         # Topic continuity, 4-level memory, canonical LectureDocument builder
│   │   ├── diagrams/        # Mermaid & Graphviz DOT validators
│   │   ├── pdf/             # ReportLab Academic Lecture PDF generator
│   │   ├── reports/         # Institutional Lecture Report (PDF + CSV + ERP webhook)
│   │   ├── ocr/             # Optional frame-diff slide OCR (OpenCV + PaddleOCR)
│   │   ├── database/        # SQLAlchemy 2.0 models (SQLite local default / PostgreSQL ready)
│   │   └── security/        # Fernet API key vault, secret redaction logs, upload validation
│   └── tests/               # Pytest unit & end-to-end tests
├── storage/                 # Textbooks, sessions, generated PDFs, reports, backups, models
├── scripts/                 # Dev runner & Windows PyInstaller backend bundler
└── docs/                    # Feature status & architecture documentation
```

---

## Prerequisites

- **Node.js** 20+ and **npm** 10+
- **Python** 3.11–3.13
- **Optional Local Services / Models**:
  - **Ollama** (`http://127.0.0.1:11434`) for offline LLM generation (`ollama pull llama3.2`)
  - **PostgreSQL 15+** (optional; embedded SQLite works automatically with zero setup)
  - **Redis** (optional; in-memory TTL cache fallback works automatically)
  - **Optional ML extras** (`backend/requirements-ml.txt`): `faster-whisper`, `chromadb`, `sentence-transformers`, `paddleocr`, `silero-vad`, `speechbrain` (requires ~2–4 GB disk space when downloading models)

---

## Installation & Setup

### 1. Environment Configuration
```bash
cp .env.example .env
```
Do **not** commit `.env`. API keys (Gemini, Groq, ERP tokens) can also be entered directly inside **Settings → AI Providers**, where they are Fernet-encrypted locally.

### 2. Backend Setup
```bash
python3 -m venv backend/.venv
source backend/.venv/bin/activate   # Windows: backend\.venv\Scripts\activate
pip install --upgrade pip
pip install -r backend/requirements.txt
# Optional heavy ML dependencies (Faster-Whisper STT, ChromaDB, SentenceTransformers, PaddleOCR):
# pip install -r backend/requirements-ml.txt
```

### 3. Frontend & Electron Desktop Setup
```bash
npm --prefix desktop install
```

---

## Running the Application

### Run Full Desktop App (Backend + Vite + Electron)
```bash
npm run dev
```

### Run Backend & Frontend Separately
```bash
# Terminal 1 — FastAPI Backend (http://127.0.0.1:8765)
npm run dev:backend

# Terminal 2 — Electron + React Desktop App
npm run dev:desktop
```

---

## Running Tests

```bash
# Backend unit & end-to-end integration tests
npm run test:backend

# Frontend IDLE layout & component tests
npm run test:desktop

# Run all tests
npm test
```

---

## Windows `.exe` Packaging (Electron Builder)

End-users do **not** need Python installed when the backend is bundled with PyInstaller:

1. On Windows x64, build the standalone backend executable:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\build_backend_win.ps1
   ```
2. Build the React bundle, compile Electron TypeScript, and create the Windows NSIS installer (`LIVECLASS-AI-Setup-1.0.0.exe` in `desktop/release/`):
   ```bash
   npm run package:win
   ```
3. **Uninstallation**: Use Windows *Settings → Apps → Installed Apps → LIVECLASS AI → Uninstall* (or the NSIS uninstaller in the install directory). Local user textbooks/PDFs in `storage/` are preserved unless manually deleted.

> **Note on Large AI Models**: Large Whisper and local LLM weights are **not** bundled into the installer to keep installer size manageable. Users pull Ollama models via `ollama pull <model>` or download Whisper weights on first run (~150 MB for `base`, ~500 MB for `small`, ~2 GB for local 3B LLMs).

---

## Privacy & Security

- **Local-First Architecture**: SQLite/PostgreSQL, uploaded textbooks, and teacher voice profiles stay on your machine.
- **Encrypted Key Vault**: Cloud API keys (Gemini, Groq, ERP tokens) are encrypted using a local machine Fernet key (`storage/security/master.key`), masked in the UI, and never exposed in frontend code or logs.
- **Consent & Audio Control**: Teacher voice enrollment requires explicit consent; raw audio blobs are never saved to relational database columns.
- **Cloud Provider Transparency**: The UI explicitly warns whenever a cloud AI provider is active for a lecture.

---

## Troubleshooting

- **Backend shows Offline**: Ensure port `8765` is free and `backend/.venv` is installed.
- **Faster-Whisper unavailable**: Install `backend/requirements-ml.txt` or use the live dictation/text bar in Live Classroom while offline.
- **Ollama unreachable**: Start Ollama (`ollama serve`) and verify at **Settings → AI Providers → Test Connection**.
- **Projector not opening on second screen**: Ensure Windows Display Settings are set to **Extend these displays** (not Duplicate), then click **Open Projector** in Live Classroom.
