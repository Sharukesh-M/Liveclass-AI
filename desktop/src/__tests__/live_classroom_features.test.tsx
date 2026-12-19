import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/ToastContext';
import { LiveClassroomPage } from '@/pages/LiveClassroomPage';
import { renderBoardToPng } from '@/utils/visualizationExport';
import type { CanonicalLectureDocument } from '@/types/liveclass';

const mockGetLectureDetail = vi.fn();
const mockListLectureAlignments = vi.fn();
const mockGenerateLecturePdf = vi.fn();
const mockExportVisualizationsPdf = vi.fn();
const mockUpdateLectureState = vi.fn();
const mockCreateWirelessPairing = vi.fn();
const mockGetWirelessPairing = vi.fn();
const mockBindWirelessPairing = vi.fn();
const mockDisconnectWirelessPhone = vi.fn();
const mockReportWirelessTelemetry = vi.fn();

vi.mock('@/services/api', () => ({
  getApiBaseUrl: () => 'http://127.0.0.1:8765',
  getWsUrl: () => 'ws://127.0.0.1:8765/ws/lecture/sess-1',
  api: {
    getLectureDetail: (...args: unknown[]) => mockGetLectureDetail(...args),
    listLectureAlignments: (...args: unknown[]) => mockListLectureAlignments(...args),
    generateLecturePdf: (...args: unknown[]) => mockGenerateLecturePdf(...args),
    exportVisualizationsPdf: (...args: unknown[]) => mockExportVisualizationsPdf(...args),
    updateLectureState: (...args: unknown[]) => mockUpdateLectureState(...args),
    createWirelessPairing: (...args: unknown[]) => mockCreateWirelessPairing(...args),
    getWirelessPairing: (...args: unknown[]) => mockGetWirelessPairing(...args),
    bindWirelessPairing: (...args: unknown[]) => mockBindWirelessPairing(...args),
    disconnectWirelessPhone: (...args: unknown[]) => mockDisconnectWirelessPhone(...args),
    reportWirelessTelemetry: (...args: unknown[]) => mockReportWirelessTelemetry(...args),
  },
}));

vi.mock('@/hooks/useLectureSocket', () => ({
  useLectureSocket: () => ({ connected: true }),
}));

vi.mock('@/hooks/useWavRecorder', () => ({
  useWavRecorder: () => ({
    recording: false,
    paused: false,
    volumeLevel: 0,
    error: null,
    start: vi.fn(),
    startFromStream: vi.fn(),
    stop: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    recordOneShot: vi.fn(),
  }),
}));

const sampleDoc: CanonicalLectureDocument = {
  session_id: 'sess-1',
  metadata: {
    title: 'NLP Foundations',
    institution_name: 'National Institute',
    department: 'CSE',
    class_year: 'Year 4',
    subject_name: 'Natural Language Processing',
    subject_code: 'CS410',
    unit_title: 'Unit 1',
    chapter: 'Ch 1',
    teacher_name: 'Dr. Sen',
    lecture_date: '2026-12-17',
    start_time: '09:00',
    end_time: '',
    actual_duration_sec: 300,
    language: 'en',
    status: 'live',
    active_board_index: 0,
  },
  topics_covered: ['Definition of NLP', 'NLP Architecture'],
  references: [],
  sections: [
    {
      id: 'sec-1',
      order_index: 0,
      topic: 'Definition of NLP',
      subtopic: 'Intro',
      title: 'What is NLP',
      content_type: 'definition',
      priority: 8,
      explanation: 'Natural Language Processing bridges human language and computation.',
      definitions: [{ term: 'NLP', definition: 'AI branch analyzing natural human text and speech.' }],
      bullet_points: ['Tokenization', 'Syntactic parsing'],
      examples: [],
      formula: null,
      visualization: null,
      comparison_data: null,
      references: [],
      source_type: 'teacher_explanation',
      confidence: 0.92,
      timestamp: 10,
      layout_hint: 'DefinitionLayout',
      approval_status: 'approved',
    },
    {
      id: 'sec-2',
      order_index: 1,
      topic: 'NLP Architecture',
      subtopic: 'Pipeline',
      title: 'Encoder Stack Architecture',
      content_type: 'architecture',
      priority: 8,
      explanation: 'Token embeddings flow into multi-head attention blocks.',
      definitions: [],
      bullet_points: ['Self-attention', 'Feed-forward layers'],
      examples: [],
      formula: null,
      visualization: null,
      comparison_data: null,
      references: [],
      source_type: 'teacher_explanation',
      confidence: 0.9,
      timestamp: 45,
      layout_hint: 'ArchitectureLayout',
      approval_status: 'approved',
    },
  ],
};

