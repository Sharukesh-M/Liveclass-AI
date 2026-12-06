import type {
  AIProviderConfigItem,
  AudioDeviceItem,
  CanonicalLectureDocument,
  DashboardSummary,
  LectureSummary,
  SubjectItem,
  TranscriptSegmentItem,
  UploadedDocumentItem,
  VoiceProfileItem,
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
  deleteVoiceProfile: (id: string) =>
    request<{ deleted: boolean }>(`/api/audio/voice-profiles/${id}`, { method: 'DELETE' }),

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
};
