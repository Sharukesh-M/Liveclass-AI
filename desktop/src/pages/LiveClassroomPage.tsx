import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Edit3,
  FileText,
  Lock,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';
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
import { svgMarkupToPngDataUrl } from '@/components/visuals/DiagramRenderer';
import { useLectureSocket } from '@/hooks/useLectureSocket';
import { useWavRecorder } from '@/hooks/useWavRecorder';
import { IDLEBoardComposer } from '@/layouts/idle/IDLEBoardComposer';
import type { LayoutTemplateKind } from '@/layouts/idle/engine';
import { api, getApiBaseUrl } from '@/services/api';
import type {
  CanonicalLectureDocument,
  CanonicalSection,
  LectureSummary,
  TranscriptSegmentItem,
} from '@/types/liveclass';

interface LiveClassroomPageProps {
  sessionId: string | null;
  onSessionCompleted: (sessionId: string) => void;
  onStartNewClick: () => void;
}

interface PipelineStage {
  key: string;
  label: string;
  status: 'idle' | 'active' | 'done' | 'warning';
  detail: string;
}

export const LiveClassroomPage: React.FC<LiveClassroomPageProps> = ({
  sessionId,
  onSessionCompleted,
  onStartNewClick,
}) => {
  const { notify } = useToast();
  const recorder = useWavRecorder();

  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<LectureSummary | null>(null);
  const [canonical, setCanonical] = useState<CanonicalLectureDocument | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptSegmentItem[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [projectorOpen, setProjectorOpen] = useState(false);
  const [manualOverrides, setManualOverrides] = useState<Record<string, LayoutTemplateKind>>({});

  // Manual dictation / fallback speech entry
  const [speechInput, setSpeechInput] = useState('');
  const [sendingSpeech, setSendingSpeech] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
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
  const onSvgRendered = useCallback((contentId: string, svg: string) => {
    svgMapRef.current[contentId] = svg;
  }, []);

  const updateStage = (key: string, status: PipelineStage['status'], detail: string) => {
    setStages((prev) => prev.map((s) => (s.key === key ? { ...s, status, detail } : s)));
  };

  const broadcastToProjector = useCallback((doc: CanonicalLectureDocument | null, frozen: boolean) => {
    if (!doc) return;
    const payload = { canonical_document: doc, layout_frozen: frozen };
    try {
      const ch = new BroadcastChannel('liveclass-projector');
      ch.postMessage(payload);
      ch.close();
    } catch {
      // ignore if BroadcastChannel unsupported
    }
    window.liveclassElectron?.sendProjectorUpdate(payload);
  }, []);

  const loadLecture = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const detail = await api.getLectureDetail(sessionId);
      setSession(detail.session);
      setTranscripts(detail.transcripts);
      setCanonical(detail.canonical_document);
      setElapsedSec(detail.session.actual_duration_sec || 0);
      broadcastToProjector(detail.canonical_document, detail.session.layout_frozen);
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
      updateStage(
        'audio',
        p.has_speech ? 'done' : 'idle',
        `SNR ${String(p.snr_db ?? 0)}dB · ${String(p.speaker_label ?? 'idle')}`,
      );
    } else if (evt.event_type === 'speaker_uncertain') {
      updateStage('audio', 'warning', `Uncertain speaker (${Math.round(Number(p.confidence || 0) * 100)}%)`);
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
    } else if (evt.event_type === 'layout_updated') {
      const doc = p.canonical_document as CanonicalLectureDocument | undefined;
      if (doc) {
        setCanonical(doc);
        broadcastToProjector(doc, Boolean(p.layout_frozen));
      }
    } else if (evt.event_type === 'ai_provider_switched') {
      notify('info', 'AI Provider Fallback', String(p.reason || 'Switched provider'));
    } else if (evt.event_type === 'backend_error') {
      updateStage('llm', 'warning', String(p.message || 'Provider error'));
      notify('error', `Pipeline Alert (${String(p.stage || 'AI')})`, String(p.message || ''));
    }
  });

  const handleToggleAudioCapture = async () => {
    if (!session) return;
    if (recorder.recording) {
      recorder.stop();
      return;
    }
    try {
      await recorder.start(
        async (chunk) => {
          updateStage('audio', 'active', `Processing chunk #${chunk.chunkIndex + 1}...`);
          try {
            const res = await api.sendAudioChunk(
              session.id,
              chunk.chunkIndex,
              chunk.startSec,
              chunk.endSec,
              chunk.wavBlob,
            );
            if (res.stt_available === false) {
              updateStage('stt', 'warning', String(res.stt_message || 'Faster-Whisper not installed'));
            }
          } catch (err) {
            updateStage('audio', 'warning', err instanceof Error ? err.message : 'Chunk upload failed');
          }
        },
        { chunkDurationSec: 10, overlapSec: 2 },
      );
      notify('success', 'Microphone Capture Active', 'Streaming 10s overlapping audio windows.');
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

  const handleOpenProjector = async () => {
    if (!session) return;
    if (window.liveclassElectron?.openProjector) {
      const res = await window.liveclassElectron.openProjector({
        sessionId: session.id,
        fullscreen: true,
      });
      setProjectorOpen(res.open);
      broadcastToProjector(canonical, session.layout_frozen);
    } else {
      window.open(`#projector?sessionId=${encodeURIComponent(session.id)}`, 'liveclass-projector-win', 'width=1280,height=760');
      setProjectorOpen(true);
      setTimeout(() => broadcastToProjector(canonical, session.layout_frozen), 600);
    }
  };

  const handleGeneratePdf = async () => {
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
      window.open(`${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`, '_blank');
    } catch (err) {
      notify('error', 'PDF Generation Failed', err instanceof Error ? err.message : '');
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleStopLecture = async () => {
    if (!session) return;
    recorder.stop();
    const res = await api.updateLectureState(session.id, {
      status: 'completed',
      actual_duration_sec: elapsedSec,
    });
    setSession(res.session);
    setCanonical(res.canonical_document);
    setStopConfirmOpen(false);
    await handleGeneratePdf();
    notify('success', 'Lecture Completed', 'Session saved, academic PDF & institutional report generated.');
    onSessionCompleted(session.id);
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

        <div className="flex flex-wrap items-center gap-3 text-xs">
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
      <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT PANEL — LIVE TRANSCRIPTION */}
        <section className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-white shadow-card xl:col-span-3 min-h-[420px] max-h-[68vh]">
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

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {transcripts.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Start microphone capture (10s chunks) or enter teacher speech below to begin live transcription.
              </p>
            ) : (
              transcripts.map((t) => (
                <div
                  key={t.id}
                  className={`rounded-xl border p-3 text-xs transition-colors ${
                    t.is_uncertain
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
                          {t.speaker_label} ({Math.round(t.speaker_confidence * 100)}%)
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-brand-roseGold">
                          Teacher ({Math.round(t.speaker_confidence * 100)}%)
                        </span>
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
                </div>
              ))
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

        {/* CENTRE PANEL — GENERATED LEARNING CONTENT (IDLE) */}
        <section className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-brand-blush/25 p-5 shadow-card xl:col-span-6 overflow-y-auto max-h-[68vh]">
          <IDLEBoardComposer
            document={canonical}
            layoutFrozen={session.layout_frozen}
            manualOverrides={manualOverrides}
            onSvgRendered={onSvgRendered}
          />

          {canonical && canonical.sections.length > 0 && (
            <div className="mt-5 border-t border-brand-teaRose/50 pt-4 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
                Teacher Section Review &amp; Manual Layout Overrides
              </div>
              {canonical.sections.map((sec) => (
                <div
                  key={sec.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs border border-brand-teaRose/60"
                >
                  <span className="font-medium text-ink-primary truncate max-w-[240px]">
                    {sec.title}
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      value={manualOverrides[sec.id] || 'auto'}
                      onChange={(e) => {
                        const val = e.target.value;
                        setManualOverrides((prev) => {
                          const next = { ...prev };
                          if (val === 'auto') delete next[sec.id];
                          else next[sec.id] = val as LayoutTemplateKind;
                          return next;
                        });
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
        <section className="flex flex-col rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card xl:col-span-3 max-h-[68vh] overflow-y-auto space-y-4">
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
        </section>
      </div>

      {/* Bottom Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-teaRose/70 bg-white px-5 py-3 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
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

          <PrimaryButton accent="red" onClick={() => setStopConfirmOpen(true)}>
            <Square className="h-4 w-4" />
            Stop Lecture
          </PrimaryButton>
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

          <PrimaryButton onClick={handleGeneratePdf} disabled={generatingPdf}>
            <FileText className="h-4 w-4" />
            {generatingPdf ? 'Generating PDF...' : 'Generate PDF Preview'}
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

      <ConfirmationDialog
        open={stopConfirmOpen}
        title="End Lecture & Generate Documents"
        message="Stop audio capture, finalize this lecture session, and automatically generate the structured Academic PDF and Institutional Lecture Report?"
        confirmLabel="End Lecture & Generate PDF"
        onCancel={() => setStopConfirmOpen(false)}
        onConfirm={handleStopLecture}
      />
    </div>
  );
};