describe('LiveClassroomPage Voice Status, Board Switching, and Separate Downloads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListLectureAlignments.mockResolvedValue([]);
    mockGetLectureDetail.mockResolvedValue({
      session: {
        id: 'sess-1',
        subject_id: 'sub-1',
        subject_name: 'Natural Language Processing',
        subject_code: 'CS410',
        chapter: 'Ch 1',
        institution_name: 'National Institute',
        department: 'CSE',
        class_year: 'Year 4',
        teacher_name: 'Dr. Sen',
        title: 'NLP Foundations',
        lecture_date: '2026-12-17',
        start_time: '09:00',
        end_time: '',
        planned_duration_min: 60,
        actual_duration_sec: 300,
        ai_provider: 'ollama',
        ai_model: 'llama3.2',
        language: 'en',
        status: 'live',
        layout_frozen: false,
        teacher_voice_filtering: true,
        voice_confidence_threshold: 0.62,
        noise_suppression_enabled: true,
        speaker_profile_id: null,
        manual_speaker_fallback: false,
        active_board_index: 0,
        manual_layout_overrides: {},
        ocr_enabled: false,
        allow_general_llm_fallback: true,
        notes_count: 2,
        created_at: '2026-12-17T09:00:00Z',
      },
      transcripts: [],
      canonical_document: sampleDoc,
    });
    mockUpdateLectureState.mockImplementation((_id: string, patch: Record<string, unknown>) =>
      Promise.resolve({
        session: {
          id: 'sess-1',
          subject_name: 'Natural Language Processing',
          subject_code: 'CS410',
          chapter: 'Ch 1',
          institution_name: 'National Institute',
          department: 'CSE',
          class_year: 'Year 4',
          teacher_name: 'Dr. Sen',
          title: 'NLP Foundations',
          lecture_date: '2026-12-17',
          start_time: '09:00',
          end_time: '',
          planned_duration_min: 60,
          actual_duration_sec: 300,
          ai_provider: 'ollama',
          ai_model: 'llama3.2',
          language: 'en',
          status: 'live',
          layout_frozen: false,
          teacher_voice_filtering: true,
          voice_confidence_threshold: 0.62,
          noise_suppression_enabled: true,
          speaker_profile_id: null,
          manual_speaker_fallback: Boolean(patch.manual_speaker_fallback),
          active_board_index: Number(patch.active_board_index ?? 0),
          manual_layout_overrides: {},
          ocr_enabled: false,
          allow_general_llm_fallback: true,
          notes_count: 2,
          created_at: '2026-12-17T09:00:00Z',
        },
        canonical_document: sampleDoc,
      }),
    );
    mockGenerateLecturePdf.mockResolvedValue({
      id: 'pdf-review-1',
      session_id: 'sess-1',
      title: 'NLP Foundations — Academic Notes',
      page_count: 2,
      file_size_bytes: 12000,
      created_at: '2026-12-17T10:00:00Z',
    });
    mockExportVisualizationsPdf.mockResolvedValue({
      id: 'pdf-viz-1',
      session_id: 'sess-1',
      doc_kind: 'visualizations',
      title: 'NLP Foundations — Visualizations',
      page_count: 2,
      file_size_bytes: 22000,
      created_at: '2026-12-17T10:01:00Z',
    });
    mockCreateWirelessPairing.mockResolvedValue({
      pairing_id: 'pair-123',
      pairing_token: 'tok-abc',
      desktop_secret: 'sec-xyz',
      lecture_session_id: 'sess-1',
      lecture_title: 'NLP Foundations',
      lan_ip: '192.168.1.50',
      gateway_port: 8766,
      gateway_active: true,
      gateway_protocol: 'https',
      mobile_url: 'https://192.168.1.50:8766/mobile-mic?pid=pair-123&token=tok-abc',
      qr_svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      status: 'waiting',
      phone_connected: false,
      mic_active: false,
      transport: 'idle',
      phone_label: '',
      latency_ms: 0,
      packet_loss_pct: 0,
      audio_level: 0,
      connection_quality: 'disconnected',
      verification_status: 'no_teacher_speech',
      verification_detail: 'Waiting for audio',
      expires_at: '2026-12-17T12:00:00Z',
    });
    mockBindWirelessPairing.mockResolvedValue({});
    mockReportWirelessTelemetry.mockResolvedValue({});
    vi.spyOn(window, 'open').mockImplementation(() => null);
  });

  it('shows live voice verification status, switches boards cleanly, and exposes separate downloads', async () => {
    render(
      <ToastProvider>
        <LiveClassroomPage
          sessionId="sess-1"
          onSessionCompleted={vi.fn()}
          onStartNewClick={vi.fn()}
        />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('live-voice-verification-pill')).toBeInTheDocument();
    });

    // Missing voice enrollment must warn instead of silently pretending verification passed
    expect(screen.getByTestId('live-voice-verification-pill')).toHaveTextContent(
      'Voice verification unavailable',
    );

    // Teacher starts at Board 1 / 2 and switches cleanly to Board 2 / 2, then Back, then Jump to Latest
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 1 / 2');
    fireEvent.click(screen.getByRole('button', { name: /jump to latest \(board 2\)/i }));
    await waitFor(() => {
      expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 2 / 2');
      expect(mockUpdateLectureState).toHaveBeenCalledWith('sess-1', { active_board_index: 1 });
    });

    // Previous moves back to Board 1, and Next returns to Board 2
    fireEvent.click(screen.getByRole('button', { name: /previous board/i }));
    await waitFor(() => {
      expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 1 / 2');
    });
    fireEvent.click(screen.getByRole('button', { name: /next board/i }));
    await waitFor(() => {
      expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 2 / 2');
      expect(mockUpdateLectureState).toHaveBeenCalledWith('sess-1', { active_board_index: 1 });
    });

    // Two distinct download controls: Download Lecture Review & Download Visualizations
    const reviewBtn = screen.getByRole('button', { name: /download lecture review/i });
    const vizBtn = screen.getByRole('button', { name: /download visualizations/i });
    expect(reviewBtn).toBeInTheDocument();
    expect(vizBtn).toBeInTheDocument();

    // Existing Lecture Review download remains functional
    fireEvent.click(reviewBtn);
    await waitFor(() => {
      expect(mockGenerateLecturePdf).toHaveBeenCalledWith('sess-1', expect.any(Object));
    });

    // Separate Visualizations modal lists both multi-page Landscape PDF and per-board PNG export
    fireEvent.click(vizBtn);
    expect(screen.getByText(/Download Lecture Visualizations/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download all boards \(landscape pdf\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download current board \(#2\)/i })).toBeInTheDocument();
    expect(screen.getByText(/Board 1: What is NLP/i)).toBeInTheDocument();
    expect(screen.getByText(/Board 2: Encoder Stack Architecture/i)).toBeInTheDocument();
  });

  it('renders an individual board to high-res PNG preserving title and filename cleanly', async () => {
    const fakeCtx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      measureText: (t: string) => ({ width: t.length * 8 }),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      fillText: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'canvas') {
        (el as HTMLCanvasElement).getContext = (() => fakeCtx) as unknown as HTMLCanvasElement['getContext'];
        (el as HTMLCanvasElement).toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
        (el as HTMLCanvasElement).toBlob = (cb) => cb(new Blob(['png'], { type: 'image/png' }));
      }
      return el;
    });

    const board = {
      pageNumber: 1,
      topic: 'Definition of NLP',
      sections: [
        {
          section: sampleDoc.sections[0],
          decision: {
            template: 'DefinitionLayout' as const,
            splitDirection: 'stacked' as const,
            primarySpan: 'top-center' as const,
            complexityWeight: 2,
          },
        },
      ],
    };

    const rendered = await renderBoardToPng(sampleDoc, board, 2, {});
    expect(rendered.boardNumber).toBe(1);
    expect(rendered.title).toBe('What is NLP');
    expect(rendered.filename).toBe('NLP_Foundations_Board_1_What_is_NLP.png');
    expect(rendered.dataUrl).toContain('data:image/png;base64,');
    expect(rendered.blob.size).toBeGreaterThan(0);

    vi.restoreAllMocks();
  });

  it('switches cleanly to Wireless Phone QR pairing mode and falls back to Laptop Mic without stopping lecture', async () => {
    render(
      <ToastProvider>
        <LiveClassroomPage
          sessionId="sess-1"
          onSessionCompleted={vi.fn()}
          onStartNewClick={vi.fn()}
        />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /phone qr/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /phone qr/i }));

    await waitFor(() => {
      expect(mockCreateWirelessPairing).toHaveBeenCalledWith(
        expect.objectContaining({ lecture_session_id: 'sess-1' }),
      );
      expect(screen.getByLabelText('Smartphone Pairing QR Code')).toBeInTheDocument();
      expect(screen.getByText(/https:\/\/192\.168\.1\.50:8766\/mobile-mic/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /use laptop mic/i }));
    await waitFor(() => {
      expect(mockUpdateLectureState).toHaveBeenCalledWith(
        'sess-1',
        expect.objectContaining({ audio_source_mode: 'laptop' }),
      );
    });
  });
});
