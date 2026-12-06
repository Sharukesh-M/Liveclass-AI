export type PageId =
  | 'dashboard'
  | 'new-lecture'
  | 'live-classroom'
  | 'subjects'
  | 'documents-library'
  | 'lecture-history'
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
  };
  topics_covered: string[];
  sections: CanonicalSection[];
  references: ReferenceItem[];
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
  doc_type: 'syllabus' | 'textbook' | 'notes' | 'reference';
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
  ai_provider: 'ollama' | 'gemini' | 'groq';
  ai_model: string;
  language: string;
  status: 'draft' | 'live' | 'paused' | 'completed';
  layout_frozen: boolean;
  teacher_voice_filtering: boolean;
  voice_confidence_threshold: number;
  noise_suppression_enabled: boolean;
  ocr_enabled: boolean;
  allow_general_llm_fallback: boolean;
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
  display_text: string;
  speaker_label: 'teacher' | 'other' | 'uncertain';
  speaker_confidence: number;
  is_uncertain: boolean;
  is_corrected?: boolean;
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

export interface VoiceProfileItem {
  id: string;
  teacher_name: string;
  consent_given: boolean;
  consent_timestamp?: string | null;
  embedding_model: string;
  sample_duration_sec: number;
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
    syllabus_progress_pct: number;
  }>;
  recent_documents: Array<{
    id: string;
    session_id: string;
    title: string;
    page_count: number;
    created_at: string;
  }>;
  system_status: {
    backend: string;
    database: { status: string; engine: string };
    stt: { installed: boolean; model_size: string; engine: string };
    rag: { vector_store: string; embedding_model: string; reranker: string; keyword_search: string };
    ocr: { available: boolean; paddleocr_installed: boolean };
    ai_provider: { active: string; model: string; status: string };
  };
}
