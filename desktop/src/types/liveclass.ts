export type PageId =
  | 'dashboard'
  | 'new-lecture'
  | 'live-classroom'
  | 'subjects'
  | 'documents-library'
  | 'lecture-history'
  | 'question-bank'
  | 'generated-documents'
  | 'reports'
  | 'settings'
  | 'help';

export type ContentType =
  | 'definition'
  | 'explanation'
  | 'process'
  | 'workflow'
  | 'architecture'
  | 'formula'
  | 'comparison'
  | 'classification'
  | 'example'
  | 'concept_map'
  | 'summary'
  | 'question_answer';

export type SourceType =
  | 'textbook_verified'
  | 'teacher_explanation'
  | 'hybrid'
  | 'unverified_general';

export interface DefinitionItem {
  term: string;
  definition: string;
}

export interface ExampleItem {
  problem: string;
  steps: string[];
  final_answer: string;
}

export interface FormulaVariable {
  symbol: string;
  meaning: string;
}

export interface FormulaBlock {
  latex: string;
  explanation: string;
  variables: FormulaVariable[];
  derivation_steps: string[];
}

export interface VisualizationBlock {
  engine: 'mermaid' | 'graphviz';
  diagram_type: string;
  title: string;
  code: string;
  is_valid: boolean;
}

export interface ComparisonData {
  columns: string[];
  rows: string[][];
}

export interface ReferenceItem {
  document_id?: string | null;
  document_title: string;
  chapter: string;
  page_number?: number | null;
  excerpt: string;
  verified: boolean;
}

export interface CanonicalSection {
  id: string;
  order_index: number;
  topic: string;
  subtopic: string;
  title: string;
  content_type: ContentType;
  priority: number;
  explanation: string;
  definitions: DefinitionItem[];
  bullet_points: string[];
  examples: ExampleItem[];
  formula?: FormulaBlock | null;
  visualization?: VisualizationBlock | null;
  comparison_data?: ComparisonData | null;
  references: ReferenceItem[];
  source_type: SourceType;
  confidence: number;
  timestamp: number;
  layout_hint: string;
  concept_id?: string | null;
  approval_status?: 'approved' | 'pending_review' | 'rejected';
}

export interface ExamQuestionItem {
  id: string;
  subject_id?: string;
  question_paper_id?: string | null;
  unit_id?: string | null;
  question_text: string;
  question_origin: 'previous_year' | 'ai_practice';
  exam_year: string;
  marks?: number | null;
  page_number?: number | null;
  source_reference: string;
  teacher_approved: boolean;
  is_teacher_verified?: boolean;
  relevance_score?: number;
  concepts?: Array<{
    concept_id: string;
    concept_title: string;
    relevance_score: number;
    is_teacher_verified: boolean;
  }>;
  created_at?: string;
}

export interface TextbookFigureRef {
  id: string;
  document_id: string;
  page_number: number;
  figure_label: string;
  caption: string;
  kind: 'figure' | 'table' | 'equation' | 'scanned_page';
  image_url: string;
}

export interface ConceptNodeItem {
  id: string;
  subject_id: string;
  unit_id?: string | null;
  unit_title?: string;
  topic_id?: string | null;
  parent_concept_id?: string | null;
  title: string;
  subtopic: string;
  description: string;
  teacher_explanation?: string;
  associated_viz_type?: string;
  keywords: string[];
  source_document_id?: string | null;
  textbook_source: string;
  textbook_page?: number | null;
  textbook_figures?: TextbookFigureRef[];
  coverage_state: 'pending' | 'partial' | 'covered';
  teaching_state?: 'PENDING' | 'INTRODUCED' | 'IN_PROGRESS' | 'PARTIALLY_COVERED' | 'COMPLETED' | 'NEEDS_REVIEW';
  confidence_score: number;
  is_teacher_confirmed: boolean;
  evidence_count: number;
  evidence_timestamps: Array<Record<string, unknown>>;
  previous_year_questions: ExamQuestionItem[];
  ai_practice_questions: ExamQuestionItem[];
  order_index: number;
  x?: number;
  y?: number;
  depth?: number;
}

export interface ConceptRelationshipItem {
  id: string;
  source_concept_id: string;
  target_concept_id: string;
  relationship_label: string;
  source_kind: 'textbook' | 'lecture';
  session_id?: string | null;
  transcript_segment_id?: string | null;
  timestamp_sec?: number | null;
  confidence: number;
  approval_status: 'approved' | 'proposed' | 'rejected';
}

