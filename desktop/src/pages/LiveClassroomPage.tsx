import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  Edit3,
  FileText,
  GitBranch,
  HelpCircle,
  Image as ImageIcon,
  Laptop,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  Pause,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Unlock,
  Wifi,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { WirelessMicPairingPanel } from '@/components/audio/WirelessMicPairingPanel';
import {
  AudioVisualizer,
  ConfirmationDialog,
  EmptyState,
  LoadingState,
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { ConceptGraphPanel } from '@/components/visuals/ConceptGraphPanel';
import { svgMarkupToPngDataUrl } from '@/components/visuals/DiagramRenderer';
import { useLectureSocket } from '@/hooks/useLectureSocket';
import { useAdaptiveScreen } from '@/hooks/useAdaptiveScreen';
import { useWavRecorder } from '@/hooks/useWavRecorder';
import { useWirelessMicHost } from '@/hooks/useWirelessMicHost';
import { IDLEBoardComposer } from '@/layouts/idle/IDLEBoardComposer';
import type { BoardPage, LayoutTemplateKind } from '@/layouts/idle/engine';
import { api, getApiBaseUrl } from '@/services/api';
import {
  collectDiagramPngsForDocument,
  downloadBlobFile,
  downloadUrlFile,
  renderBoardToPng,
} from '@/utils/visualizationExport';
import type {
  AudioSourceMode,
  CanonicalLectureDocument,
  CanonicalSection,
  ConceptAlignmentEvidenceItem,
  LectureSummary,
  PageId,
  SubjectConceptGraph,
  ScreenOrchestrationState,
  TranscriptSegmentItem,
  WirelessMicPairingState,
} from '@/types/liveclass';

interface LiveClassroomPageProps {
  sessionId: string | null;
  onSessionCompleted: (sessionId: string) => void;
  onStartNewClick: () => void;
  onNavigate?: (page: PageId) => void;
}

interface PipelineStage {
  key: string;
  label: string;
  status: 'idle' | 'active' | 'done' | 'warning';
  detail: string;
}

type VoiceVerificationState =
  | 'teacher_detected'
  | 'verifying_speaker'
  | 'registered_teacher_verified'
  | 'uncertain_speaker'
  | 'unregistered_voice_ignored'
  | 'no_teacher_speech'
  | 'verification_unavailable'
  | 'microphone_disconnected'
  | 'audio_processing_error'
  | 'manual_fallback_active';

const VOICE_STATUS_META: Record<
  VoiceVerificationState,
  { label: string; cls: string; badgeVariant: 'success' | 'warning' | 'brand' | 'neutral' }
> = {
  teacher_detected: {
    label: 'Teacher detected',
    cls: 'border-brand-roseGold/50 bg-brand-blush text-brand-roseGold',
    badgeVariant: 'brand',
  },
  verifying_speaker: {
    label: 'Verifying speaker',
    cls: 'border-brand-teaRose bg-brand-blush/60 text-ink-secondary',
    badgeVariant: 'brand',
  },
  registered_teacher_verified: {
    label: 'Registered teacher verified',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    badgeVariant: 'success',
  },
  uncertain_speaker: {
    label: 'Uncertain speaker',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
    badgeVariant: 'warning',
  },
  unregistered_voice_ignored: {
    label: 'Unregistered voice ignored',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
    badgeVariant: 'warning',
  },
  no_teacher_speech: {
    label: 'Teacher not detected',
    cls: 'border-brand-teaRose/70 bg-white text-ink-muted',
    badgeVariant: 'neutral',
  },
  verification_unavailable: {
    label: 'Voice verification unavailable',
    cls: 'border-rose-200 bg-rose-50 text-brand-radicalRed',
    badgeVariant: 'warning',
  },
  microphone_disconnected: {
    label: 'Microphone disconnected',
    cls: 'border-rose-200 bg-rose-50 text-brand-radicalRed',
    badgeVariant: 'warning',
  },
  audio_processing_error: {
    label: 'Audio processing error',
    cls: 'border-rose-200 bg-rose-50 text-brand-radicalRed',
    badgeVariant: 'warning',
  },
  manual_fallback_active: {
    label: 'Manual all-speaker fallback active',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
    badgeVariant: 'warning',
  },
};

export const LiveClassroomPage: React.FC<LiveClassroomPageProps> = ({
  sessionId,
  onSessionCompleted,
  onStartNewClick,
  onNavigate,
}) => {
  const { notify } = useToast();
  const recorder = useWavRecorder();
  const wirelessHost = useWirelessMicHost();

  const [loading, setLoading] = useState(false);
  const [wirelessModalOpen, setWirelessModalOpen] = useState(false);
  const [session, setSession] = useState<LectureSummary | null>(null);
  const [canonical, setCanonical] = useState<CanonicalLectureDocument | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptSegmentItem[]>([]);
  const [alignments, setAlignments] = useState<ConceptAlignmentEvidenceItem[]>([]);
  const [activeConceptId, setActiveConceptId] = useState<string | null>(null);
  const [centerTab, setCenterTab] = useState<'visuals' | 'graph'>('visuals');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [projectorOpen, setProjectorOpen] = useState(false);
  const [manualOverrides, setManualOverrides] = useState<Record<string, LayoutTemplateKind>>({});
  const [boards, setBoards] = useState<BoardPage[]>([]);
  const [activeBoardIndex, setActiveBoardIndex] = useState(0);
  const [boardExpanded, setBoardExpanded] = useState(false);

  const adaptiveScreen = useAdaptiveScreen(sessionId, canonical, (nextScreenState) => {
    setCanonical((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, screen_state: nextScreenState };
      const targetIdx =
        nextScreenState.last_action === 'next_topic' && typeof nextScreenState.active_board_index === 'number'
          ? nextScreenState.active_board_index
          : activeBoardIndexRef.current;
      broadcastToProjector(updated, Boolean(session?.layout_frozen), targetIdx, manualOverridesRef.current);
      return updated;
    });
    if (nextScreenState.last_action === 'next_topic' && typeof nextScreenState.active_board_index === 'number') {
      setActiveBoardIndex(nextScreenState.active_board_index);
    }
  });

  // Live Teacher Voice Verification state
  const [voiceStatus, setVoiceStatus] = useState<VoiceVerificationState>('no_teacher_speech');
  const [voiceStatusDetail, setVoiceStatusDetail] = useState('Waiting for registered teacher voice input');
  const [ignoredVoicesCount, setIgnoredVoicesCount] = useState(0);
  const [recalibratingVoice, setRecalibratingVoice] = useState(false);

  // Visualization export modal state
  const [vizModalOpen, setVizModalOpen] = useState(false);
  const [exportingVizPdf, setExportingVizPdf] = useState(false);
  const [exportingBoardIdx, setExportingBoardIdx] = useState<number | null>(null);

  // Manual dictation / fallback speech entry
  const [speechInput, setSpeechInput] = useState('');
  const [sendingSpeech, setSendingSpeech] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);

  // Editing states
  const [editingSeg, setEditingSeg] = useState<TranscriptSegmentItem | null>(null);
  const [editSegText, setEditSegText] = useState('');
  const [editSegSpeaker, setEditSegSpeaker] = useState<'teacher' | 'other' | 'uncertain'>('teacher');
  const [editingSec, setEditingSec] = useState<CanonicalSection | null>(null);
  const [editSecForm, setEditSecForm] = useState({ title: '', explanation: '', layout_hint: 'auto' });

  // Pipeline indicator state
  const [stages, setStages] = useState<PipelineStage[]>([
    { key: 'audio', label: 'Voice & Noise Filter', status: 'idle', detail: 'Waiting for audio' },
    { key: 'stt', label: 'Speech Recognition', status: 'idle', detail: 'Faster-Whisper ready' },
    { key: 'topic', label: 'Topic Detection', status: 'idle', detail: 'Monitoring continuity' },
    { key: 'rag', label: 'Hybrid RAG Retrieval', status: 'idle', detail: 'Textbook index ready' },
    { key: 'llm', label: 'Structured Generation', status: 'idle', detail: 'JSON validator active' },
    { key: 'viz', label: 'Diagram & Layout (IDLE)', status: 'idle', detail: 'Mermaid / KaTeX' },
  ]);

  const svgMapRef = useRef<Record<string, string>>({});
  const centerPanelRef = useRef<HTMLElement>(null);
  const prevBoardsCountRef = useRef<number>(0);
  const lastManualBoardSwitchRef = useRef<{ idx: number; ts: number } | null>(null);
  const canonicalRef = useRef(canonical);
  canonicalRef.current = canonical;
  const activeBoardIndexRef = useRef(activeBoardIndex);
  activeBoardIndexRef.current = activeBoardIndex;
  const manualOverridesRef = useRef(manualOverrides);
  manualOverridesRef.current = manualOverrides;

  const onSvgRendered = useCallback((contentId: string, svg: string) => {
    svgMapRef.current[contentId] = svg;
  }, []);

  const updateStage = (key: string, status: PipelineStage['status'], detail: string) => {
    setStages((prev) => prev.map((s) => (s.key === key ? { ...s, status, detail } : s)));
  };

  const broadcastToProjector = useCallback(
    (
      doc: CanonicalLectureDocument | null,
      frozen: boolean,
      boardIndex?: number,
      overrides?: Record<string, LayoutTemplateKind>,
    ) => {
      if (!doc) return;
      const payload = {
        canonical_document: doc,
        layout_frozen: frozen,
        active_board_index: boardIndex ?? activeBoardIndexRef.current,
        manual_overrides: overrides ?? manualOverridesRef.current,
      };
      try {
        const ch = new BroadcastChannel('liveclass-projector');
        ch.postMessage(payload);
        ch.close();
      } catch {
        // ignore if BroadcastChannel unsupported
      }
      window.liveclassElectron?.sendProjectorUpdate(payload);
    },
    [],
  );

  const loadLecture = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const [detail, alignList] = await Promise.all([
        api.getLectureDetail(sessionId),
        api.listLectureAlignments(sessionId).catch(() => [] as ConceptAlignmentEvidenceItem[]),
      ]);
      setSession(detail.session);
      setTranscripts(detail.transcripts);
      setCanonical(detail.canonical_document);
      setAlignments(alignList);
      setElapsedSec(detail.session.actual_duration_sec || 0);
      const initBoardIdx = detail.session.active_board_index ?? 0;
      const initOverrides = (detail.session.manual_layout_overrides || {}) as Record<
        string,
        LayoutTemplateKind
      >;
      setActiveBoardIndex(initBoardIdx);
      setManualOverrides(initOverrides);
      if (detail.session.wireless_pairing_id) {
        wirelessHost.attachExistingPairing(detail.session.wireless_pairing_id);
      }
      if (detail.session.manual_speaker_fallback) {
        setVoiceStatus('manual_fallback_active');
        setVoiceStatusDetail('Manual all-speaker fallback enabled by teacher.');
      } else if (detail.session.teacher_voice_filtering && !detail.session.speaker_profile_id) {
        setVoiceStatus('verification_unavailable');
        setVoiceStatusDetail('No enrolled teacher voice profile attached to this lecture.');
      } else {
        setVoiceStatus('no_teacher_speech');
        setVoiceStatusDetail('Ready — listening for enrolled teacher voice.');
      }
      broadcastToProjector(
        detail.canonical_document,
        detail.session.layout_frozen,
        initBoardIdx,
        initOverrides,
      );
    } catch (err) {
      notify('error', 'Failed to load lecture session', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [sessionId, broadcastToProjector, notify]);

  useEffect(() => {
    loadLecture();
  }, [loadLecture]);

  // Live lecture timer while status === 'live'
  useEffect(() => {
    if (!session || session.status !== 'live') return;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [session?.status]);

  // WebSocket event handler
  const { connected: wsConnected } = useLectureSocket(sessionId, (evt) => {
    const p = evt.payload || {};
    if (evt.event_type === 'audio_status') {
      const vs = p.verification_status as VoiceVerificationState | undefined;
      if (vs && VOICE_STATUS_META[vs]) {
        setVoiceStatus(vs);
      }
      updateStage(
        'audio',
        p.has_speech ? (vs === 'unregistered_voice_ignored' ? 'warning' : 'done') : 'idle',
        `SNR ${String(p.snr_db ?? 0)}dB · ${String(p.speaker_label ?? 'idle')}`,
      );
    } else if (evt.event_type === 'speaker_verification_status') {
      const vs = (p.status as VoiceVerificationState) || 'verifying_speaker';
      if (VOICE_STATUS_META[vs]) {
        setVoiceStatus(vs);
      }
      if (p.reason) setVoiceStatusDetail(String(p.reason));
      if (vs === 'unregistered_voice_ignored') {
        setIgnoredVoicesCount((c) => c + 1);
        updateStage('audio', 'warning', String(p.reason || 'Unregistered voice ignored'));
      } else if (vs === 'registered_teacher_verified') {
        updateStage(
          'audio',
          'done',
          `Verified teacher (${Math.round(Number(p.confidence || 0) * 100)}%)`,
        );
      }
    } else if (evt.event_type === 'teacher_speech_detected') {
      setVoiceStatus('teacher_detected');
      setVoiceStatusDetail(
        `Teacher detected (${Math.round(Number(p.confidence || 0) * 100)}% similarity)`,
      );
    } else if (evt.event_type === 'speaker_uncertain') {
      const vs = (p.verification_status as VoiceVerificationState) || 'unregistered_voice_ignored';
      if (VOICE_STATUS_META[vs]) setVoiceStatus(vs);
      if (p.reason) setVoiceStatusDetail(String(p.reason));
      updateStage('audio', 'warning', `Uncertain/ignored (${Math.round(Number(p.confidence || 0) * 100)}%)`);
    } else if (evt.event_type === 'transcript_update') {
      updateStage('stt', 'done', 'Transcript updated');
      const incoming = p as unknown as TranscriptSegmentItem;
      setTranscripts((prev) => {
        const exists = prev.findIndex((t) => t.id === incoming.id);
        if (exists >= 0) {
          const copy = [...prev];
          copy[exists] = { ...copy[exists], ...incoming };
          return copy;
        }
        return [...prev, incoming];
      });
    } else if (evt.event_type === 'topic_detected') {
      updateStage('topic', 'done', `${String(p.topic || 'Concept')} (${String(p.intent || '')})`);
    } else if (evt.event_type === 'rag_retrieval_complete') {
      updateStage(
        'rag',
        p.verified_found ? 'done' : 'warning',
        p.verified_found ? `${String(p.hit_count)} verified textbook hits` : 'No textbook match',
      );
    } else if (evt.event_type === 'content_generated') {
      updateStage('llm', 'done', `${String(p.provider || '')} · ${String(p.model || '')}`);
    } else if (evt.event_type === 'diagram_ready' || evt.event_type === 'formula_ready') {
      updateStage('viz', 'done', 'Rendered on digital board');
    } else if (evt.event_type === 'concept_aligned') {
      const primaryTitle = String(p.primary_concept_title || 'Aligned');
      const primaryId = (p.primary_concept_id as string) || null;
      if (primaryId) setActiveConceptId(primaryId);
      updateStage('topic', 'done', `Concept: ${primaryTitle}`);
      if (sessionId) {
        api.listLectureAlignments(sessionId).then(setAlignments).catch(() => {});
      }
    } else if (evt.event_type === 'concept_graph_updated') {
      const g = p.graph as SubjectConceptGraph | undefined;
      if (g) {
        setCanonical((prev) => {
          if (!prev) return prev;
          const updated = { ...prev, concept_graph: g };
          broadcastToProjector(updated, Boolean(session?.layout_frozen));
          return updated;
        });
      }
    } else if (evt.event_type === 'approval_requested') {
      notify('info', 'Concept Confirmation Requested', 'Medium/low-confidence concept match awaits teacher review.');
    } else if (evt.event_type === 'layout_updated') {
      const doc = p.canonical_document as CanonicalLectureDocument | undefined;
      const recentSwitch =
        lastManualBoardSwitchRef.current &&
        Date.now() - lastManualBoardSwitchRef.current.ts < 4500;
      const nextBoard =
        !recentSwitch && typeof p.active_board_index === 'number'
          ? p.active_board_index
          : activeBoardIndexRef.current;
      const nextOverrides =
        (p.manual_layout_overrides as Record<string, LayoutTemplateKind> | undefined) ||
        manualOverridesRef.current;
      if (!recentSwitch && typeof p.active_board_index === 'number') {
        setActiveBoardIndex(p.active_board_index);
      }
      if (p.manual_layout_overrides) setManualOverrides(nextOverrides);
      if (doc) {
        setCanonical(doc);
        broadcastToProjector(doc, Boolean(p.layout_frozen), nextBoard, nextOverrides);
      }
    } else if (evt.event_type === 'voice_screen_command') {
      const nextScreen = p.screen_state as ScreenOrchestrationState | undefined;
      if (nextScreen) {
        const targetIdx =
          nextScreen.last_action === 'next_topic' && typeof nextScreen.active_board_index === 'number'
            ? nextScreen.active_board_index
            : activeBoardIndexRef.current;
        if (nextScreen.last_action === 'next_topic' && typeof nextScreen.active_board_index === 'number') {
          setActiveBoardIndex(nextScreen.active_board_index);
        }
        setCanonical((prev) => {
          if (!prev) return prev;
          const updated = { ...prev, screen_state: nextScreen };
          broadcastToProjector(updated, Boolean(session?.layout_frozen), targetIdx, manualOverridesRef.current);
          return updated;
        });
        if (nextScreen.view_mode === 'overview' || nextScreen.show_complete_graph) {
          setCenterTab('graph');
        }
        notify('info', 'Voice Screen Command', nextScreen.last_action_reason || String(p.action || 'Screen adapted'));
      }
    } else if (evt.event_type === 'screen_state_updated') {
      const nextScreen = p.screen_state as ScreenOrchestrationState | undefined;
      if (nextScreen) {
        const targetIdx =
          nextScreen.last_action === 'next_topic' && typeof nextScreen.active_board_index === 'number'
            ? nextScreen.active_board_index
            : activeBoardIndexRef.current;
        if (nextScreen.last_action === 'next_topic' && typeof nextScreen.active_board_index === 'number') {
          setActiveBoardIndex(nextScreen.active_board_index);
        }
        setCanonical((prev) => {
          if (!prev) return prev;
          const updated = { ...prev, screen_state: nextScreen };
          broadcastToProjector(updated, Boolean(session?.layout_frozen), targetIdx, manualOverridesRef.current);
          return updated;
        });
      }
    } else if (evt.event_type === 'wireless_mic_status') {
      wirelessHost.setPairing((prev) =>
        prev ? ({ ...prev, ...(p as Partial<WirelessMicPairingState>) } as WirelessMicPairingState) : prev,
      );
    } else if (evt.event_type === 'ai_provider_switched') {
      notify('info', 'AI Provider Fallback', String(p.reason || 'Switched provider'));
    } else if (evt.event_type === 'backend_error') {
      updateStage('llm', 'warning', String(p.message || 'Provider error'));
      notify('error', `Pipeline Alert (${String(p.stage || 'AI')})`, String(p.message || ''));
    }
  });

  const isStoppedRef = useRef(false);

  useEffect(() => {
    isStoppedRef.current = false;
  }, [sessionId]);

  const audioUploadQueueRef = useRef<Promise<void>>(Promise.resolve());

  const handleIncomingAudioChunk = useCallback(
    (chunk: { chunkIndex: number; startSec: number; endSec: number; wavBlob: Blob }) => {
      audioUploadQueueRef.current = audioUploadQueueRef.current
        .then(async () => {
          if (!session || isStoppedRef.current || session.status === 'completed') return;
          updateStage('audio', 'active', `Processing chunk #${chunk.chunkIndex + 1}...`);
          try {
            const res = await api.sendAudioChunk(
              session.id,
              chunk.chunkIndex,
              chunk.startSec,
              chunk.endSec,
              chunk.wavBlob,
            );
            const spk = (res.speaker as Record<string, unknown> | undefined) || {};
            const vsRaw = res.verification_status as VoiceVerificationState | undefined;
            const vs: VoiceVerificationState | undefined =
              vsRaw === 'unregistered_voice_ignored' && spk.speaker_label === 'uncertain'
                ? 'uncertain_speaker'
                : vsRaw;
            if (vs && VOICE_STATUS_META[vs]) {
              setVoiceStatus(vs);
            }
            if (res.ignored) {
              const detail = String(spk.reason || 'Background/unregistered voice excluded from transcript.');
              setVoiceStatusDetail(detail);
              wirelessHost.pushVerificationToPhone(vs || 'unregistered_voice_ignored', detail);
            } else if (vs) {
              wirelessHost.pushVerificationToPhone(vs, VOICE_STATUS_META[vs]?.label || vs);
            }
            if (res.stt_available === false) {
              updateStage('stt', 'warning', String(res.stt_message || 'Faster-Whisper not installed'));
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Chunk upload failed';
            setVoiceStatus('audio_processing_error');
            setVoiceStatusDetail(msg);
            updateStage('audio', 'warning', msg);
          }
        })
        .catch(() => {});
      return audioUploadQueueRef.current;
    },
    [session, wirelessHost],
  );

  // Automatically pipe active WebRTC smartphone audio stream into the exact 10s verification/STT loop
  // when Wireless Phone Microphone mode is selected (never mixing laptop + phone mics together).
  useEffect(() => {
    if (!session || session.audio_source_mode !== 'wireless_phone') return;
    if (wirelessHost.remoteStream && recorder.startFromStream) {
      const nextIdx = transcripts.reduce((m, t) => Math.max(m, (t.chunk_index ?? 0) + 1), 0);
      const nextStart = transcripts.reduce((m, t) => Math.max(m, Math.round(t.end_sec ?? 0)), elapsedSec);
      recorder
        .startFromStream(wirelessHost.remoteStream, handleIncomingAudioChunk, {
          chunkDurationSec: 8,
          overlapSec: 1.5,
          initialChunkIndex: nextIdx,
          initialElapsedSec: nextStart,
          onStreamEnded: (msg) => {
            setVoiceStatus('microphone_disconnected');
            setVoiceStatusDetail(msg);
          },
        })
        .catch(() => {});
    } else if (!wirelessHost.remoteStream && recorder.recording) {
      recorder.stop();
    }
  }, [session?.audio_source_mode, wirelessHost.remoteStream]);

  const handleSwitchAudioSource = async (mode: AudioSourceMode) => {
    if (!session) return;
    // Mutual exclusion: always stop current capture cleanly before changing source
    if (recorder.recording) {
      recorder.stop();
    }
    try {
      let pairingId = session.wireless_pairing_id || wirelessHost.pairing?.pairing_id || null;
      if (mode === 'wireless_phone' && !pairingId) {
        const created = await wirelessHost.createPairing(session.id, session.title);
        pairingId = created.pairing_id;
        setWirelessModalOpen(true);
      } else if (mode === 'wireless_phone' && pairingId) {
        await api.bindWirelessPairing(pairingId, {
          lecture_session_id: session.id,
          lecture_title: session.title,
        });
        setWirelessModalOpen(true);
      }
      const res = await api.updateLectureState(session.id, {
        audio_source_mode: mode,
        wireless_pairing_id: pairingId,
      });
      setSession(res.session);
      notify(
        'info',
        'Audio Source Switched',
        mode === 'wireless_phone'
          ? 'Switched to Wireless Phone Microphone (WebRTC).'
          : mode === 'external'
            ? 'Switched to External Microphone.'
            : 'Switched to Laptop Microphone.',
      );
    } catch (err) {
      notify('error', 'Audio Switch Failed', err instanceof Error ? err.message : '');
    }
  };

  const handleToggleAudioCapture = async () => {
    if (!session) return;
    if (recorder.recording) {
      recorder.stop();
      return;
    }
    if (session.audio_source_mode === 'wireless_phone') {
      if (!wirelessHost.remoteStream) {
        setWirelessModalOpen(true);
        notify('info', 'Pair Phone Microphone', 'Scan QR on your Android phone and tap Start Microphone.');
        return;
      }
      try {
        const nextIdx = transcripts.reduce((m, t) => Math.max(m, (t.chunk_index ?? 0) + 1), 0);
        const nextStart = transcripts.reduce((m, t) => Math.max(m, Math.round(t.end_sec ?? 0)), elapsedSec);
        await recorder.startFromStream(wirelessHost.remoteStream, handleIncomingAudioChunk, {
          chunkDurationSec: 8,
          overlapSec: 1.5,
          initialChunkIndex: nextIdx,
          initialElapsedSec: nextStart,
          onStreamEnded: (msg) => {
            setVoiceStatus('microphone_disconnected');
            setVoiceStatusDetail(msg);
          },
        });
        notify('success', 'Phone Audio Capture Active', 'Streaming 5s overlapping windows from Android phone.');
      } catch (err) {
        notify('error', 'Phone Audio Unavailable', err instanceof Error ? err.message : '');
      }
      return;
    }
    try {
      const nextIdx = transcripts.reduce((m, t) => Math.max(m, (t.chunk_index ?? 0) + 1), 0);
      const nextStart = transcripts.reduce((m, t) => Math.max(m, Math.round(t.end_sec ?? 0)), elapsedSec);
      await recorder.start(
        handleIncomingAudioChunk,
        {
          chunkDurationSec: 8,
          overlapSec: 1.5,
          deviceId: session.audio_device_id,
          initialChunkIndex: nextIdx,
          initialElapsedSec: nextStart,
          onStreamEnded: (msg) => {
            setVoiceStatus('microphone_disconnected');
            setVoiceStatusDetail(msg);
          },
        },
      );
      notify('success', 'Microphone Capture Active', 'Streaming 5s overlapping audio windows.');
    } catch (err) {
      notify('error', 'Microphone Unavailable', err instanceof Error ? err.message : '');
    }
  };

  const handleSendSpeech = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !speechInput.trim()) return;
    setSendingSpeech(true);
    try {
      updateStage('stt', 'active', 'Ingesting teacher speech...');
      await api.sendTranscriptText(session.id, {
        text: speechInput.trim(),
        start_sec: elapsedSec,
        end_sec: elapsedSec + 10,
        speaker_label: 'teacher',
        speaker_confidence: 0.96,
        trigger_ai: true,
      });
      setSpeechInput('');
    } catch (err) {
      notify('error', 'Failed to send speech', err instanceof Error ? err.message : '');
    } finally {
      setSendingSpeech(false);
    }
  };

  const handleForceGenerate = async () => {
    if (!session) return;
    updateStage('llm', 'active', 'Generating structured board content...');
    try {
      const res = await api.triggerGenerateNow(session.id);
      if (res.ok && res.canonical_document) {
        setCanonical(res.canonical_document);
        broadcastToProjector(res.canonical_document, session.layout_frozen);
        notify('success', 'Board Updated', 'Structured educational block generated.');
      } else {
        notify('error', 'Generation Failed', res.error || 'Check AI provider configuration.');
      }
    } catch (err) {
      notify('error', 'Generation Unavailable', err instanceof Error ? err.message : '');
    }
  };

  const handleBoardSwitch = async (nextIdx: number) => {
    const clamped = boards.length > 0 ? Math.max(0, Math.min(nextIdx, boards.length - 1)) : Math.max(0, nextIdx);
    lastManualBoardSwitchRef.current = { idx: clamped, ts: Date.now() };
    activeBoardIndexRef.current = clamped;
    setCenterTab('visuals');
    setActiveBoardIndex(clamped);
    setSession((prev) => (prev ? { ...prev, active_board_index: clamped } : prev));
    setCanonical((prev) =>
      prev && prev.screen_state
        ? { ...prev, screen_state: { ...prev.screen_state, active_board_index: clamped } }
        : prev,
    );
    centerPanelRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
    broadcastToProjector(canonicalRef.current, Boolean(session?.layout_frozen), clamped, manualOverridesRef.current);
    if (!session) return;
    try {
      await api.updateLectureState(session.id, { active_board_index: clamped });
    } catch {
      // Keep smooth local + projector switching even if transient network update lags
    }
  };

  const handleBoardsChange = useCallback(
    (nextBoards: BoardPage[]) => {
      const prevCount = prevBoardsCountRef.current;
      prevBoardsCountRef.current = nextBoards.length;
      setBoards(nextBoards);
      if (nextBoards.length === 0) return;

      // Auto-follow newest board if teacher was on the previous latest board and layout isn't frozen
      if (
        prevCount > 0 &&
        nextBoards.length > prevCount &&
        !session?.layout_frozen &&
        activeBoardIndexRef.current >= prevCount - 1
      ) {
        const latestIdx = nextBoards.length - 1;
        activeBoardIndexRef.current = latestIdx;
        setActiveBoardIndex(latestIdx);
        broadcastToProjector(canonicalRef.current, false, latestIdx, manualOverridesRef.current);
      } else if (activeBoardIndexRef.current >= nextBoards.length) {
        const capped = nextBoards.length - 1;
        activeBoardIndexRef.current = capped;
        setActiveBoardIndex(capped);
      }
    },
    [session?.layout_frozen, broadcastToProjector],
  );

  const handleToggleManualSpeakerFallback = async () => {
    if (!session) return;
    const nextFallback = !Boolean(session.manual_speaker_fallback);
    try {
      const res = await api.updateLectureState(session.id, { manual_speaker_fallback: nextFallback });
      setSession(res.session);
      if (nextFallback) {
        setVoiceStatus('manual_fallback_active');
        setVoiceStatusDetail('Explicit teacher fallback enabled — all audible voices will be transcribed.');
        notify('info', 'Manual Fallback Enabled', 'Remember to disable once teacher voice verification is calibrated.');
      } else {
        setVoiceStatus(res.session.speaker_profile_id ? 'no_teacher_speech' : 'verification_unavailable');
        setVoiceStatusDetail('Strict registered teacher verification restored.');
        notify('success', 'Strict Voice Verification Active', 'Unregistered voices will be ignored.');
      }
    } catch (err) {
      notify('error', 'Failed to update speaker mode', err instanceof Error ? err.message : '');
    }
  };

  const handleDownloadBoardPng = async (boardIdx: number) => {
    if (!canonical || boards.length === 0) return;
    const target = boards[boardIdx];
    if (!target) return;
    setExportingBoardIdx(boardIdx);
    try {
      const diagramPngs = await collectDiagramPngsForDocument(canonical, svgMapRef.current);
      const rendered = await renderBoardToPng(canonical, target, boards.length, diagramPngs);
      downloadBlobFile(rendered.blob, rendered.filename);
      notify('success', `Board ${target.pageNumber} Downloaded`, rendered.filename);
    } catch (err) {
      notify('error', 'Board PNG Export Failed', err instanceof Error ? err.message : '');
    } finally {
      setExportingBoardIdx(null);
    }
  };

  const handleDownloadAllVisualizationsPdf = async () => {
    if (!session || !canonical) return;
    setExportingVizPdf(true);
    try {
      const diagramPngs = await collectDiagramPngsForDocument(canonical, svgMapRef.current);
      const boardPayloads: Array<{ title: string; topic: string; png_data_url?: string }> = [];
      for (const b of boards) {
        const rendered = await renderBoardToPng(canonical, b, boards.length, diagramPngs);
        boardPayloads.push({
          title: rendered.title,
          topic: rendered.topic,
          png_data_url: rendered.dataUrl,
        });
      }
      const pdf = await api.exportVisualizationsPdf(session.id, {
        boards: boardPayloads,
        diagram_pngs: diagramPngs,
      });
      notify('success', 'Visualizations PDF Ready', `${pdf.title} (${pdf.page_count} landscape pages)`);
      await downloadUrlFile(`${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`, `${pdf.title || 'Visualizations'}.pdf`);
    } catch (err) {
      notify('error', 'Visualizations Export Failed', err instanceof Error ? err.message : '');
    } finally {
      setExportingVizPdf(false);
    }
  };
  const handleOpenProjector = async () => {
    if (!session) return;
    if (window.liveclassElectron?.openProjector) {
      const res = await window.liveclassElectron.openProjector({
        sessionId: session.id,
        displayId: session.projector_display_id,
        fullscreen: true,
      });
      setProjectorOpen(res.open);
      broadcastToProjector(canonical, session.layout_frozen);
      setTimeout(() => broadcastToProjector(canonical, session.layout_frozen), 700);
    } else {
      window.open(`#projector?sessionId=${encodeURIComponent(session.id)}`, 'liveclass-projector-win', 'width=1280,height=760');
      setProjectorOpen(true);
      setTimeout(() => broadcastToProjector(canonical, session.layout_frozen), 600);
    }
  };

  const handleGeneratePdf = async (openInViewer = true) => {
    if (!session) return;
    setGeneratingPdf(true);
    try {
      const pngs: Record<string, string> = {};
      for (const [cid, svg] of Object.entries(svgMapRef.current)) {
        const dataUrl = await svgMarkupToPngDataUrl(svg);
        if (dataUrl) pngs[cid] = dataUrl;
      }
      const pdf = await api.generateLecturePdf(session.id, pngs);
      notify('success', 'Academic PDF Generated', `${pdf.title} (${pdf.page_count} pages)`);
      if (openInViewer) {
        await downloadUrlFile(`${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`, `${pdf.title || 'Lecture_Notes'}.pdf`);
      }
    } catch (err) {
      notify('error', 'PDF Generation Failed', err instanceof Error ? err.message : '');
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleStopLecture = async () => {
    if (!session || stopping) return;
    isStoppedRef.current = true;
    setStopping(true);
    try {
      recorder.stop();
      const res = await api.updateLectureState(session.id, {
        status: 'completed',
        actual_duration_sec: elapsedSec,
      });
      setSession(res.session);
      setCanonical(res.canonical_document);
      broadcastToProjector(res.canonical_document, res.session.layout_frozen);
      setStopConfirmOpen(false);
      await handleGeneratePdf(false);
      notify('success', 'Lecture Completed', 'Session saved, academic PDF & institutional report generated.');
      onSessionCompleted(session.id);
    } catch (err) {
      notify('error', 'Failed to stop lecture', err instanceof Error ? err.message : '');
    } finally {
      setStopping(false);
    }
  };

  if (!sessionId) {
    return (
      <EmptyState
        icon={<Mic className="h-6 w-6" />}
        title="No Active Lecture Selected"
        description="Start a new lecture or open an existing session from Lecture History to launch the live classroom control centre."
        action={
          <PrimaryButton accent="red" onClick={onStartNewClick}>
            + Configure &amp; Start Lecture
          </PrimaryButton>
        }
      />
    );
  }

  if (loading && !session) return <LoadingState label="Connecting to live classroom..." />;
  if (!session) return null;

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const vMeta = VOICE_STATUS_META[voiceStatus] || VOICE_STATUS_META.no_teacher_speech;

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Top Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-teaRose/70 bg-white px-5 py-3 shadow-card">
        <div className="flex items-center gap-3 min-w-0">
          <StatusBadge status={session.status} />
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold text-ink-primary">{session.title}</h2>
            <div className="text-xs text-ink-secondary">
              {session.subject_code ? `${session.subject_code} · ` : ''}
              {session.subject_name || 'General'} · {session.teacher_name}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            data-testid="live-voice-verification-pill"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${vMeta.cls}`}
            title={voiceStatusDetail}
          >
            {voiceStatus === 'registered_teacher_verified' || voiceStatus === 'teacher_detected' ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {vMeta.label}
          </span>
          {session.audio_source_mode === 'wireless_phone' && (
            <button
              type="button"
              onClick={() => setWirelessModalOpen(true)}
              data-testid="top-wireless-mic-pill"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                wirelessHost.pairing?.phone_connected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-brand-teaRose bg-brand-blush text-brand-roseGold'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              {wirelessHost.pairing?.phone_connected
                ? `Phone ${wirelessHost.pairing.latency_ms > 0 ? `${Math.round(wirelessHost.pairing.latency_ms)}ms` : 'Connected'}`
                : 'Phone Disconnected'}
            </button>
          )}
          <div className="rounded-xl bg-brand-blush px-3 py-1.5 font-mono font-semibold text-brand-roseGold border border-brand-teaRose/60">
            {formattedTime}
          </div>
          <AudioVisualizer level={recorder.volumeLevel} active={recorder.recording && !recorder.paused} />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-teaRose/70 bg-white px-2.5 py-1 text-ink-secondary">
            <Cpu className="h-3.5 w-3.5 text-brand-roseGold" />
            {session.ai_provider.toUpperCase()}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
              wsConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-brand-teaRose bg-rose-50 text-brand-radicalRed'
            }`}
          >
            WS {wsConnected ? 'Live' : 'Reconnecting'}
          </span>
        </div>
      </div>

      {/* Main 3-Panel Classroom Workspace */}
      <div
        className={`grid flex-1 min-h-0 grid-cols-1 gap-4 ${
          boardExpanded
            ? 'xl:grid-cols-1'
            : 'xl:grid-cols-[290px_minmax(0,1fr)_265px]'
        }`}
      >
        {/* LEFT PANEL — LIVE TRANSCRIPTION */}
        {!boardExpanded && (
        <section className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-white shadow-card min-h-[420px] max-h-[80vh]">
          <div className="flex items-center justify-between border-b border-brand-teaRose/50 px-4 py-3">
            <h3 className="font-display text-sm font-bold text-ink-primary">Live Transcription</h3>
            <button
              type="button"
              onClick={handleToggleAudioCapture}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors ${
                recorder.recording
                  ? 'bg-brand-radicalRed text-white'
                  : 'bg-brand-blush text-brand-roseGold border border-brand-teaRose'
              }`}
            >
              {recorder.recording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {recorder.recording ? 'Stop Mic' : 'Start Mic'}
            </button>
          </div>

          {/* Audio Input Source Switcher + Wireless Phone Telemetry */}
          <div className="border-b border-brand-teaRose/40 bg-white px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <span>Audio Source</span>
              {session.audio_source_mode === 'wireless_phone' && wirelessHost.pairing && (
                <button
                  type="button"
                  onClick={() => setWirelessModalOpen(true)}
                  className="text-brand-roseGold hover:underline inline-flex items-center gap-1 normal-case font-semibold"
                >
                  <Wifi className="h-3 w-3" /> QR / Phone Status
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {[
                { id: 'laptop' as AudioSourceMode, label: 'Laptop', Icon: Laptop },
                { id: 'external' as AudioSourceMode, label: 'External', Icon: Mic },
                { id: 'wireless_phone' as AudioSourceMode, label: 'Phone QR', Icon: Smartphone },
              ].map((opt) => {
                const Icon = opt.Icon;
                const active = (session.audio_source_mode || 'laptop') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSwitchAudioSource(opt.id)}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-brand-roseGold bg-brand-roseGold text-white'
                        : 'border-brand-teaRose/60 bg-brand-blush/25 text-ink-secondary hover:bg-brand-blush'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {session.audio_source_mode === 'wireless_phone' && wirelessHost.pairing && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-brand-blush/40 px-2 py-1 text-[10px] border border-brand-teaRose/50">
                <span className="font-semibold text-ink-primary">
                  {wirelessHost.pairing.phone_connected
                    ? wirelessHost.pairing.mic_active || wirelessHost.remoteStream
                      ? 'Streaming Live'
                      : 'Phone Connected (Idle)'
                    : 'Waiting for Phone'}
                </span>
                <span className="text-brand-roseGold font-mono">
                  {wirelessHost.pairing.latency_ms > 0 ? `${Math.round(wirelessHost.pairing.latency_ms)}ms · ` : ''}
                  {wirelessHost.pairing.connection_quality}
                </span>
              </div>
            )}
          </div>

          {/* Live Teacher Voice Security Strip */}
          <div className="border-b border-brand-teaRose/40 bg-brand-blush/25 px-3 py-2 text-[11px] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink-primary">{vMeta.label}</span>
              {ignoredVoicesCount > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  {ignoredVoicesCount} non-teacher ignored
                </span>
              )}
            </div>
            <p className="text-ink-secondary line-clamp-2">{voiceStatusDetail}</p>
            {(voiceStatus === 'verification_unavailable' ||
              voiceStatus === 'unregistered_voice_ignored' ||
              voiceStatus === 'uncertain_speaker' ||
              Boolean(session.manual_speaker_fallback)) && (
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleManualSpeakerFallback}
                  className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                    session.manual_speaker_fallback
                      ? 'border-amber-400 bg-amber-100 text-amber-900'
                      : 'border-brand-teaRose bg-white text-brand-roseGold hover:bg-brand-blush'
                  }`}
                >
                  {session.manual_speaker_fallback
                    ? 'Disable Manual Fallback (Restore Strict)'
                    : 'Manual Fallback (Allow All Audio)'}
                </button>
                <button
                  type="button"
                  disabled={recalibratingVoice}
                  onClick={async () => {
                    setRecalibratingVoice(true);
                    try {
                      const usePhone = session.audio_source_mode === 'wireless_phone';
                      if (usePhone && !wirelessHost.remoteStream) {
                        notify('error', 'Phone Mic Not Streaming', 'Tap Start Microphone on your Android phone first.');
                        return;
                      }
                      notify('info', 'Speak Clearly (4s)', 'Recording updated voice calibration from active mic...');
                      const wav = await recorder.recordOneShot(
                        4000,
                        usePhone ? wirelessHost.remoteStream : undefined,
                      );
                      const saved = session.speaker_profile_id
                        ? await api.reenrollVoiceProfile(
                            session.speaker_profile_id,
                            true,
                            wav,
                            session.teacher_name,
                          )
                        : await api.enrollVoiceProfile(session.teacher_name || 'Teacher', true, wav);
                      if (!session.speaker_profile_id) {
                        const updated = await api.updateLectureState(session.id, {
                          speaker_profile_id: saved.id,
                        });
                        setSession(updated.session);
                      }
                      setVoiceStatus('registered_teacher_verified');
                      setVoiceStatusDetail('Recalibrated teacher voiceprint on active microphone.');
                      setIgnoredVoicesCount(0);
                      notify('success', 'Teacher Voice Recalibrated', `SNR ${saved.enrollment_snr_db ?? '-'} dB`);
                    } catch (err) {
                      notify('error', 'Calibration Failed', err instanceof Error ? err.message : '');
                    } finally {
                      setRecalibratingVoice(false);
                    }
                  }}
                  className="rounded-lg border border-brand-roseGold/60 bg-white px-2 py-0.5 text-[10px] font-semibold text-brand-roseGold hover:bg-brand-blush disabled:opacity-50"
                >
                  {recalibratingVoice ? 'Calibrating (4s)...' : 'Recalibrate Voice (4s)'}
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {transcripts.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Start microphone capture (10s chunks) or enter teacher speech below to begin live transcription.
              </p>
            ) : (
              transcripts.map((t) => {
                const lowStt = typeof t.stt_confidence === 'number' && t.stt_confidence > 0 && t.stt_confidence < 0.72;
                return (
                <div
                  key={t.id}
                  className={`rounded-xl border p-3 text-xs transition-colors ${
                    t.is_uncertain || lowStt
                      ? 'border-amber-300 bg-amber-50/70'
                      : 'border-brand-teaRose/50 bg-brand-blush/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono text-[11px] text-ink-muted">
                      {Math.round(t.start_sec)}s–{Math.round(t.end_sec)}s
                    </span>
                    <div className="flex items-center gap-1.5">
                      {t.is_uncertain ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3 w-3" />
                          {t.speaker_label} (Voice {Math.round(t.speaker_confidence * 100)}%)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand-roseGold">
                          <span>Teacher (Voice {Math.round(t.speaker_confidence * 100)}%)</span>
                          {typeof t.stt_confidence === 'number' && t.stt_confidence > 0 && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                lowStt
                                  ? 'bg-amber-200/80 text-amber-900'
                                  : 'bg-brand-blush text-ink-secondary'
                              }`}
                            >
                              STT {Math.round(t.stt_confidence * 100)}%
                            </span>
                          )}
                        </span>
                      )}
                      {lowStt && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSeg(t);
                            setEditSegText(t.display_text);
                            setEditSegSpeaker(t.speaker_label);
                          }}
                          className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-200"
                        >
                          Correct Term
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSeg(t);
                          setEditSegText(t.display_text);
                          setEditSegSpeaker(t.speaker_label);
                        }}
                        title="Correct transcript or speaker"
                        className="text-ink-muted hover:text-brand-roseGold"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-ink-primary leading-relaxed">{t.display_text}</p>
                  {t.needs_confirmation && t.suggested_text && t.suggested_text !== t.display_text && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50/90 px-2 py-1 border border-amber-200">
                      <span className="text-[10px] text-amber-900">
                        Suggested: <strong className="font-semibold">{t.suggested_text}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.correctTranscript(sessionId, t.id, {
                              corrected_text: t.suggested_text!,
                              speaker_label: t.speaker_label,
                            });
                            setTranscripts((prev) =>
                              prev.map((item) =>
                                item.id === t.id
                                  ? {
                                      ...item,
                                      corrected_text: t.suggested_text,
                                      display_text: t.suggested_text!,
                                      is_corrected: true,
                                      needs_confirmation: false,
                                    }
                                  : item,
                              ),
                            );
                          } catch {
                            // Ignore transient error; teacher can retry via Edit
                          }
                        }}
                        className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700"
                      >
                        Confirm
                      </button>
                    </div>
                  )}
                  {t.is_corrected && t.original_text && t.original_text !== t.display_text && (
                    <p className="mt-1 text-[10px] text-ink-muted">
                      Original STT: &ldquo;{t.original_text}&rdquo;
                    </p>
                  )}
                </div>
              );
              })
            )}
          </div>

          {/* Speech / Dictation Input Box */}
          <form onSubmit={handleSendSpeech} className="border-t border-brand-teaRose/50 p-3 space-y-2">
            <div className="flex gap-2">
              <input
                value={speechInput}
                onChange={(e) => setSpeechInput(e.target.value)}
                placeholder="Type or dictate verified teacher statement..."
                className="flex-1 rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs focus:border-brand-roseGold focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingSpeech || !speechInput.trim()}
                className="rounded-xl bg-brand-roseGold px-3 py-1.5 text-white hover:bg-[#A35B66] disabled:opacity-40"
                title="Submit transcript segment"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <SecondaryButton
              type="button"
              onClick={handleForceGenerate}
              className="w-full py-1.5 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-roseGold" />
              Synthesize Pending Buffer Now
            </SecondaryButton>
          </form>
        </section>
        )}

        {/* CENTRE PANEL — CONCEPT INTELLIGENCE & ADAPTIVE VISUALIZATION */}
        <section
          ref={centerPanelRef}
          className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-brand-blush/25 p-5 shadow-card overflow-y-auto min-h-[70vh] max-h-[82vh] space-y-4"
        >
          {/* Switcher between Adaptive Visuals (IDLE) and SA-PCG Concept Graph */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-brand-teaRose bg-white p-1 text-xs">
              <button
                type="button"
                onClick={() => setCenterTab('visuals')}
                className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                  centerTab === 'visuals'
                    ? 'bg-brand-roseGold text-white'
                    : 'text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                AI Visualization (IDLE)
              </button>
              <button
                type="button"
                onClick={() => setCenterTab('graph')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-colors ${
                  centerTab === 'graph'
                    ? 'bg-brand-roseGold text-white'
                    : 'text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                <GitBranch className="h-3.5 w-3.5" />
                Concept Graph ({canonical?.concept_graph?.total_concepts || 0})
              </button>
            </div>

            <div className="flex items-center gap-2">
              {alignments.some((a) => a.approval_status === 'pending_confirmation') && (
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 border border-amber-200">
                  {alignments.filter((a) => a.approval_status === 'pending_confirmation').length} Pending Teacher Review
                </span>
              )}
              <button
                type="button"
                onClick={() => setBoardExpanded((e) => !e)}
                className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2.5 py-1 text-[11px] font-semibold text-ink-secondary hover:bg-brand-blush"
                title={boardExpanded ? 'Show Transcript & Pipeline Sidebars' : 'Expand Digital Board Full Width'}
              >
                {boardExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                {boardExpanded ? 'Show Sidebars' : 'Expand Board'}
              </button>
            </div>
          </div>

          {/* PTAVO Adaptive Screen Controller Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-teaRose/60 bg-white/90 px-3 py-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-ink-muted mr-1">Control Mode:</span>
              {(['automatic', 'voice', 'hybrid'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => adaptiveScreen.setMode(m)}
                  className={`rounded-lg px-2 py-0.5 capitalize font-semibold transition-colors ${
                    adaptiveScreen.screenState.mode === m
                      ? 'bg-brand-roseGold text-white'
                      : 'border border-brand-teaRose/60 bg-white text-ink-secondary hover:bg-brand-blush'
                  }`}
                >
                  {m}
                </button>
              ))}
              <button
                type="button"
                onClick={() => adaptiveScreen.togglePause()}
                className={`ml-1 rounded-lg border px-2 py-0.5 font-semibold ${
                  adaptiveScreen.screenState.adaptation_paused
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-brand-teaRose/60 bg-white text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                {adaptiveScreen.screenState.adaptation_paused ? 'Resume Auto-Adapt' : 'Pause Auto-Adapt'}
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => adaptiveScreen.setViewMode('overview')}
                className={`rounded-lg border px-2 py-0.5 font-semibold ${
                  adaptiveScreen.screenState.view_mode === 'overview'
                    ? 'border-brand-roseGold bg-brand-blush text-brand-roseGold'
                    : 'border-brand-teaRose/60 bg-white text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                onClick={() => adaptiveScreen.zoomOut()}
                className="rounded-lg border border-brand-teaRose/60 bg-white p-1 text-ink-secondary hover:bg-brand-blush"
                title="Zoom Out"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <span className="px-1 font-mono text-[10px] text-ink-muted">
                {Math.round((adaptiveScreen.screenState.zoom_level || 1) * 100)}%
              </span>
              <button
                type="button"
                onClick={() => adaptiveScreen.zoomIn()}
                className="rounded-lg border border-brand-teaRose/60 bg-white p-1 text-ink-secondary hover:bg-brand-blush"
                title="Zoom In"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => adaptiveScreen.undo()}
                className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose/60 bg-white px-2 py-0.5 font-semibold text-ink-secondary hover:bg-brand-blush"
                title="Undo last screen adaptation"
              >
                <Undo2 className="h-3 w-3" /> Undo
              </button>
            </div>
          </div>

          {centerTab === 'visuals' ? (
            <IDLEBoardComposer
              document={canonical}
              layoutFrozen={session.layout_frozen}
              manualOverrides={manualOverrides}
              activeBoardIndex={activeBoardIndex}
              onActiveBoardChange={(idx) => {
                handleBoardSwitch(idx);
              }}
              onBoardsChange={handleBoardsChange}
              onSvgRendered={onSvgRendered}
            />
          ) : (
            <ConceptGraphPanel
              graph={canonical?.concept_graph}
              activeConceptId={activeConceptId}
              maxVisibleNodes={10}
              graphZoom={adaptiveScreen.screenState.zoom_level}
              onReviewRelationship={async (relId, st) => {
                const updatedGraph = await api.reviewConceptRelationship(relId, { approval_status: st });
                setCanonical((prev) => (prev ? { ...prev, concept_graph: updatedGraph } : prev));
                notify('info', 'Relationship Updated', `Marked as ${st}`);
              }}
              onChangeConceptState={async (cid, st, tState) => {
                const updatedGraph = await api.updateConceptNode(cid, {
                  coverage_state: st,
                  ...(tState ? { teaching_state: tState } : {}),
                  is_teacher_confirmed: true,
                });
                setCanonical((prev) => (prev ? { ...prev, concept_graph: updatedGraph } : prev));
                broadcastToProjector(
                  canonical ? { ...canonical, concept_graph: updatedGraph } : null,
                  session.layout_frozen,
                );
              }}
            />
          )}

          {/* Confidence-Based Concept Alignment Review Queue */}
          {alignments.filter((a) => a.approval_status === 'pending_confirmation').length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-white p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                Concept Alignment Confirmations (Teacher Control)
              </div>
              {alignments
                .filter((a) => a.approval_status === 'pending_confirmation')
                .slice(0, 4)
                .map((al) => (
                  <div
                    key={al.id}
                    className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-3 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink-primary">{al.concept_title}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold border border-amber-300 text-amber-900">
                        {al.confidence_tier.toUpperCase()} ({Math.round(al.similarity_score * 100)}%) → {al.proposed_state}
                      </span>
                    </div>
                    <p className="text-ink-secondary line-clamp-2">{al.evidence_excerpt}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.reviewAlignment(al.id, { action: 'confirm' });
                          await loadLecture();
                          notify('success', 'Concept Confirmed', al.concept_title);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                      >
                        <Check className="h-3 w-3" /> Confirm
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.reviewAlignment(al.id, { action: 'reject' });
                          await loadLecture();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-radicalRed hover:bg-rose-50"
                      >
                        <X className="h-3 w-3" /> Reject
                      </button>
                      {canonical?.concept_graph?.nodes && canonical.concept_graph.nodes.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={async (e) => {
                            if (!e.target.value) return;
                            await api.reviewAlignment(al.id, {
                              action: 'correct',
                              corrected_concept_id: e.target.value,
                            });
                            await loadLecture();
                            notify('success', 'Alignment Corrected', 'Mapped to selected concept.');
                          }}
                          className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-[11px]"
                        >
                          <option value="">Correct to another concept...</option>
                          {canonical.concept_graph.nodes.map((cn) => (
                            <option key={cn.id} value={cn.id}>
                              {cn.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {canonical && canonical.sections.length > 0 && (
            <div className="mt-2 border-t border-brand-teaRose/50 pt-4 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
                Teacher Section Review, Approval &amp; Manual Layout Overrides
              </div>
              {canonical.sections.map((sec) => (
                <div
                  key={sec.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs border border-brand-teaRose/60"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium text-ink-primary truncate max-w-[200px]">
                      {sec.title}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextStatus = sec.approval_status === 'approved' ? 'pending_review' : 'approved';
                        const updated = await api.updateContentSection(session.id, sec.id, {
                          approval_status: nextStatus,
                        });
                        setCanonical(updated);
                        broadcastToProjector(updated, session.layout_frozen);
                      }}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                        sec.approval_status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {sec.approval_status === 'approved' ? 'Approved' : 'Approve Note'}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={manualOverrides[sec.id] || 'auto'}
                      onChange={async (e) => {
                        const val = e.target.value;
                        const next = { ...manualOverrides };
                        if (val === 'auto') delete next[sec.id];
                        else next[sec.id] = val as LayoutTemplateKind;
                        setManualOverrides(next);
                        broadcastToProjector(canonical, session.layout_frozen, activeBoardIndex, next);
                        try {
                          await api.updateLectureState(session.id, { manual_layout_overrides: next });
                        } catch {
                          // ignore transient state persist failure
                        }
                      }}
                      className="rounded-lg border border-brand-teaRose/70 px-2 py-1 text-[11px]"
                    >
                      <option value="auto">Auto IDLE ({sec.content_type})</option>
                      <option value="DefinitionLayout">DefinitionLayout</option>
                      <option value="ExplanationLayout">ExplanationLayout</option>
                      <option value="ProcessLayout">ProcessLayout</option>
                      <option value="ArchitectureLayout">ArchitectureLayout</option>
                      <option value="FormulaLayout">FormulaLayout</option>
                      <option value="ComparisonLayout">ComparisonLayout</option>
                      <option value="ClassificationLayout">ClassificationLayout</option>
                      <option value="ExampleLayout">ExampleLayout</option>
                      <option value="ConceptMapLayout">ConceptMapLayout</option>
                      <option value="SummaryLayout">SummaryLayout</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSec(sec);
                        setEditSecForm({
                          title: sec.title,
                          explanation: sec.explanation,
                          layout_hint: sec.layout_hint || 'auto',
                        });
                      }}
                      className="text-ink-secondary hover:text-brand-roseGold"
                      title="Edit section"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const updated = await api.deleteContentSection(session.id, sec.id);
                        setCanonical(updated);
                        broadcastToProjector(updated, session.layout_frozen);
                      }}
                      className="text-brand-radicalRed hover:opacity-75"
                      title="Remove section"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* RIGHT PANEL — AI PROCESSING PIPELINE */}
        {!boardExpanded && (
        <section className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card max-h-[80vh] overflow-y-auto space-y-4">
          <div>
            <h3 className="font-display text-sm font-bold text-ink-primary">AI Processing Pipeline</h3>
            <p className="text-xs text-ink-muted mt-0.5">Real-time classroom orchestration status</p>
          </div>

          <div className="space-y-2.5">
            {stages.map((st) => (
              <div
                key={st.key}
                className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink-primary">{st.label}</span>
                  <StatusBadge
                    status={st.status}
                    variant={
                      st.status === 'done'
                        ? 'success'
                        : st.status === 'active'
                          ? 'brand'
                          : st.status === 'warning'
                            ? 'warning'
                            : 'neutral'
                    }
                  />
                </div>
                <div className="mt-1 text-[11px] text-ink-secondary">{st.detail}</div>
              </div>
            ))}
          </div>

          {canonical && canonical.references.length > 0 && (
            <div className="border-t border-brand-teaRose/50 pt-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold mb-2">
                Verified Textbook Citations
              </div>
              <div className="space-y-1.5">
                {canonical.references.map((r, i) => (
                  <div key={i} className="rounded-lg bg-brand-blush/40 p-2 text-[11px]">
                    <div className="font-semibold text-ink-primary">
                      {r.document_title} {r.page_number ? `· p. ${r.page_number}` : ''}
                    </div>
                    <div className="text-ink-secondary line-clamp-2 mt-0.5">{r.excerpt}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Mapped Previous-Year Questions for Active / Covered Concepts */}
          {canonical?.concept_graph?.nodes &&
            canonical.concept_graph.nodes.some((n) => n.previous_year_questions.length > 0) && (
              <div className="border-t border-brand-teaRose/50 pt-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-800 mb-2">
                  <HelpCircle className="h-3.5 w-3.5" />
                  Mapped Previous-Year Questions
                </div>
                <div className="space-y-1.5">
                  {canonical.concept_graph.nodes
                    .filter((n) => !activeConceptId || n.id === activeConceptId || n.coverage_state !== 'pending')
                    .flatMap((n) =>
                      n.previous_year_questions.map((q) => ({ ...q, conceptTitle: n.title })),
                    )
                    .slice(0, 4)
                    .map((q) => (
                      <div key={q.id} className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2 text-[11px]">
                        <div className="font-semibold text-emerald-900">
                          {q.conceptTitle} {q.exam_year ? `(${q.exam_year})` : ''} {q.marks ? `· ${q.marks}m` : ''}
                        </div>
                        <div className="text-ink-primary mt-0.5 line-clamp-2">{q.question_text}</div>
                      </div>
                    ))}
                </div>
              </div>
            )}
        </section>
        )}
      </div>

      {/* Bottom Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-teaRose/70 bg-white px-5 py-3 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          {session.status === 'completed' ? (
            <>
              <StatusBadge status="completed" />
              <SecondaryButton onClick={() => onSessionCompleted(session.id)}>
                <FileText className="h-4 w-4 text-brand-roseGold" />
                View Report
              </SecondaryButton>
            </>
          ) : (
            <>
              {session.status === 'live' ? (
                <SecondaryButton
                  onClick={async () => {
                    recorder.pause();
                    const res = await api.updateLectureState(session.id, { status: 'paused' });
                    setSession(res.session);
                  }}
                >
                  <Pause className="h-4 w-4" />
                  Pause
                </SecondaryButton>
              ) : (
                <SecondaryButton
                  onClick={async () => {
                    recorder.resume();
                    const res = await api.updateLectureState(session.id, { status: 'live' });
                    setSession(res.session);
                  }}
                >
                  <Play className="h-4 w-4" />
                  Resume
                </SecondaryButton>
              )}

              <PrimaryButton accent="red" onClick={() => setStopConfirmOpen(true)} disabled={stopping}>
                <Square className="h-4 w-4" />
                {stopping ? 'Stopping...' : 'Stop Lecture'}
              </PrimaryButton>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton
            onClick={async () => {
              const nextFrozen = !session.layout_frozen;
              const res = await api.updateLectureState(session.id, { layout_frozen: nextFrozen });
              setSession(res.session);
              broadcastToProjector(res.canonical_document, nextFrozen);
            }}
          >
            {session.layout_frozen ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            {session.layout_frozen ? 'Automatic Layout' : 'Freeze Layout'}
          </SecondaryButton>

          <SecondaryButton onClick={handleOpenProjector}>
            <Monitor className="h-4 w-4 text-brand-roseGold" />
            {projectorOpen ? 'Sync Projector' : 'Open Projector'}
          </SecondaryButton>

          <SecondaryButton
            onClick={() => setVizModalOpen(true)}
            disabled={boards.length === 0 && !canonical?.sections?.length}
          >
            <ImageIcon className="h-4 w-4 text-brand-roseGold" />
            Download Visualizations
          </SecondaryButton>

          <PrimaryButton onClick={() => handleGeneratePdf(true)} disabled={generatingPdf}>
            <FileText className="h-4 w-4" />
            {generatingPdf ? 'Generating Review...' : 'Download Lecture Review'}
          </PrimaryButton>
        </div>
      </div>

      {/* Transcript Correction Modal */}
      <Modal
        open={Boolean(editingSeg)}
        title="Correct Transcript & Speaker Attribution"
        onClose={() => setEditingSeg(null)}
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Corrected Text</label>
            <textarea
              rows={3}
              value={editSegText}
              onChange={(e) => setEditSegText(e.target.value)}
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Speaker Attribution</label>
            <select
              value={editSegSpeaker}
              onChange={(e) => setEditSegSpeaker(e.target.value as typeof editSegSpeaker)}
              className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
            >
              <option value="teacher">Teacher (Confirmed)</option>
              <option value="uncertain">Uncertain</option>
              <option value="other">Other Speaker (Exclude)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton onClick={() => setEditingSeg(null)}>Cancel</SecondaryButton>
            <PrimaryButton
              onClick={async () => {
                if (!editingSeg) return;
                await api.correctTranscript(session.id, editingSeg.id, {
                  corrected_text: editSegText,
                  speaker_label: editSegSpeaker,
                });
                setEditingSeg(null);
                await loadLecture();
                notify('success', 'Transcript Updated', 'Correction saved with original audit record.');
              }}
            >
              <Check className="h-4 w-4" /> Save Correction
            </PrimaryButton>
          </div>
        </div>
      </Modal>

      {/* Edit Content Section Modal */}
      <Modal
        open={Boolean(editingSec)}
        title="Edit Generated Lecture Content"
        onClose={() => setEditingSec(null)}
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Section Title</label>
            <input
              value={editSecForm.title}
              onChange={(e) => setEditSecForm({ ...editSecForm, title: e.target.value })}
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Explanation</label>
            <textarea
              rows={4}
              value={editSecForm.explanation}
              onChange={(e) => setEditSecForm({ ...editSecForm, explanation: e.target.value })}
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton onClick={() => setEditingSec(null)}>Cancel</SecondaryButton>
            <PrimaryButton
              onClick={async () => {
                if (!editingSec) return;
                const updated = await api.updateContentSection(session.id, editingSec.id, editSecForm);
                setCanonical(updated);
                broadcastToProjector(updated, session.layout_frozen);
                setEditingSec(null);
                notify('success', 'Content Updated', 'Projector and canonical notes synchronized.');
              }}
            >
              Save Changes
            </PrimaryButton>
          </div>
        </div>
      </Modal>

      {/* Lecture Completion & Coverage Review Screen */}
      <Modal
        open={stopConfirmOpen}
        title="Lecture Completion & Coverage Review"
        onClose={() => setStopConfirmOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary">
            Review syllabus coverage, generated visualizations, and textbook references before saving this lecture.
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
              <div className="text-emerald-800 font-bold">
                {(canonical?.concept_graph?.counts?.covered ?? 0)} Covered
              </div>
              <div className="text-[11px] text-emerald-700 mt-0.5">Confirmed concepts</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5">
              <div className="text-amber-800 font-bold">
                {(canonical?.concept_graph?.counts?.partial ?? 0)} Partial
              </div>
              <div className="text-[11px] text-amber-700 mt-0.5">Carried to next class</div>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-2.5">
              <div className="text-ink-primary font-bold">
                {(canonical?.concept_graph?.counts?.pending ?? 0)} Pending
              </div>
              <div className="text-[11px] text-ink-muted mt-0.5">Remaining syllabus</div>
            </div>
            <div className="rounded-xl border border-brand-teaRose bg-brand-blush/40 p-2.5">
              <div className="text-brand-roseGold font-bold">
                {boards.length} Visualizations
              </div>
              <div className="text-[11px] text-ink-secondary mt-0.5">
                {(canonical?.references?.length ?? 0)} textbook refs
              </div>
            </div>
          </div>

          {(canonical?.pending_approvals_count ?? 0) > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {canonical?.pending_approvals_count} concept update(s) awaiting teacher confirmation in the Syllabus Progress panel.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-brand-teaRose/50">
            <div className="flex flex-wrap items-center gap-2">
              <SecondaryButton onClick={() => handleGeneratePdf(true)} disabled={generatingPdf}>
                Download Lecture Notes
              </SecondaryButton>
              <SecondaryButton
                onClick={() => {
                  setStopConfirmOpen(false);
                  setVizModalOpen(true);
                }}
                disabled={boards.length === 0 && !canonical?.sections?.length}
              >
                Download Visualizations
              </SecondaryButton>
              {onNavigate && (
                <SecondaryButton
                  onClick={() => {
                    setStopConfirmOpen(false);
                    onNavigate('question-bank');
                  }}
                >
                  View Question Bank
                </SecondaryButton>
              )}
            </div>
            <div className="flex items-center gap-2">
              <SecondaryButton onClick={() => setStopConfirmOpen(false)}>Cancel</SecondaryButton>
              <PrimaryButton accent="red" onClick={handleStopLecture} disabled={stopping}>
                {stopping ? 'Saving...' : 'Save Lecture'}
              </PrimaryButton>
            </div>
          </div>
        </div>
      </Modal>

      {/* Separate Visualization Export Modal */}
      <Modal
        open={vizModalOpen}
        title="Download Lecture Visualizations"
        onClose={() => setVizModalOpen(false)}
      >
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary leading-relaxed">
            Export generated visualization boards independently from your Lecture Review PDF. Preserves diagrams, flowcharts, comparison tables, formulas, and board layouts at high resolution.
          </p>

          <div className="rounded-xl border border-brand-teaRose bg-brand-blush/35 p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-ink-primary">
              Multi-Page Presentation PDF ({boards.length} {boards.length === 1 ? 'Board' : 'Boards'})
            </div>
            <PrimaryButton
              onClick={handleDownloadAllVisualizationsPdf}
              disabled={exportingVizPdf || boards.length === 0}
              className="w-full justify-center text-xs"
            >
              <Download className="h-4 w-4" />
              {exportingVizPdf ? 'Rendering Landscape PDF...' : 'Download All Boards (Landscape PDF)'}
            </PrimaryButton>
          </div>

          {boards.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-primary">
                  Individual Visualization Boards (PNG)
                </span>
                <SecondaryButton
                  onClick={() =>
                    handleDownloadBoardPng(Math.max(0, Math.min(activeBoardIndex, boards.length - 1)))
                  }
                  disabled={exportingBoardIdx !== null}
                  className="text-xs py-1"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-brand-roseGold" />
                  Download Current Board (#{Math.max(1, Math.min(activeBoardIndex, boards.length - 1) + 1)})
                </SecondaryButton>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {boards.map((b, idx) => {
                  const bTitle = b.sections[0]?.section?.title || b.topic;
                  return (
                    <div
                      key={`viz-exp-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-brand-teaRose/60 bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-ink-primary truncate">
                          Board {b.pageNumber}: {bTitle}
                        </div>
                        <div className="text-[11px] text-ink-muted truncate">{b.topic}</div>
                      </div>
                      <SecondaryButton
                        onClick={() => handleDownloadBoardPng(idx)}
                        disabled={exportingBoardIdx !== null}
                        className="text-[11px] py-1 px-2.5 shrink-0"
                      >
                        <Download className="h-3 w-3" />
                        {exportingBoardIdx === idx ? 'Exporting...' : 'PNG'}
                      </SecondaryButton>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Wireless Smartphone Microphone Pairing Modal */}
      <Modal
        open={wirelessModalOpen}
        title="Wireless Smartphone Microphone (Wi-Fi / WebRTC)"
        onClose={() => setWirelessModalOpen(false)}
      >
        <div className="space-y-3">
          <WirelessMicPairingPanel
            pairing={wirelessHost.pairing}
            creating={wirelessHost.creating}
            hasWebRTCStream={Boolean(wirelessHost.remoteStream)}
            onGeneratePairing={async () => {
              const created = await wirelessHost.createPairing(session.id, session.title);
              await api.updateLectureState(session.id, {
                audio_source_mode: 'wireless_phone',
                wireless_pairing_id: created.pairing_id,
              });
            }}
            onDisconnectPhone={() => wirelessHost.disconnectPhone()}
            onFallbackToLaptop={() => {
              setWirelessModalOpen(false);
              handleSwitchAudioSource('laptop');
            }}
          />
        </div>
      </Modal>
    </div>
  );
};
