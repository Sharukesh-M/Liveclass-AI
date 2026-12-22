from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Institution(Base):
    __tablename__ = "institutions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str] = mapped_column(String(64), default="")
    logo_path: Mapped[str] = mapped_column(String(500), default="")
    address: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Teacher(Base):
    __tablename__ = "teachers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    institution_id: Mapped[str | None] = mapped_column(ForeignKey("institutions.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    email: Mapped[str] = mapped_column(String(200), default="")
    department: Mapped[str] = mapped_column(String(160), default="")
    designation: Mapped[str] = mapped_column(String(120), default="Lecturer")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Classroom(Base):
    __tablename__ = "classes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    institution_id: Mapped[str | None] = mapped_column(ForeignKey("institutions.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    department: Mapped[str] = mapped_column(String(160), default="")
    semester: Mapped[str] = mapped_column(String(64), default="")
    academic_year: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    sections: Mapped[list["ClassSection"]] = relationship(back_populates="school_class", cascade="all, delete-orphan")


class Subject(Base):
    __tablename__ = "subjects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    code: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    department: Mapped[str] = mapped_column(String(160), default="")
    semester: Mapped[str] = mapped_column(String(64), default="")
    class_year: Mapped[str] = mapped_column(String(64), default="")
    teacher_name: Mapped[str] = mapped_column(String(160), default="")
    institution_name: Mapped[str] = mapped_column(String(200), default="")
    course_details: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    units: Mapped[list["Unit"]] = relationship(back_populates="subject", cascade="all, delete-orphan")
    syllabi: Mapped[list["Syllabus"]] = relationship(back_populates="subject", cascade="all, delete-orphan")
    documents: Mapped[list["UploadedDocument"]] = relationship(back_populates="subject", cascade="all, delete-orphan")
    lectures: Mapped[list["LectureSession"]] = relationship(back_populates="subject")


