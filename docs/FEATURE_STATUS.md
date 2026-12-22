# LIVECLASS AI — Feature Implementation & Readiness Status

This document transparently reports implemented, partial, and hardware/API-dependent capabilities after integrating the **Syllabus-Anchored Progressive Concept Graph (SA-PCG)** architecture.

## 1. Implemented & Verified Features (Tested in Current Build)

- **SA-PCG Pre-Class Knowledge Graph (Module A)**:
  - Automated construction from Syllabus Units/Topics and Textbook headings/chunks (`backend/app/sapcg/graph_builder.py`), anchoring concepts to verified textbook titles and 1-based page numbers without fabricating citations.
  - Full CRUD for `ConceptNode` and `ConceptRelationship` via `/api/sapcg/...` and the Subjects UI (`ConceptGraphPanel`).
- **Live Lecture Concept Alignment & Confidence Tiers (Modules B & C)**:
  - Semantic embedding + phrase/contextual alignment scoring (`backend/app/sapcg/alignment.py`) with configurable `confidence_high_threshold` (default `0.78`) and `confidence_medium_threshold` (default `0.52`).
  - High-confidence matches propose/apply state updates (respecting `require_teacher_approval`), Medium-confidence matches queue `pending_confirmation` for teacher review, and Low-confidence matches flag for review without mutating the displayed graph.
  - Teacher Confirm / Reject / Correct Concept workflow (`POST /api/sapcg/alignments/{id}/review`).
- **Evidence-Based Progressive Concept Graph (Module D)**:
  - Three explicit concept states (`pending`, `partial`, `covered`) governed by contextual evidence rules (`ConceptCoverageHistory` audit log); isolated keyword mentions never mark a concept `covered`.
  - Strict separation between `textbook` relationships and `lecture`-established relationships (preserving `session_id`, `transcript_segment_id`, `timestamp_sec`, and `approval_status`).
- **Adaptive Concept Visualization & Visual Budget (Module E)**:
  - Preserves all 10 deterministic IDLE layouts (`DefinitionLayout`..`SummaryLayout`) with Mermaid.js, Graphviz (`@viz-js/viz`), and KaTeX.
  - Deterministic `applyVisualBudget()` limits projector density (`visual_budget_max_cards`) and collapses earlier cards behind an expand toggle, while enforcing teacher-approval filtering (`require_teacher_approval`).
- **Previous-Year Question Mapping (Module G)**:
  - Dedicated `question_paper` upload category extracting verbatim questions, exam year, marks, and page numbers (`backend/app/sapcg/questions.py`), mapping questions to `ConceptNode`s with teacher remapping overrides.
  - Strict separation between `previous_year` questions and `ai_practice` questions (`teacher_approved=False` until explicitly approved).
- **Database Schema & Safe Migrations**:
  - 33 SQLAlchemy models across SQLite and PostgreSQL, with idempotent `ensure_schema_columns()` upgrading legacy databases without data loss.
- **Latency Telemetry (`p50` / `p95`)**:
  - Measures genuine per-stage durations (`stt`, `concept_alignment`, `rag_retrieval`, `visualization`, `end_to_end`) in `LatencyMetric` (`backend/app/utils/metrics.py`) and reports `p50`/`p95` when recorded samples exist.
- **Registered Teacher Voice Recognition & Strict Filtering**:
  - Upgraded `backend/app/speaker/verifier.py` to volume-invariant 40-D Harmonic-Spectral voiceprints (`harmonic-spectral-v2`) with sub-window speaker gating and enrollment quality validation (`validate_enrollment_audio` rejecting silent/short/noisy recordings; `PUT /api/audio/voice-profiles/{id}` re-enrollment; zero retention of raw voice files).
  - Enforced strict speaker gate in `backend/app/api/lectures_router.py`: student voices, background conversations, overlapping speech, and un-enrolled sessions (`verification_unavailable`) do **not** enter automatic Faster-Whisper STT, transcripts, or lecture intelligence unless the teacher explicitly activates Manual Fallback.
  - Added Live Classroom voice status indicator (`Teacher detected`, `Verifying speaker`, `Registered teacher verified`, `Unregistered voice ignored`, `No teacher speech detected`, `Voice verification unavailable`).
- **Live Board Switching & Projector Sync**:
  - Fixed `IDLEBoardComposer.tsx` auto-follow hook bug that snapped Previous/Next navigation back to the latest board, added clickable direct board pills, `Prev`/`Next` controls, and synchronized `active_board_index` + `manual_layout_overrides` immediately across Teacher UI, Electron IPC, BroadcastChannel, and FastAPI WebSockets (`ProjectorView.tsx`).
