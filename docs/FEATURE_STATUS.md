# LIVECLASS AI — Feature Implementation & Readiness Status

This document transparently distinguishes between fully implemented local/API features, features requiring external API keys or local model downloads, and hardware-dependent integrations.

## 1. Implemented & Verified Features (Tested in Current Build)

- **Desktop Application Shell (Electron + React + TypeScript + Vite + Tailwind CSS + Framer Motion)**:
  - Complete 10-section desktop navigation (Dashboard, New Lecture, Live Classroom, Subjects, Syllabus & Textbooks, Lecture History, Generated Documents, Reports, Settings, Help & Support).
  - Dedicated isolated **External Projector Window** (`#projector`) with multi-display enumeration and hot-plug notifications via Electron `screen` APIs.
- **Database & Storage Layer (SQLAlchemy + SQLite / PostgreSQL)**:
  - Full relational schema covering `Institution`, `Teacher`, `Classroom`, `Subject`, `Syllabus`, `Unit`, `Topic`, `UploadedDocument`, `DocumentChunk`, `LectureSession`, `AudioSegmentMetadata`, `TranscriptSegment`, `SpeakerProfile`, `LectureTopic`, `GeneratedContent`, `Diagram`, `Formula`, `Reference`, `LectureDocument`, `LectureReport`, `PDFDocument`, `AIProviderConfiguration`, `ApplicationSettings`, and `ERPSubmissionLog`.
  - Automatic SQLite local database initialization by default; PostgreSQL supported via `DATABASE_URL`.
  - Local Redis session cache with automatic in-memory TTL fallback.
- **Subject, Syllabus & Textbook RAG Pipeline**:
  - PyMuPDF text extraction preserving exact 1-based page numbers, headings, and overlapping chunks.
  - Automatic unit/topic extraction for syllabus PDFs.
  - Hybrid RAG retrieval combining **BM25 (`rank_bm25`)** + **Vector Semantic Search** + **RRF Metadata Boost** + **Phrase/Cross-Encoder Reranking**.
  - Strict source validation: never fabricates page numbers or book citations.
- **Audio Chunking, Noise Suppression, VAD & Teacher Voice Verification**:
  - Continuous 10-second overlapping (2s overlap) WAV recording & chunk buffer.
  - High-pass + STFT spectral noise suppression and energy/SNR Voice Activity Detection.
  - Consent-based Teacher Voice Profile enrollment (`40-D log-spectral voiceprint`) and confidence-calibrated verification marking uncertain speech cleanly (`teacher`, `uncertain`, `other`).
  - Overlap boundary deduplication and teacher manual transcript correction.
- **Lecture Intelligence, Prompts & Structured Validation**:
  - Modular separated prompt architecture (`backend/app/prompts/manager.py`).
  - Unified LLM Manager (`Ollama`, `Gemini`, `Groq`) with Fernet-encrypted local key storage and masked settings display.
  - Pydantic schema validation (`StructuredContentPayload`) with JSON repair retry.
- **Diagrams, Formulas & Intelligent Dynamic Layout Engine (IDLE)**:
  - Mermaid.js + Graphviz (`@viz-js/viz`) + KaTeX rendering with backend syntax validation & repair.
  - Deterministic IDLE layout engine (`DefinitionLayout`, `ExplanationLayout`, `ProcessLayout`, `ArchitectureLayout`, `FormulaLayout`, `ComparisonLayout`, `ClassificationLayout`, `ExampleLayout`, `ConceptMapLayout`, `SummaryLayout`) with responsive grid splits, automatic board pagination, layout freeze, and manual layout override.
- **Academic PDF & Institutional Report Generation**:
  - ReportLab academic lecture PDF generation with cover metadata, topic hierarchy, formulas, comparison tables, embedded rendered diagram PNGs, textbook page references, and footers.
  - Institutional Lecture Report generation with estimated syllabus coverage tracking, teacher approval gate, PDF/CSV exports, and modular ERP webhook submission logs.

## 2. Features Requiring External Models or API Keys

- **Faster-Whisper Speech-to-Text (`faster-whisper`)**:
  - Integrated in `backend/app/stt/whisper_engine.py`. Requires installing `backend/requirements-ml.txt` and downloading a Whisper model (`base` / `small` / `medium`) locally on first use. When uninstalled, the UI displays an explicit unavailable notice and allows manual transcript input/dictation.
- **ChromaDB & Sentence-Transformers (`chromadb`, `sentence-transformers`)**:
  - Integrated in `backend/app/rag/hybrid_rag.py` with automatic fallback to the built-in `256-D` deterministic vector adapter when optional ML packages are absent.
- **Ollama Local LLM**:
  - Requires Ollama running locally (`http://127.0.0.1:11434`) with a pulled model (e.g., `ollama pull llama3.2`).
- **Google Gemini & Groq Cloud APIs**:
  - Require user-supplied API keys entered in **Settings → AI Providers** (encrypted locally with Fernet).

## 3. Features Requiring Physical Hardware or Optional ML Extensions

- **Live Microphone & Windows WASAPI Capture**: Requires a physical microphone and browser/Electron audio permissions.
- **External Classroom Projector**: Requires a second physical display connected in Extended mode (browser popup fallback works on single-screen setups for previewing).
- **Authorized Slide OCR (`OpenCV` + `PaddleOCR`)**:
  - Optional module (`backend/app/ocr/screen_ocr.py`) with frame-diff deduplication; requires `paddleocr` from `backend/requirements-ml.txt`. Physical blackboard handwriting recognition is intentionally not claimed without a dedicated camera + HTR pipeline.
- **Institutional ERP Integration**: Modular REST/webhook endpoint + bearer token screen is implemented; requires the institution's actual ERP API endpoint.