class Syllabus(Base):
    __tablename__ = "syllabi"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    academic_year: Mapped[str] = mapped_column(String(64), default="")
    source_document_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    parsed_topics: Mapped[list[Any]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    subject: Mapped["Subject"] = relationship(back_populates="syllabi")


class Unit(Base):
    __tablename__ = "units"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    unit_number: Mapped[int] = mapped_column(Integer, default=1)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    subject: Mapped["Subject"] = relationship(back_populates="units")
    topics: Mapped[list["Topic"]] = relationship(back_populates="unit", cascade="all, delete-orphan")


class Topic(Base):
    __tablename__ = "topics"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    unit_id: Mapped[str] = mapped_column(ForeignKey("units.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    coverage_status: Mapped[str] = mapped_column(String(32), default="not_covered")  # not_covered|partially_covered|covered
    is_estimated_coverage: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    unit: Mapped["Unit"] = relationship(back_populates="topics")


class UploadedDocument(Base):
    __tablename__ = "uploaded_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    unit_id: Mapped[str | None] = mapped_column(ForeignKey("units.id", ondelete="SET NULL"), nullable=True)
    chapter: Mapped[str] = mapped_column(String(200), default="")
    doc_type: Mapped[str] = mapped_column(String(40), default="textbook")  # syllabus|textbook|notes|reference
    title: Mapped[str] = mapped_column(String(260), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(260), nullable=False)
    file_path: Mapped[str] = mapped_column(String(600), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    page_count: Mapped[int] = mapped_column(Integer, default=0)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    indexing_status: Mapped[str] = mapped_column(String(32), default="pending")  # pending|processing|indexed|failed
    indexing_error: Mapped[str] = mapped_column(Text, default="")
    content_hash: Mapped[str] = mapped_column(String(64), default="", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    subject: Mapped["Subject"] = relationship(back_populates="documents")
    chunks: Mapped[list["DocumentChunk"]] = relationship(back_populates="document", cascade="all, delete-orphan")


class DocumentChunk(Base):
    __tablename__ = "document_chunks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("uploaded_documents.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    unit_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    topic_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    subtopic_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    chapter: Mapped[str] = mapped_column(String(200), default="")
    heading: Mapped[str] = mapped_column(String(300), default="")
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    chunk_index: Mapped[int] = mapped_column(Integer, default=0)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    embedding_id: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    document: Mapped["UploadedDocument"] = relationship(back_populates="chunks")

    __table_args__ = (Index("ix_chunk_subject_page", "subject_id", "page_number"),)


class SpeakerProfile(Base):
    __tablename__ = "speaker_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    teacher_name: Mapped[str] = mapped_column(String(160), nullable=False)
    consent_given: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_timestamp: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    embedding_model: Mapped[str] = mapped_column(String(80), default="spectral-mfcc-v1")
    embedding_vector: Mapped[list[float]] = mapped_column(JSON, default=list)
    sample_duration_sec: Mapped[float] = mapped_column(Float, default=0.0)
    sample_path: Mapped[str] = mapped_column(String(500), default="")
    enrollment_snr_db: Mapped[float] = mapped_column(Float, default=0.0)
    voiced_duration_sec: Mapped[float] = mapped_column(Float, default=0.0)
    quality_score: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class LectureSession(Base):
    __tablename__ = "lecture_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str | None] = mapped_column(ForeignKey("subjects.id", ondelete="SET NULL"), nullable=True, index=True)
    unit_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    topic_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    subtopic_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    chapter: Mapped[str] = mapped_column(String(200), default="")
    institution_name: Mapped[str] = mapped_column(String(200), default="")
    department: Mapped[str] = mapped_column(String(160), default="")
    class_year: Mapped[str] = mapped_column(String(64), default="")
    teacher_name: Mapped[str] = mapped_column(String(160), default="")
    title: Mapped[str] = mapped_column(String(260), nullable=False)
    lecture_date: Mapped[str] = mapped_column(String(32), default="")
    start_time: Mapped[str] = mapped_column(String(32), default="")
    end_time: Mapped[str] = mapped_column(String(32), default="")
    planned_duration_min: Mapped[int] = mapped_column(Integer, default=60)
    actual_duration_sec: Mapped[int] = mapped_column(Integer, default=0)
    selected_textbook_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    selected_syllabus_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    class_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    section_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    syllabus_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    planned_concept_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    discussed_concept_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    audio_device_id: Mapped[str] = mapped_column(String(160), default="")
    audio_source_mode: Mapped[str] = mapped_column(String(32), default="laptop")  # laptop|external|wireless_phone
    wireless_pairing_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    speaker_profile_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    projector_display_id: Mapped[str] = mapped_column(String(120), default="")
    ai_provider: Mapped[str] = mapped_column(String(40), default="ollama")
    ai_model: Mapped[str] = mapped_column(String(120), default="")
    language: Mapped[str] = mapped_column(String(32), default="en")
    pdf_preferences: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    allow_general_llm_fallback: Mapped[bool] = mapped_column(Boolean, default=True)
    teacher_voice_filtering: Mapped[bool] = mapped_column(Boolean, default=True)
    voice_confidence_threshold: Mapped[float] = mapped_column(Float, default=0.62)
    noise_suppression_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    ocr_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(32), default="draft")  # draft|live|paused|completed
    layout_frozen: Mapped[bool] = mapped_column(Boolean, default=False)
    require_teacher_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    visual_budget_max_cards: Mapped[int] = mapped_column(Integer, default=3)
    confidence_high_threshold: Mapped[float] = mapped_column(Float, default=0.78)
    confidence_medium_threshold: Mapped[float] = mapped_column(Float, default=0.52)
    manual_speaker_fallback: Mapped[bool] = mapped_column(Boolean, default=False)
    active_board_index: Mapped[int] = mapped_column(Integer, default=0)
    manual_layout_overrides: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    subject: Mapped["Subject | None"] = relationship(back_populates="lectures")
    transcripts: Mapped[list["TranscriptSegment"]] = relationship(back_populates="session", cascade="all, delete-orphan")
    topics: Mapped[list["LectureTopic"]] = relationship(back_populates="session", cascade="all, delete-orphan")
    contents: Mapped[list["GeneratedContent"]] = relationship(back_populates="session", cascade="all, delete-orphan")


class AudioSegmentMetadata(Base):
    __tablename__ = "audio_segment_metadata"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    chunk_index: Mapped[int] = mapped_column(Integer, default=0)
    start_sec: Mapped[float] = mapped_column(Float, default=0.0)
    end_sec: Mapped[float] = mapped_column(Float, default=0.0)
    sample_rate: Mapped[int] = mapped_column(Integer, default=16000)
    rms_level: Mapped[float] = mapped_column(Float, default=0.0)
    noise_floor: Mapped[float] = mapped_column(Float, default=0.0)
    vad_speech_ratio: Mapped[float] = mapped_column(Float, default=0.0)
    speaker_label: Mapped[str] = mapped_column(String(40), default="uncertain")
    speaker_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    file_path: Mapped[str] = mapped_column(String(500), default="")  # Controlled path only, never audio blob
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    chunk_index: Mapped[int] = mapped_column(Integer, default=0)
    start_sec: Mapped[float] = mapped_column(Float, default=0.0)
    end_sec: Mapped[float] = mapped_column(Float, default=0.0)
    original_text: Mapped[str] = mapped_column(Text, nullable=False)
    corrected_text: Mapped[str] = mapped_column(Text, default="")
    speaker_label: Mapped[str] = mapped_column(String(40), default="teacher")  # teacher|other|uncertain
    speaker_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    stt_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    is_uncertain: Mapped[bool] = mapped_column(Boolean, default=False)
    is_corrected: Mapped[bool] = mapped_column(Boolean, default=False)
    language: Mapped[str] = mapped_column(String(24), default="en")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped["LectureSession"] = relationship(back_populates="transcripts")


class LectureTopic(Base):
    __tablename__ = "lecture_topics"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    topic: Mapped[str] = mapped_column(String(260), nullable=False)
    subtopic: Mapped[str] = mapped_column(String(260), default="")
    keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    start_sec: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    session: Mapped["LectureSession"] = relationship(back_populates="topics")


class GeneratedContent(Base):
    __tablename__ = "generated_contents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    topic: Mapped[str] = mapped_column(String(260), nullable=False)
    subtopic: Mapped[str] = mapped_column(String(260), default="")
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    content_type: Mapped[str] = mapped_column(String(40), default="explanation")
    priority: Mapped[int] = mapped_column(Integer, default=5)
    explanation: Mapped[str] = mapped_column(Text, default="")
    definitions: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    bullet_points: Mapped[list[str]] = mapped_column(JSON, default=list)
    examples: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    formula: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    visualization: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    comparison_data: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    references: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    source_type: Mapped[str] = mapped_column(String(40), default="hybrid")  # textbook_verified|teacher_explanation|hybrid|unverified_general
    confidence: Mapped[float] = mapped_column(Float, default=0.8)
    timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    layout_hint: Mapped[str] = mapped_column(String(60), default="auto")
    concept_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    approval_status: Mapped[str] = mapped_column(String(32), default="approved")  # approved|pending_review|rejected
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    session: Mapped["LectureSession"] = relationship(back_populates="contents")


class LectureConceptState(Base):
    """Persistent lecture-level concept state for duplicate prevention & progressive updates."""

    __tablename__ = "lecture_concept_states"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    concept_key: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    concept_name: Mapped[str] = mapped_column(String(300), nullable=False)
    processed_transcript_segments: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    existing_visualization_id: Mapped[str | None] = mapped_column(
        ForeignKey("generated_contents.id", ondelete="SET NULL"), nullable=True
    )
    concept_status: Mapped[str] = mapped_column(String(40), default="introduced")  # introduced|explained|extended|example_added|completed
    semantic_keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    last_updated_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class Diagram(Base):
    __tablename__ = "diagrams"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    content_id: Mapped[str | None] = mapped_column(ForeignKey("generated_contents.id", ondelete="CASCADE"), nullable=True)
    engine: Mapped[str] = mapped_column(String(32), default="mermaid")  # mermaid|graphviz
    diagram_type: Mapped[str] = mapped_column(String(64), default="flowchart")
    title: Mapped[str] = mapped_column(String(260), default="")
    code: Mapped[str] = mapped_column(Text, nullable=False)
    is_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    svg_path: Mapped[str] = mapped_column(String(500), default="")
    png_path: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Formula(Base):
    __tablename__ = "formulas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    content_id: Mapped[str | None] = mapped_column(ForeignKey("generated_contents.id", ondelete="CASCADE"), nullable=True)
    latex: Mapped[str] = mapped_column(Text, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, default="")
    variables: Mapped[list[dict[str, str]]] = mapped_column(JSON, default=list)
    derivation_steps: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Reference(Base):
    __tablename__ = "references"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    content_id: Mapped[str | None] = mapped_column(ForeignKey("generated_contents.id", ondelete="CASCADE"), nullable=True)
    document_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    document_title: Mapped[str] = mapped_column(String(260), default="")
    chapter: Mapped[str] = mapped_column(String(200), default="")
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    excerpt: Mapped[str] = mapped_column(Text, default="")
    verified: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class LectureDocument(Base):
    __tablename__ = "lecture_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, unique=True)
    canonical_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class LectureReport(Base):
    __tablename__ = "lecture_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, unique=True)
    report_data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    syllabus_progress_pct: Mapped[float] = mapped_column(Float, default=0.0)
    is_estimated_coverage: Mapped[bool] = mapped_column(Boolean, default=True)
    approval_status: Mapped[str] = mapped_column(String(32), default="pending_review")  # pending_review|approved|needs_revision
    remarks: Mapped[str] = mapped_column(Text, default="")
    pdf_path: Mapped[str] = mapped_column(String(600), default="")
    csv_path: Mapped[str] = mapped_column(String(600), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class PDFDocument(Base):
    __tablename__ = "pdf_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    doc_kind: Mapped[str] = mapped_column(String(32), default="lecture_notes")  # lecture_notes|lecture_report
    title: Mapped[str] = mapped_column(String(260), nullable=False)
    file_path: Mapped[str] = mapped_column(String(600), nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, default=1)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class AIProviderConfiguration(Base):
    __tablename__ = "ai_provider_configurations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    provider: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)  # ollama|gemini|groq
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    is_fallback: Mapped[bool] = mapped_column(Boolean, default=False)
    base_url: Mapped[str] = mapped_column(String(300), default="")
    default_model: Mapped[str] = mapped_column(String(140), default="")
    encrypted_api_key: Mapped[str] = mapped_column(Text, default="")
    last_test_status: Mapped[str] = mapped_column(String(32), default="untested")
    last_test_message: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class ApplicationSettings(Base):
    __tablename__ = "application_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    settings_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class ERPSubmissionLog(Base):
    __tablename__ = "erp_submission_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    report_id: Mapped[str] = mapped_column(ForeignKey("lecture_reports.id", ondelete="CASCADE"), nullable=False, index=True)
    endpoint_url: Mapped[str] = mapped_column(String(400), nullable=False)
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="failed")  # submitted|failed
    response_summary: Mapped[str] = mapped_column(Text, default="")
    submitted_by: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ConceptNode(Base):
    __tablename__ = "concept_nodes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    unit_id: Mapped[str | None] = mapped_column(ForeignKey("units.id", ondelete="SET NULL"), nullable=True, index=True)
    topic_id: Mapped[str | None] = mapped_column(ForeignKey("topics.id", ondelete="SET NULL"), nullable=True, index=True)
    subtopic_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(260), nullable=False)
    subtopic: Mapped[str] = mapped_column(String(260), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    source_document_id: Mapped[str | None] = mapped_column(ForeignKey("uploaded_documents.id", ondelete="SET NULL"), nullable=True)
    textbook_source: Mapped[str] = mapped_column(String(260), default="")
    textbook_page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_approved: Mapped[bool] = mapped_column(Boolean, default=True)
    source_scope: Mapped[str] = mapped_column(String(32), default="official_syllabus")  # official_syllabus|textbook_derived|teacher_added
    coverage_state: Mapped[str] = mapped_column(String(24), default="pending", index=True)  # pending|partial|covered
    teaching_state: Mapped[str] = mapped_column(String(32), default="PENDING", index=True)  # PENDING|INTRODUCED|IN_PROGRESS|PARTIALLY_COVERED|COMPLETED|NEEDS_REVIEW
    parent_concept_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    teacher_explanation: Mapped[str] = mapped_column(Text, default="")
    attached_figure_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    associated_viz_type: Mapped[str] = mapped_column(String(40), default="")
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0)
    is_teacher_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    evidence_count: Mapped[int] = mapped_column(Integer, default=0)
    evidence_timestamps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    last_discussed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class ConceptRelationship(Base):
    __tablename__ = "concept_relationships"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    source_concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    target_concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    relationship_label: Mapped[str] = mapped_column(String(120), default="related_to")
    source_kind: Mapped[str] = mapped_column(String(24), default="textbook")  # textbook|lecture
    session_id: Mapped[str | None] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="SET NULL"), nullable=True, index=True)
    transcript_segment_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    timestamp_sec: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence: Mapped[float] = mapped_column(Float, default=0.8)
    approval_status: Mapped[str] = mapped_column(String(24), default="approved")  # approved|proposed|rejected
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ConceptAlignmentEvidence(Base):
    __tablename__ = "concept_alignment_evidences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    transcript_segment_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    similarity_score: Mapped[float] = mapped_column(Float, default=0.0)
    confidence_tier: Mapped[str] = mapped_column(String(16), default="medium")  # high|medium|low
    proposed_state: Mapped[str] = mapped_column(String(24), default="partial")  # pending|partial|covered
    approval_status: Mapped[str] = mapped_column(String(32), default="pending_confirmation")  # auto_applied|pending_confirmation|confirmed|rejected|corrected
    corrected_concept_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    evidence_excerpt: Mapped[str] = mapped_column(Text, default="")
    rag_references: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ConceptCoverageHistory(Base):
    __tablename__ = "concept_coverage_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    session_id: Mapped[str | None] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="SET NULL"), nullable=True, index=True)
    previous_state: Mapped[str] = mapped_column(String(24), default="pending")
    new_state: Mapped[str] = mapped_column(String(24), nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="")
    changed_by: Mapped[str] = mapped_column(String(32), default="system_high_conf")  # system_high_conf|teacher
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class QuestionPaper(Base):
    __tablename__ = "question_papers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id: Mapped[str | None] = mapped_column(ForeignKey("uploaded_documents.id", ondelete="CASCADE"), nullable=True)
    title: Mapped[str] = mapped_column(String(260), nullable=False)
    exam_year: Mapped[str] = mapped_column(String(32), default="")
    exam_term: Mapped[str] = mapped_column(String(64), default="")
    total_marks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    question_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ExamQuestion(Base):
    __tablename__ = "exam_questions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    question_paper_id: Mapped[str | None] = mapped_column(ForeignKey("question_papers.id", ondelete="CASCADE"), nullable=True, index=True)
    unit_id: Mapped[str | None] = mapped_column(ForeignKey("units.id", ondelete="SET NULL"), nullable=True)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    question_origin: Mapped[str] = mapped_column(String(24), default="previous_year", index=True)  # previous_year|ai_practice
    exam_year: Mapped[str] = mapped_column(String(32), default="")
    marks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_reference: Mapped[str] = mapped_column(String(260), default="")
    teacher_approved: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class QuestionConceptMapping(Base):
    __tablename__ = "question_concept_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    question_id: Mapped[str] = mapped_column(ForeignKey("exam_questions.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    relevance_score: Mapped[float] = mapped_column(Float, default=0.5)
    is_teacher_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class LectureConceptMapping(Base):
    __tablename__ = "lecture_concept_mappings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    coverage_state_after: Mapped[str] = mapped_column(String(24), default="partial")
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0)
    teacher_approved: Mapped[bool] = mapped_column(Boolean, default=False)
    first_timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    last_timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class LatencyMetric(Base):
    __tablename__ = "latency_metrics"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str | None] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=True, index=True)
    stage: Mapped[str] = mapped_column(String(40), nullable=False, index=True)  # stt|concept_alignment|rag_retrieval|visualization|end_to_end
    duration_ms: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class TextbookFigure(Base):
    __tablename__ = "textbook_figures"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("uploaded_documents.id", ondelete="CASCADE"), nullable=False, index=True)
    unit_id: Mapped[str | None] = mapped_column(ForeignKey("units.id", ondelete="SET NULL"), nullable=True, index=True)
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    figure_label: Mapped[str] = mapped_column(String(120), default="")
    caption: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(32), default="figure")  # figure|table|equation|scanned_page
    image_path: Mapped[str] = mapped_column(String(500), default="")
    related_text: Mapped[str] = mapped_column(Text, default="")
    keywords: Mapped[list[str]] = mapped_column(JSON, default=list)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ClassSection(Base):
    __tablename__ = "class_sections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    teacher_name: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    school_class: Mapped["Classroom"] = relationship(back_populates="sections")
    assignments: Mapped[list["SectionSubjectAssignment"]] = relationship(back_populates="section", cascade="all, delete-orphan")