export interface SubjectConceptGraph {
  subject_id: string;
  session_id?: string | null;
  total_concepts: number;
  counts: { pending: number; partial: number; covered: number };
  teaching_state_counts?: Record<string, number>;
  coverage_pct: number;
  nodes: ConceptNodeItem[];
  edges: ConceptRelationshipItem[];
  layout_meta?: { width: number; height: number };
  graph_metrics?: { node_count: number; edge_count: number; max_depth: number };
}

export interface ConceptAlignmentEvidenceItem {
  id: string;
  session_id: string;
  concept_id: string;
  concept_title: string;
  similarity_score: number;
  confidence_tier: 'high' | 'medium' | 'low';
  proposed_state: 'pending' | 'partial' | 'covered';
  approval_status: 'auto_applied' | 'pending_confirmation' | 'confirmed' | 'rejected' | 'corrected';
  corrected_concept_id?: string | null;
  evidence_excerpt: string;
  rag_references: Array<{ document_title?: string; page_number?: number; heading?: string }>;
  timestamp_sec: number;
  created_at: string;
}

export interface SubjectQuestionsResponse {
  question_papers: Array<{
    id: string;
    title: string;
    exam_year: string;
    exam_term: string;
    question_count: number;
    created_at: string;
  }>;
  previous_year_questions: ExamQuestionItem[];
  ai_practice_questions: ExamQuestionItem[];
}

export interface ScreenOrchestrationState {
  mode: 'automatic' | 'voice' | 'hybrid';
  adaptation_paused: boolean;
  layout_locked: boolean;
  view_mode: 'overview' | 'detail' | 'comparison' | 'diagram' | 'textbook_figure';
  zoom_level: number;
  focused_concept_id?: string | null;
  focused_concept_title?: string;
  active_board_index?: number;
  show_complete_graph: boolean;
  show_textbook_figure: boolean;
  collapsed_section_ids: string[];
  last_action?: string;
  last_action_reason?: string;
  history?: Array<Record<string, unknown>>;
}

export interface CanonicalLectureDocument {
  session_id: string;
  metadata: {
    title: string;
    institution_name: string;
    department: string;
    class_year: string;
    subject_name: string;
    subject_code: string;
    unit_title: string;
    chapter: string;
    teacher_name: string;
    lecture_date: string;
    start_time: string;
    end_time: string;
    actual_duration_sec: number;
    language: string;
    status: string;
    require_teacher_approval?: boolean;
    visual_budget_max_cards?: number;
    active_board_index?: number;
    manual_layout_overrides?: Record<string, string>;
    writing_speed_cps?: number;
  };
  topics_covered: string[];
  sections: CanonicalSection[];
  references: ReferenceItem[];
  concept_graph?: SubjectConceptGraph | null;
  textbook_figures?: TextbookFigureRef[];
  pending_approvals_count?: number;
  screen_state?: ScreenOrchestrationState;
}

export interface TopicItem {
  id: string;
  unit_id: string;
  title: string;
  order_index: number;
  coverage_status: 'not_covered' | 'partially_covered' | 'covered';
  is_estimated_coverage: boolean;
}

export interface UnitItem {
  id: string;
  subject_id: string;
  unit_number: number;
  title: string;
  description: string;
  topics: TopicItem[];
}

export interface UploadedDocumentItem {
  id: string;
  subject_id: string;
  subject_name?: string;
  subject_code?: string;
  unit_id?: string | null;
  chapter: string;
  doc_type: 'syllabus' | 'textbook' | 'notes' | 'reference' | 'question_paper';
  title: string;
  original_filename: string;
  file_size_bytes: number;
  page_count: number;
  chunk_count: number;
  indexing_status: 'pending' | 'processing' | 'indexed' | 'failed';
  indexing_error: string;
  created_at: string;
}

export interface SubjectItem {
  id: string;
  name: string;
  code: string;
  department: string;
  semester: string;
  class_year: string;
  teacher_name: string;
  institution_name: string;
  course_details: string;
  unit_count: number;
  topic_count: number;
  syllabus_progress_pct: number;
  document_count: number;
  units: UnitItem[];
  documents: UploadedDocumentItem[];
  syllabi: Array<{
    id: string;
    title: string;
    academic_year: string;
    source_document_id?: string | null;
    parsed_topics: unknown[];
  }>;
  created_at: string;
}

