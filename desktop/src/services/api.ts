import type {
  AIProviderConfigItem,
  AudioDeviceItem,
  CanonicalLectureDocument,
  ConceptAlignmentEvidenceItem,
  DashboardSummary,
  LectureSummary,
  SubjectConceptGraph,
  SubjectItem,
  SubjectQuestionsResponse,
  TranscriptSegmentItem,
  UploadedDocumentItem,
  VoiceProfileItem,
  WirelessMicPairingState,
} from '@/types/liveclass';

const BASE_URL =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ||
  'http://127.0.0.1:8765';

export function getApiBaseUrl(): string {
  return BASE_URL;
}

export function getWsUrl(sessionId: string): string {
  const wsProto = BASE_URL.startsWith('https') ? 'wss' : 'ws';
  const host = BASE_URL.replace(/^https?:\/\//, '');
  return `${wsProto}://${host}/ws/lecture/${encodeURIComponent(sessionId)}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const errJson = await resp.json();
      msg = errJson.detail || errJson.message || msg;
    } catch {
      // ignore non-json error
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export const api = {
  health: () => request<{ status: string; app: string; version: string }>('/api/health'),
  dashboard: () => request<DashboardSummary>('/api/dashboard'),

  // Subjects & Documents
  listSubjects: () => request<SubjectItem[]>('/api/subjects'),
  createSubject: (body: Record<string, unknown>) =>
    request<SubjectItem>('/api/subjects', { method: 'POST', body: JSON.stringify(body) }),
  updateSubject: (id: string, body: Record<string, unknown>) =>
    request<SubjectItem>(`/api/subjects/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteSubject: (id: string) =>
    request<{ deleted: boolean }>(`/api/subjects/${id}`, { method: 'DELETE' }),
  createUnit: (subjectId: string, body: { unit_number: number; title: string; description?: string }) =>
    request<SubjectItem>(`/api/subjects/${subjectId}/units`, { method: 'POST', body: JSON.stringify(body) }),
  deleteUnit: (subjectId: string, unitId: string) =>
    request<SubjectItem>(`/api/subjects/${subjectId}/units/${unitId}`, { method: 'DELETE' }),
  createTopic: (subjectId: string, unitId: string, body: { title: string; order_index?: number }) =>
    request<SubjectItem>(`/api/subjects/${subjectId}/units/${unitId}/topics`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateTopicCoverage: (topicId: string, coverage_status: string) =>
    request(`/api/subjects/topics/${topicId}/coverage`, {
      method: 'PATCH',
      body: JSON.stringify({ coverage_status, is_estimated_coverage: false }),
    }),
  uploadSubjectDocument: (subjectId: string, formData: FormData) =>
    request<UploadedDocumentItem>(`/api/subjects/${subjectId}/documents`, {
      method: 'POST',
      body: formData,
    }),
  uploadSubjectDocumentWithProgress: (
    subjectId: string,
    formData: FormData,
    onUploadProgress: (pct: number) => void,
  ) =>
    new Promise<UploadedDocumentItem & { duplicate_detected?: boolean; syllabus_draft_id?: string | null }>(
      (resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${getApiBaseUrl()}/api/subjects/${subjectId}/documents`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(95, Math.round((ev.loaded / ev.total) * 95));
            onUploadProgress(pct);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            onUploadProgress(100);
            try {
              resolve(JSON.parse(xhr.responseText));
            } catch {
              reject(new Error('Invalid server response'));
            }
          } else {
            reject(new Error(xhr.responseText || `Upload failed (${xhr.status})`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading PDF.'));
        xhr.send(formData);
      },
    ),
  listAllDocuments: () => request<UploadedDocumentItem[]>('/api/subjects/documents/all'),
  deleteSubjectDocument: (docId: string) =>
    request<{ deleted: boolean }>(`/api/subjects/documents/${docId}`, { method: 'DELETE' }),
  searchSubjectRag: (subjectId: string, q: string) =>
    request<{ verified_found: boolean; hits: Array<Record<string, unknown>> }>(
      `/api/subjects/${subjectId}/search?q=${encodeURIComponent(q)}`,
    ),

  // Audio & Teacher Voice
  getAudioDevices: () =>
    request<{ devices: AudioDeviceItem[]; stt: { installed: boolean; model_size: string; engine: string } }>(
      '/api/audio/devices',
    ),
  testMicrophone: (wavBlob: Blob) => {
    const fd = new FormData();
    fd.append('file', wavBlob, 'mic_test.wav');
    return request<{
      rms_level: number;
      noise_floor: number;
      snr_db: number;
      vad_speech_ratio: number;
      has_speech: boolean;
      duration_sec: number;
    }>('/api/audio/test-microphone', { method: 'POST', body: fd });
  },
  listVoiceProfiles: () => request<VoiceProfileItem[]>('/api/audio/voice-profiles'),
  enrollVoiceProfile: (teacherName: string, consentGiven: boolean, wavBlob: Blob) => {
    const fd = new FormData();
    fd.append('teacher_name', teacherName);
    fd.append('consent_given', String(consentGiven));
    fd.append('file', wavBlob, 'enrollment.wav');
    return request<VoiceProfileItem>('/api/audio/voice-profiles/enroll', { method: 'POST', body: fd });
  },
  reenrollVoiceProfile: (profileId: string, consentGiven: boolean, wavBlob: Blob, teacherName?: string) => {
    const fd = new FormData();
    fd.append('consent_given', String(consentGiven));
    if (teacherName) fd.append('teacher_name', teacherName);
    fd.append('file', wavBlob, 'reenrollment.wav');
    return request<VoiceProfileItem>(`/api/audio/voice-profiles/${profileId}`, { method: 'PUT', body: fd });
  },
  deleteVoiceProfile: (id: string) =>
    request<{ deleted: boolean }>(`/api/audio/voice-profiles/${id}`, { method: 'DELETE' }),
  verifyVoiceSample: (profileId: string, wavBlob: Blob, threshold = 0.62) => {
    const fd = new FormData();
    fd.append('profile_id', profileId);
    fd.append('threshold', String(threshold));
    fd.append('file', wavBlob, 'verify-sample.wav');
    return request<{
      speaker_label: string;
      confidence: number;
      is_uncertain: boolean;
      model_used: string;
      status_code: string;
      ptavo_status: string;
      teacher_detected: boolean;
      has_speech: boolean;
      snr_db: number;
      speech_probability: number;
      vad_backend?: string;
      recommended_threshold: number;
      reason: string;
      overlap_suspected: boolean;
    }>('/api/audio/verify-sample', { method: 'POST', body: fd });
  },

  // Lectures
  listLectures: (params?: { q?: string; subject_id?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.subject_id) qs.set('subject_id', params.subject_id);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<LectureSummary[]>(`/api/lectures${suffix}`);
  },
  createLecture: (body: Record<string, unknown>) =>
    request<{ session: LectureSummary; canonical_document: CanonicalLectureDocument }>('/api/lectures', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getLectureDetail: (sessionId: string) =>
    request<{
      session: LectureSummary;
      transcripts: TranscriptSegmentItem[];
      canonical_document: CanonicalLectureDocument;
    }>(`/api/lectures/${sessionId}`),
  updateLectureState: (sessionId: string, body: Record<string, unknown>) =>
    request<{ session: LectureSummary; canonical_document: CanonicalLectureDocument }>(
      `/api/lectures/${sessionId}/state`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  deleteLecture: (sessionId: string) =>
    request<{ deleted: boolean }>(`/api/lectures/${sessionId}`, { method: 'DELETE' }),
  getScreenControl: (sessionId: string) =>
    request<import('../types/liveclass').ScreenOrchestrationState>(
      `/api/lectures/${sessionId}/screen-control`,
    ),
  updateScreenControl: (sessionId: string, payload: Record<string, unknown>) =>
    request<import('../types/liveclass').ScreenOrchestrationState>(
      `/api/lectures/${sessionId}/screen-control`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  sendAudioChunk: (
    sessionId: string,
    chunkIndex: number,
    startSec: number,
    endSec: number,
    wavBlob: Blob,
  ) => {
    const fd = new FormData();
    fd.append('chunk_index', String(chunkIndex));
    fd.append('start_sec', String(startSec));
    fd.append('end_sec', String(endSec));
    fd.append('file', wavBlob, `chunk_${chunkIndex}.wav`);
    return request<Record<string, unknown>>(`/api/lectures/${sessionId}/audio-chunk`, {
      method: 'POST',
      body: fd,
    });
  },
  sendTranscriptText: (
    sessionId: string,
    body: {
      text: string;
      start_sec?: number;
      end_sec?: number;
      speaker_label?: 'teacher' | 'other' | 'uncertain';
      speaker_confidence?: number;
      trigger_ai?: boolean;
    },
  ) =>
    request<{ segment: TranscriptSegmentItem; generated?: Record<string, unknown> }>(
      `/api/lectures/${sessionId}/transcript`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  triggerGenerateNow: (sessionId: string) =>
    request<{ ok: boolean; canonical_document?: CanonicalLectureDocument; error?: string }>(
      `/api/lectures/${sessionId}/generate-now`,
      { method: 'POST' },
    ),
  correctTranscript: (
    sessionId: string,
    segmentId: string,
    body: { corrected_text: string; speaker_label?: string },
  ) =>
    request(`/api/lectures/${sessionId}/transcript/${segmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  updateContentSection: (sessionId: string, contentId: string, body: Record<string, unknown>) =>
    request<CanonicalLectureDocument>(`/api/lectures/${sessionId}/content/${contentId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteContentSection: (sessionId: string, contentId: string) =>
    request<CanonicalLectureDocument>(`/api/lectures/${sessionId}/content/${contentId}`, {
      method: 'DELETE',
    }),

  // Documents & Reports
  generateLecturePdf: (sessionId: string, diagramPngs?: Record<string, string>) =>
    request<{
      id: string;
      session_id: string;
      title: string;
      page_count: number;
      file_size_bytes: number;
      created_at: string;
    }>(`/api/documents/lectures/${sessionId}/generate-pdf`, {
      method: 'POST',
      body: JSON.stringify({ diagram_pngs: diagramPngs || {} }),
    }),
  exportVisualizationsPdf: (
    sessionId: string,
    payload?: {
      boards?: Array<{ title: string; topic: string; png_data_url?: string }>;
      diagram_pngs?: Record<string, string>;
    },
  ) =>
    request<{
      id: string;
      session_id: string;
      doc_kind: string;
      title: string;
      page_count: number;
      file_size_bytes: number;
      created_at: string;
    }>(`/api/documents/lectures/${sessionId}/export-visualizations-pdf`, {
      method: 'POST',
      body: JSON.stringify({
        boards: payload?.boards || [],
        diagram_pngs: payload?.diagram_pngs || {},
      }),
    }),
  exportCompletePdf: (sessionId: string, diagramPngs?: Record<string, string>) =>
    request<{
      id: string;
      session_id: string;
      title: string;
      page_count: number;
      file_size_bytes: number;
      created_at: string;
    }>(`/api/documents/lectures/${sessionId}/export-complete-pdf`, {
      method: 'POST',
      body: JSON.stringify({ diagram_pngs: diagramPngs || {} }),
    }),
  listGeneratedPdfs: () =>
    request<
      Array<{
        id: string;
        session_id: string;
        lecture_title: string;
        teacher_name: string;
        doc_kind: string;
        title: string;
        page_count: number;
        file_size_bytes: number;
        created_at: string;
      }>
    >('/api/documents/pdfs'),
  deleteGeneratedPdf: (pdfId: string) =>
    request<{ deleted: boolean }>(`/api/documents/pdfs/${pdfId}`, { method: 'DELETE' }),
  generateReport: (sessionId: string) =>
    request(`/api/documents/lectures/${sessionId}/report`, { method: 'POST' }),
  listReports: () =>
    request<{
      reports: Array<{
        id: string;
        session_id: string;
        report_data: Record<string, unknown>;
        syllabus_progress_pct: number;
        is_estimated_coverage: boolean;
        approval_status: 'pending_review' | 'approved' | 'needs_revision';
        remarks: string;
        updated_at: string;
      }>;
      erp_logs: Array<{
        id: string;
        report_id: string;
        endpoint_url: string;
        status_code?: number;
        status: string;
        response_summary: string;
        submitted_by: string;
        created_at: string;
      }>;
    }>('/api/documents/reports'),
  updateReportApproval: (reportId: string, approval_status: string, remarks: string) =>
    request(`/api/documents/reports/${reportId}/approval`, {
      method: 'PATCH',
      body: JSON.stringify({ approval_status, remarks }),
    }),
  submitReportToErp: (reportId: string) =>
    request<{ status: string; status_code?: number; response_summary: string }>(
      `/api/documents/reports/${reportId}/submit-erp`,
      { method: 'POST' },
    ),

  // Settings & AI Providers
  getSettings: () => request<Record<string, Record<string, unknown>>>('/api/settings'),
  updateSettings: (body: Record<string, unknown>) =>
    request<Record<string, Record<string, unknown>>>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  listProviders: () => request<AIProviderConfigItem[]>('/api/settings/providers'),
  updateProvider: (body: Record<string, unknown>) =>
    request<AIProviderConfigItem[]>('/api/settings/providers', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  testProvider: (provider: string) =>
    request<{ provider: string; status: string; message: string; models: string[] }>(
      `/api/settings/providers/${provider}/test`,
      { method: 'POST' },
    ),
  getDiagnostics: () => request<Record<string, unknown>>('/api/settings/diagnostics'),
  createBackup: () => request<{ backup_path: string; filename: string }>('/api/settings/backup', { method: 'POST' }),
  testErp: (endpoint_url: string, auth_token: string) =>
    request<{ reachable: boolean; status_code?: number; detail?: string }>('/api/settings/erp/test', {
      method: 'POST',
      body: JSON.stringify({ endpoint_url, auth_token }),
    }),

  // SA-PCG (Syllabus-Anchored Progressive Concept Graph) & Question Mapping
  buildConceptGraph: (subjectId: string) =>
    request<SubjectConceptGraph>(`/api/sapcg/subjects/${subjectId}/graph/build`, { method: 'POST' }),
  getConceptGraph: (subjectId: string, sessionId?: string) =>
    request<SubjectConceptGraph>(
      `/api/sapcg/subjects/${subjectId}/graph${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ''}`,
    ),
  createConceptNode: (subjectId: string, body: Record<string, unknown>) =>
    request<SubjectConceptGraph>(`/api/sapcg/subjects/${subjectId}/concepts`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateConceptNode: (conceptId: string, body: Record<string, unknown>) =>
    request<SubjectConceptGraph>(`/api/sapcg/concepts/${conceptId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteConceptNode: (conceptId: string) =>
    request<SubjectConceptGraph>(`/api/sapcg/concepts/${conceptId}`, { method: 'DELETE' }),
  createConceptRelationship: (subjectId: string, body: Record<string, unknown>) =>
    request<SubjectConceptGraph>(`/api/sapcg/subjects/${subjectId}/relationships`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewConceptRelationship: (
    relId: string,
    body: { approval_status: 'approved' | 'rejected'; relationship_label?: string },
  ) =>
    request<SubjectConceptGraph>(`/api/sapcg/relationships/${relId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listLectureAlignments: (sessionId: string) =>
    request<ConceptAlignmentEvidenceItem[]>(`/api/sapcg/lectures/${sessionId}/alignments`),
  reviewAlignment: (
    evidenceId: string,
    body: {
      action: 'confirm' | 'reject' | 'correct';
      corrected_concept_id?: string;
      target_coverage_state?: 'pending' | 'partial' | 'covered';
    },
  ) =>
    request<{ evidence_id: string; approval_status: string; concept_id?: string; coverage_state?: string }>(
      `/api/sapcg/alignments/${evidenceId}/review`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listSubjectQuestions: (subjectId: string) =>
    request<SubjectQuestionsResponse>(`/api/sapcg/subjects/${subjectId}/questions`),
  remapQuestion: (questionId: string, conceptId: string) =>
    request(`/api/sapcg/questions/${questionId}/map`, {
      method: 'POST',
      body: JSON.stringify({ concept_id: conceptId, is_teacher_verified: true }),
    }),
  approveQuestion: (questionId: string, approved = true) =>
    request(`/api/sapcg/questions/${questionId}/approve?approved=${approved}`, { method: 'PATCH' }),
  generatePracticeQuestions: (
    subjectId: string,
    body: { concept_id?: string; count?: number; marks?: number },
  ) =>
    request<{ generated: Array<Record<string, unknown>> }>(
      `/api/sapcg/subjects/${subjectId}/practice-questions/generate`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  deleteQuestion: (questionId: string) =>
    request(`/api/sapcg/questions/${questionId}`, { method: 'DELETE' }),

  // Wireless Smartphone Microphone
  createWirelessPairing: (body: {
    lecture_session_id?: string | null;
    lecture_title?: string;
    ttl_minutes?: number;
  }) =>
    request<WirelessMicPairingState>('/api/wireless-mic/pairings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getWirelessPairing: (pairingId: string) =>
    request<WirelessMicPairingState>(`/api/wireless-mic/pairings/${pairingId}`),
  bindWirelessPairing: (
    pairingId: string,
    body: { lecture_session_id: string; lecture_title?: string },
  ) =>
    request<WirelessMicPairingState>(`/api/wireless-mic/pairings/${pairingId}/bind-lecture`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  disconnectWirelessPhone: (pairingId: string, revoke = false) =>
    request<WirelessMicPairingState>(
      `/api/wireless-mic/pairings/${pairingId}/disconnect?revoke=${revoke}`,
      { method: 'POST' },
    ),
  reportWirelessTelemetry: (
    pairingId: string,
    body: {
      latency_ms?: number;
      packet_loss_pct?: number;
      audio_level?: number;
      transport?: string;
      mic_active?: boolean;
      verification_status?: string;
      verification_detail?: string;
    },
  ) =>
    request<WirelessMicPairingState>(`/api/wireless-mic/pairings/${pairingId}/telemetry`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Classes, Sections, Timetables, Reminders & Syllabus Draft Review
  listClasses: () => request<Array<Record<string, unknown>>>('/api/classes'),
  createClass: (body: { name: string; academic_year?: string; institution_name?: string; department?: string }) =>
    request<Record<string, unknown>>('/api/classes', { method: 'POST', body: JSON.stringify(body) }),
  createSection: (classId: string, body: { name: string; teacher_name?: string }) =>
    request<Record<string, unknown>>(`/api/classes/${classId}/sections`, { method: 'POST', body: JSON.stringify(body) }),
  assignSubjectToSection: (sectionId: string, body: { subject_id: string; teacher_name?: string }) =>
    request<Record<string, unknown>>(`/api/classes/sections/${sectionId}/assign-subject`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSectionProgress: (sectionId: string, subjectId: string) =>
    request<Record<string, unknown>>(`/api/classes/sections/${sectionId}/progress?subject_id=${encodeURIComponent(subjectId)}`),
  getSectionNextConcept: (sectionId: string, subjectId: string) =>
    request<Record<string, unknown>>(`/api/classes/sections/${sectionId}/next-concept?subject_id=${encodeURIComponent(subjectId)}`),
  listTimetable: () => request<Array<Record<string, unknown>>>('/api/classes/timetable'),
  createTimetableSlot: (body: {
    class_id: string;
    section_id: string;
    subject_id: string;
    day_of_week: number;
    start_time: string;
    end_time?: string;
    reminder_minutes_before?: number;
  }) => request<Record<string, unknown>>('/api/classes/timetable', { method: 'POST', body: JSON.stringify(body) }),
  deleteTimetableSlot: (slotId: string) =>
    request<{ deleted: boolean }>(`/api/classes/timetable/${slotId}`, { method: 'DELETE' }),
  getUpcomingReminders: () =>
    request<{
      has_timetable: boolean;
      reminders: Array<Record<string, unknown>>;
      todays_classes: Array<Record<string, unknown>>;
    }>('/api/classes/reminders/upcoming'),
  listSyllabusDrafts: (subjectId: string) =>
    request<Array<Record<string, unknown>>>(`/api/subjects/${subjectId}/syllabus-drafts`),
  updateSyllabusDraft: (draftId: string, body: { hierarchy: unknown[]; source_scope?: string }) =>
    request<Record<string, unknown>>(`/api/subjects/syllabus-drafts/${draftId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  approveSyllabusDraft: (draftId: string, body?: { hierarchy?: unknown[]; reviewed_by?: string }) =>
    request<Record<string, unknown>>(`/api/subjects/syllabus-drafts/${draftId}/approve`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  reprocessDocument: (docId: string) =>
    request<Record<string, unknown>>(`/api/subjects/documents/${docId}/reprocess`, { method: 'POST' }),
  listUnclassifiedSuggestions: (sessionId: string) =>
    request<Array<Record<string, unknown>>>(`/api/classes/lectures/${sessionId}/unclassified`),
  resolveUnclassifiedSuggestion: (suggestionId: string, body: { action: 'approve' | 'map' | 'reject'; title?: string; concept_id?: string }) =>
    request<Record<string, unknown>>(`/api/classes/unclassified/${suggestionId}/resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
