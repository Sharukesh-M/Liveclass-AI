from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


ContentType = Literal[
    "definition",
    "explanation",
    "process",
    "workflow",
    "architecture",
    "formula",
    "comparison",
    "classification",
    "example",
    "concept_map",
    "summary",
    "question_answer",
]

SourceType = Literal[
    "textbook_verified",
    "teacher_explanation",
    "hybrid",
    "unverified_general",
]


class DefinitionItem(BaseModel):
    term: str
    definition: str


class ExampleItem(BaseModel):
    problem: str = ""
    steps: list[str] = Field(default_factory=list)
    final_answer: str = ""

    @field_validator("steps", mode="before")
    @classmethod
    def _coerce_steps(cls, v: Any) -> list[str]:
        return list(v) if isinstance(v, list) else []

    @field_validator("problem", "final_answer", mode="before")
    @classmethod
    def _coerce_str(cls, v: Any) -> str:
        return "" if v is None else str(v)


class FormulaVariable(BaseModel):
    symbol: str
    meaning: str


class FormulaBlock(BaseModel):
    latex: str
    explanation: str = ""
    variables: list[FormulaVariable] = Field(default_factory=list)
    derivation_steps: list[str] = Field(default_factory=list)


class VisualizationBlock(BaseModel):
    engine: Literal["mermaid", "graphviz"] = "mermaid"
    diagram_type: str = "flowchart"
    title: str = ""
    code: str = ""
    is_valid: bool = True


class ComparisonData(BaseModel):
    columns: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


class ReferenceItem(BaseModel):
    document_id: str | None = None
    document_title: str = ""
    chapter: str = ""
    page_number: int | None = None
    excerpt: str = ""
    verified: bool = True


class StructuredContentPayload(BaseModel):
    session_id: str
    topic: str
    subtopic: str = ""
    title: str
    content_type: ContentType = "explanation"
    priority: int = Field(default=5, ge=1, le=10)
    explanation: str = ""
    definitions: list[DefinitionItem] = Field(default_factory=list)
    bullet_points: list[str] = Field(default_factory=list)
    examples: list[ExampleItem] = Field(default_factory=list)
    formula: FormulaBlock | None = None
    visualization: VisualizationBlock | None = None
    comparison_data: ComparisonData | None = None
    references: list[ReferenceItem] = Field(default_factory=list)
    source_type: SourceType = "hybrid"
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)
    timestamp: float = 0.0
    layout_hint: str = "auto"

    @field_validator("definitions", "bullet_points", "examples", "references", mode="before")
    @classmethod
    def _none_to_empty_list(cls, v: Any) -> list[Any]:
        if v is None:
            return []
        if isinstance(v, list):
            return v
        return [v]

    @field_validator("subtopic", "explanation", "layout_hint", mode="before")
    @classmethod
    def _none_to_empty_str(cls, v: Any) -> str:
        return "" if v is None else str(v)


class SubjectCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    code: str = Field(..., min_length=2, max_length=64)
    department: str = ""
    semester: str = ""
    class_year: str = ""
    teacher_name: str = ""
    institution_name: str = ""
    course_details: str = ""


class SubjectUpdate(BaseModel):
    name: str | None = None
    code: str | None = None
    department: str | None = None
    semester: str | None = None
    class_year: str | None = None
    teacher_name: str | None = None
    institution_name: str | None = None
    course_details: str | None = None


class UnitCreate(BaseModel):
    unit_number: int = Field(default=1, ge=1)
    title: str = Field(..., min_length=1, max_length=240)
    description: str = ""


class TopicCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=240)
    order_index: int = 0


class TopicCoverageUpdate(BaseModel):
    coverage_status: Literal["not_covered", "partially_covered", "covered"]
    is_estimated_coverage: bool = False