export interface LectureSummary {
  id: string;
  subject_id?: string | null;
  subject_name: string;
  subject_code: string;
  unit_id?: string | null;
  chapter: string;
  institution_name: string;
  department: string;
  class_year: string;
  teacher_name: string;
  title: string;
  lecture_date: string;
  start_time: string;
  end_time: string;
  planned_duration_min: number;
  actual_duration_sec: number;
  projector_display_id?: string;
  ai_provider: 'ollama' | 'gemini' | 'groq';
  ai_model: string;
  language: string;
  status: 'draft' | 'live' | 'paused' | 'completed';
  layout_frozen: boolean;
  teacher_voice_filtering: boolean;
  voice_confidence_threshold: number;
  noise_suppression_enabled: boolean;
  audio_device_id?: string;
  audio_source_mode?: 'laptop' | 'external' | 'wireless_phone';
  wireless_pairing_id?: string | null;
  ocr_enabled: boolean;
  allow_general_llm_fallback: boolean;
  require_teacher_approval?: boolean;
  visual_budget_max_cards?: number;
  confidence_high_threshold?: number;
  confidence_medium_threshold?: number;
  speaker_profile_id?: string | null;
  manual_speaker_fallback?: boolean;
  active_board_index?: number;
  manual_layout_overrides?: Record<string, string>;
  notes_count: number;
  created_at: string;
}

export interface TranscriptSegmentItem {
  id: string;
  chunk_index: number;
  start_sec: number;
  end_sec: number;
  original_text: string;
  corrected_text?: string;
  suggested_text?: string;
  needs_confirmation?: boolean;
  display_text: string;
  speaker_label: 'teacher' | 'other' | 'uncertain';
  speaker_confidence: number;
  stt_confidence?: number;
  stt_confidence_tier?: 'high' | 'medium' | 'low';
  is_uncertain: boolean;
  is_corrected?: boolean;
  generation_skipped_reason?: string;
  language?: string;
}

export interface AIProviderConfigItem {
  id: string;
  provider: 'ollama' | 'gemini' | 'groq';
  is_default: boolean;
  is_fallback: boolean;
  base_url: string;
  default_model: string;
  has_api_key: boolean;
  api_key_masked: string;
  last_test_status: string;
  last_test_message: string;
  is_cloud: boolean;
}

export interface AudioDeviceItem {
  id: string;
  name: string;
  channels: number;
  sample_rate: number;
  hostapi: string;
  is_default: boolean;
}

export type AudioSourceMode = 'laptop' | 'external' | 'wireless_phone';

export interface WirelessMicPairingState {
  pairing_id: string;
  pairing_token: string;
  desktop_secret: string;
  short_code?: string;
  lecture_session_id?: string | null;
  lecture_title: string;
  lan_ip: string;
  gateway_port: number;
  gateway_active: boolean;
  gateway_protocol: string;
  gateway_error?: string;
  mobile_url: string;
  qr_svg: string;
  status: 'waiting' | 'paired' | 'streaming' | 'disconnected' | 'expired' | 'revoked';
  phone_connected: boolean;
  mic_active: boolean;
  transport: string;
  phone_label: string;
  latency_ms: number;
  packet_loss_pct: number;
  audio_level: number;
  connection_quality: string;
  verification_status: string;
  verification_detail: string;
  expires_at: string;
}

export interface VoiceProfileItem {
  id: string;
  teacher_name: string;
  consent_given: boolean;
  consent_timestamp?: string | null;
  embedding_model: string;
  sample_duration_sec: number;
  enrollment_snr_db?: number;
  voiced_duration_sec?: number;
  quality_score?: number;
  created_at: string;
}

export interface DisplayInfo {
  id: string;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
  scaleFactor: number;
}

export interface DashboardSummary {
  stats: {
    total_lectures: number;
    total_subjects: number;
    generated_notes: number;
    hours_processed: number;
  };
  recent_lectures: Array<{
    id: string;
    title: string;
    subject_name: string;
    subject_code: string;
    teacher_name: string;
    lecture_date: string;
    actual_duration_sec: number;
    status: string;
  }>;
  subjects: Array<{
    id: string;
    name: string;
    code: string;
    department: string;
    unit_count: number;
    document_count: number;
    concept_count?: number;
    syllabus_progress_pct: number;
  }>;
  recent_documents: Array<{
    id: string;
    session_id: string;
    title: string;
    page_count: number;
    created_at: string;
  }>;
  concept_overview?: {
    total: number;
    covered: number;
    partial: number;
    pending: number;
    pending_list: Array<{ id: string; title: string; subject_id: string; textbook_page?: number | null }>;
    partial_list: Array<{ id: string; title: string; subject_id: string; textbook_page?: number | null }>;
  };
  question_bank_overview?: {
    papers_count: number;
    previous_year_count: number;
    ai_practice_count: number;
  };
  system_status: {
    backend: string;
    database: { status: string; engine: string };
    stt: { installed: boolean; model_size: string; engine: string };
    rag: { vector_store: string; embedding_model: string; reranker: string; keyword_search: string };
    ocr: { available: boolean; paddleocr_installed: boolean };
    ai_provider: { active: string; model: string; status: string };
  };
}