- **Separate Visualization Downloads (PNG + Landscape PDF)**:
  - Retained existing **Download Lecture Review** (`/api/documents/lectures/{id}/generate-pdf`).
  - Added independent **Download Visualizations** action in Live Classroom, Lecture History, and Generated Documents (`desktop/src/utils/visualizationExport.ts` + `POST /api/documents/lectures/{id}/export-visualizations-pdf`), exporting individual board PNGs and landscape presentation PDFs (one board per page, no clipped diagrams or blank frames).
- **Wireless Smartphone Microphone (Local Wi-Fi / WebRTC)**:
  - Isolated LAN HTTPS/WSS Gateway (`backend/app/wireless_mic/gateway.py` + `tls.py`, ECDSA P-256 local TLS certificate on port `8766`) paired with temporary cryptographically signed tokens (`backend/app/wireless_mic/manager.py`) and QR code SVG generation.
  - Responsive one-handed mobile web client (`GET /mobile-mic`, Wake Lock + auto-reconnect + WebRTC `RTCPeerConnection` + WebSocket PCM16 fallback + live Teacher Verification feedback).
  - Desktop input switcher (`Laptop`, `External`, `Wireless Phone QR`) piping phone audio through `useWavRecorder.startFromStream()` into the exact same 10s overlapping VAD → Harmonic-Spectral Registered Teacher Verification → Faster-Whisper → SA-PCG pipeline (`backend/tests/test_wireless_mic.py` + Vitest verified).
- **Existing Core Platform (Preserved)**:
  - Electron desktop UI, multi-display Projector window, 10s overlapping WAV capture, spectral noise suppression, VAD, Hybrid BM25+Vector RAG, ReportLab academic PDFs, institutional CSV/PDF reports, and Fernet encrypted key storage.
- **PTAVO Core Research Framework (Progressive Teaching-Aware Visual Orchestration)**:
  - **Core Module 1 (Teacher Voice Intelligence)**: Energy+spectral speech-band VAD paired with lazy offline-safe `silero_vad` assist (`backend/app/audio/pipeline.py`), `harmonic-spectral-v2` speaker verification, Pre-Lecture Voice Verification Test (`/api/audio/verify-sample` + `VoiceVerificationTestCard.tsx`), and explicit status indicators (`Teacher detected`, `Teacher not detected`, `Uncertain speaker`, `Unregistered voice ignored`, `Microphone disconnected`, `Audio processing error`).
  - **Core Module 2 (Contextual Teaching Intent & Anti-Premature Scoping)**: Rolling-history classification across all 12 teaching intents + imperative voice screen-command disambiguation (`backend/app/ptavo/intent.py`) and strict anti-premature topic guardrails (`prompts/manager.py`, `lecture/intelligence.py`) preventing un-taught upcoming syllabus subtopics from leaking into board output.
  - **Core Module 3 (Progressive Teaching-State Engine & NetworkX Dynamic Graph)**: 6-state progression (`PENDING -> INTRODUCED -> IN_PROGRESS -> PARTIALLY_COVERED -> COMPLETED -> NEEDS_REVIEW`), deterministic topological NetworkX coordinate layout (`backend/app/ptavo/state_engine.py`), incremental concept block enrichment, and interactive zoomable/focusable `DynamicConceptGraph.tsx`.
  - **Core Module 5 (Voice-Driven Adaptive Screen Orchestrator)**: `Automatic`, `Voice`, and `Hybrid` control modes (`backend/app/ptavo/screen_controller.py`, `useAdaptiveScreen.ts`), supporting 9 voice screen commands (`Zoom in`, `Zoom out`, `Show complete diagram`, `Focus on <concept>`, `Go back`, `Compare these two`, `Hide this`, `Show textbook diagram`, `Move to next topic`), Pause/Lock overrides, and 15-step undo history synced live to `ProjectorView.tsx`.
  - **Core Module 6 (Multimodal Textbook Intelligence)**: PyMuPDF extraction of embedded textbook figures, tables, figure captions, and scanned-page images with lazy `PaddleOCR` fallback (`backend/app/rag/multimodal_ingest.py`, `TextbookFigure` table, `/api/documents/figures/{id}/image`), maintaining strict separation between `Original Textbook Figure` and AI visuals.
  - **Core Module 7 & Exports (Teacher-Centric UI, Onboarding & 4-Format Exports)**: Streamlined 3-section primary navigation (`1. Classroom`, `2. Teaching Materials`, `3. Lecture History`), guided 6-step onboarding (`TeacherOnboardingWizard.tsx`), persistent `teacher_preferences` in `SettingsPage.tsx`, and 4 lecture export endpoints (`generate-pdf`, `export-visualizations-pdf`, `report`, `export-complete-pdf`).