class LectureCreate(BaseModel):
    subject_id: str | None = None
    unit_id: str | None = None
    class_id: str | None = None
    section_id: str | None = None
    syllabus_id: str | None = None
    planned_concept_ids: list[str] = Field(default_factory=list)
    chapter: str = ""
    institution_name: str = ""
    department: str = ""
    class_year: str = ""
    teacher_name: str = Field(..., min_length=1)
    title: str = Field(..., min_length=2)
    lecture_date: str = ""
    start_time: str = ""
    planned_duration_min: int = Field(default=60, ge=5, le=480)
    selected_textbook_id: str | None = None
    selected_syllabus_id: str | None = None
    audio_device_id: str = "default"
    audio_source_mode: Literal["laptop", "external", "wireless_phone"] = "laptop"
    wireless_pairing_id: str | None = None
    speaker_profile_id: str | None = None
    projector_display_id: str = ""
    ai_provider: Literal["ollama", "gemini", "groq"] = "ollama"
    ai_model: str = ""
    language: str = "en"
    pdf_preferences: dict[str, Any] = Field(default_factory=dict)
    allow_general_llm_fallback: bool = True
    teacher_voice_filtering: bool = True
    voice_confidence_threshold: float = Field(default=0.62, ge=0.1, le=0.95)
    noise_suppression_enabled: bool = True
    ocr_enabled: bool = False
    require_teacher_approval: bool = False
    visual_budget_max_cards: int = Field(default=3, ge=1, le=8)
    confidence_high_threshold: float = Field(default=0.78, ge=0.5, le=0.98)
    confidence_medium_threshold: float = Field(default=0.52, ge=0.25, le=0.85)
    manual_speaker_fallback: bool = False
    status: Literal["draft", "live"] = "live"


class TranscriptCorrectRequest(BaseModel):
    corrected_text: str = Field(..., min_length=1)
    speaker_label: Literal["teacher", "other", "uncertain"] | None = None


class TranscriptIngestRequest(BaseModel):
    text: str = Field(..., min_length=1)
    start_sec: float = 0.0
    end_sec: float = 10.0
    speaker_label: Literal["teacher", "other", "uncertain"] = "teacher"
    speaker_confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    trigger_ai: bool = True


class ContentUpdateRequest(BaseModel):
    title: str | None = None
    topic: str | None = None
    subtopic: str | None = None
    explanation: str | None = None
    bullet_points: list[str] | None = None
    definitions: list[DefinitionItem] | None = None
    examples: list[ExampleItem] | None = None
    formula: FormulaBlock | None = None
    visualization: VisualizationBlock | None = None
    comparison_data: ComparisonData | None = None
    layout_hint: str | None = None
    approval_status: Literal["approved", "pending_review", "rejected"] | None = None


class ConceptNodeCreate(BaseModel):
    unit_id: str | None = None
    topic_id: str | None = None
    parent_concept_id: str | None = None
    title: str = Field(..., min_length=2, max_length=260)
    subtopic: str = ""
    description: str = ""
    keywords: list[str] = Field(default_factory=list)
    textbook_source: str = ""
    textbook_page: int | None = None
    coverage_state: Literal["pending", "partial", "covered"] = "pending"
    teaching_state: Literal[
        "PENDING", "INTRODUCED", "IN_PROGRESS", "PARTIALLY_COVERED", "COMPLETED", "NEEDS_REVIEW"
    ] | None = None


class ConceptNodeUpdate(BaseModel):
    title: str | None = None
    subtopic: str | None = None
    description: str | None = None
    parent_concept_id: str | None = None
    teacher_explanation: str | None = None
    keywords: list[str] | None = None
    textbook_source: str | None = None
    textbook_page: int | None = None
    coverage_state: Literal["pending", "partial", "covered"] | None = None
    teaching_state: Literal[
        "PENDING", "INTRODUCED", "IN_PROGRESS", "PARTIALLY_COVERED", "COMPLETED", "NEEDS_REVIEW"
    ] | None = None
    is_teacher_confirmed: bool | None = None


class ConceptRelationshipCreate(BaseModel):
    source_concept_id: str
    target_concept_id: str
    relationship_label: str = Field(..., min_length=2, max_length=120)
    source_kind: Literal["textbook", "lecture"] = "textbook"


class ConceptRelationshipReview(BaseModel):
    approval_status: Literal["approved", "rejected"]
    relationship_label: str | None = None


class AlignmentReviewRequest(BaseModel):
    action: Literal["confirm", "reject", "correct"]
    corrected_concept_id: str | None = None
    target_coverage_state: Literal["pending", "partial", "covered"] | None = None


class QuestionConceptMapRequest(BaseModel):
    concept_id: str
    is_teacher_verified: bool = True


class PracticeQuestionsGenerateRequest(BaseModel):
    concept_id: str | None = None
    count: int = Field(default=3, ge=1, le=8)
    marks: int = Field(default=5, ge=1, le=20)


class AIProviderUpdateRequest(BaseModel):
    provider: Literal["ollama", "gemini", "groq"]
    is_default: bool = False
    is_fallback: bool = False
    base_url: str = ""
    default_model: str = ""
    api_key: str | None = None  # None preserves existing encrypted key


class ReportApprovalRequest(BaseModel):
    approval_status: Literal["pending_review", "approved", "needs_revision"]
    remarks: str = ""


class ERPConfigTestRequest(BaseModel):
    endpoint_url: str
    auth_token: str = ""