class SectionSubjectAssignment(Base):
    __tablename__ = "section_subject_assignments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    section_id: Mapped[str] = mapped_column(ForeignKey("class_sections.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    syllabus_id: Mapped[str | None] = mapped_column(ForeignKey("syllabi.id", ondelete="SET NULL"), nullable=True)
    teacher_name: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    section: Mapped["ClassSection"] = relationship(back_populates="assignments")

    __table_args__ = (Index("ix_section_subject_unique", "section_id", "subject_id", unique=True),)


class Subtopic(Base):
    __tablename__ = "subtopics"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    topic_id: Mapped[str] = mapped_column(ForeignKey("topics.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ExtractedSyllabusDraft(Base):
    __tablename__ = "extracted_syllabus_drafts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("uploaded_documents.id", ondelete="CASCADE"), nullable=False, index=True)
    source_scope: Mapped[str] = mapped_column(String(32), default="textbook_derived")  # official_syllabus|textbook_derived
    status: Mapped[str] = mapped_column(String(32), default="pending_review", index=True)  # pending_review|approved|superseded
    hierarchy_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    diff_summary_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    reviewed_by: Mapped[str] = mapped_column(String(160), default="")
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class SectionConceptProgress(Base):
    __tablename__ = "section_concept_progress"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    section_id: Mapped[str] = mapped_column(ForeignKey("class_sections.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    coverage_state: Mapped[str] = mapped_column(String(24), default="pending", index=True)  # pending|partial|covered
    teaching_state: Mapped[str] = mapped_column(String(32), default="PENDING")
    confidence_score: Mapped[float] = mapped_column(Float, default=0.0)
    evidence_count: Mapped[int] = mapped_column(Integer, default=0)
    evidence_timestamps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    is_teacher_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    last_session_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    last_discussed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    __table_args__ = (Index("ix_section_concept_unique", "section_id", "concept_id", unique=True),)


class TimetableSlot(Base):
    __tablename__ = "timetable_slots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    class_id: Mapped[str] = mapped_column(ForeignKey("classes.id", ondelete="CASCADE"), nullable=False, index=True)
    section_id: Mapped[str] = mapped_column(ForeignKey("class_sections.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    teacher_name: Mapped[str] = mapped_column(String(160), default="")
    day_of_week: Mapped[int] = mapped_column(Integer, default=0)  # 0=Mon..6=Sun
    start_time: Mapped[str] = mapped_column(String(16), nullable=False)  # HH:MM
    end_time: Mapped[str] = mapped_column(String(16), default="")
    reminder_minutes_before: Mapped[int] = mapped_column(Integer, default=15)
    reminders_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class UnclassifiedConceptSuggestion(Base):
    __tablename__ = "unclassified_concept_suggestions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("lecture_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="")
    transcript_excerpt: Mapped[str] = mapped_column(Text, default="")
    timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(24), default="pending")  # pending|approved|mapped|rejected
    mapped_concept_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