## 2. Partial / Optional Features & External Dependencies

- **Ollama / Gemini / Groq LLM Providers**:
  - Unified provider manager supports local Ollama (`llama3.2`), Gemini (`gemini-3.5-flash-lite` with transient `503`/`429` retry), and Groq (`openai/gpt-oss-120b` with fallback). Requires either a local Ollama daemon or user-supplied API keys in `.env` / Settings.
- **Faster-Whisper STT & Optional ML Extras (`backend/requirements-ml.txt`)**:
  - Lazy-loaded at runtime so backend startup stays fast. When `faster-whisper` or `paddleocr` is absent or models are not yet downloaded, explicit unavailable states are reported without blocking manual transcript entry.
- **Authorized Slide OCR (`OpenCV` + `PaddleOCR`)**:
  - Optional frame-diff slide OCR (`backend/app/ocr/screen_ocr.py`); physical blackboard handwriting recognition is not claimed without a dedicated camera pipeline.

## 3. Hardware-Dependent Features

- **Live Microphone Capture, Wireless Phone Mic & Teacher Voice Filtering**: Requires a physical microphone or an actual Android smartphone on the same local Wi-Fi network for real hardware verification. **Important**: Only simulated backend WebRTC signaling/PCM fallback and desktop UI tests were executed in this environment because no physical Android phone was connected via ADB/Wi-Fi here; live Android Chrome LAN microphone permissions (accepting the local self-signed HTTPS cert prompt), screen-sleep resilience, and Wi-Fi roaming latency require testing directly with your Android device. On single-channel classroom microphones, simultaneous overlapping teacher + student speech cannot be perfectly isolated by frequency filtering alone; `harmonic-spectral-v2` flags overlapping/uncertain windows as `unregistered_voice_ignored` instead of accepting student speech blindly, and supports sub-window gating when speakers talk sequentially. Pretrained SpeechBrain `ecapa-tdnn` weights may optionally be placed under `storage/models/ecapa-tdnn` when offline.
- **External Classroom Projector**: Requires a second physical monitor in Extended Display mode (browser/window fallback works on single-screen setups for previewing).
- **Institutional ERP Submission**: Modular REST/webhook interface requires an institution's live ERP endpoint URL and token, gated by teacher report approval.

## Teacher-Centric Syllabus, Class/Section & Extraction Enhancements (Verified)
- **Automatic Textbook Syllabus Extraction & Review**: `extract_textbook_hierarchy()` in `backend/app/rag/pdf_ingest.py` extracts Unit -> Topic -> Subtopic hierarchies with page numbers via PyMuPDF TOC & layout analysis; `ExtractedSyllabusDraft` + `/api/subjects/{id}/syllabus-drafts` + `DocumentsLibraryPage.tsx` provide teacher review, rename/edit/delete/add, reprocess diffing, and approval before graph activation.
- **Hierarchical Concept Anchoring & Strict Node Policy**: `build_initial_concept_graph()` creates approved `Topic` and child `Subtopic` (`part_of`) nodes; `align_transcript_to_concept_graph()` filters to approved/unit-scoped nodes, propagates child completion to parents, and logs out-of-graph speech as `UnclassifiedConceptSuggestion` for teacher confirmation.
- **Class, Section, Timetable & 15-Min Reminders**: `backend/app/api/classes_router.py` (`Classroom`, `ClassSection`, `SectionConceptProgress`, `TimetableSlot`) maintains independent per-section progress, recommends next concepts, and generates real 15-minute timetable reminders on `DashboardPage.tsx`.
- **Simplified Navigation & Session/Audio Hardening**: `Sidebar.tsx` exposes `Home`, `My Classes`, `Syllabus Progress`, `Lecture History`, `Documents`, `Settings`, `Start Class`, and `Live Classroom`; `whisper_engine.py` adds contextual vocabulary correction + `stt_confidence`; `verifier.py` adds digital loopback rejection & tightened calibration; `lectures_router.py` rejects post-STOP late audio/transcript chunks.
