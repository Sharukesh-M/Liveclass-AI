import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cpu,
  GraduationCap,
  Laptop,
  Loader2,
  Mic,
  Monitor,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Smartphone,
  Volume2,
} from 'lucide-react';
import {
  AudioVisualizer,
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  UploadZone,
} from '@/components/ui/DesignSystem';
import { WirelessMicPairingPanel } from '@/components/audio/WirelessMicPairingPanel';
import { VoiceVerificationTestCard } from '@/components/audio/VoiceVerificationTestCard';
import { useToast } from '@/components/ui/ToastContext';
import { useWavRecorder } from '@/hooks/useWavRecorder';
import { useWirelessMicHost } from '@/hooks/useWirelessMicHost';
import { api } from '@/services/api';
import type {
  AIProviderConfigItem,
  AudioDeviceItem,
  AudioSourceMode,
  DisplayInfo,
  PageId,
  SubjectItem,
  VoiceProfileItem,
} from '@/types/liveclass';

interface NewLecturePageProps {
  onLectureStarted: (sessionId: string, openProjector: boolean, displayId: string) => void;
  onCancel: () => void;
  onNavigate: (page: PageId) => void;
}

const STEPS = [
  { id: 1, title: 'Class Details', icon: GraduationCap },
  { id: 2, title: 'Knowledge Sources', icon: BookOpen },
  { id: 3, title: 'Audio & Voice', icon: Mic },
  { id: 4, title: 'AI Provider', icon: Cpu },
  { id: 5, title: 'Projector', icon: Monitor },
];

export const NewLecturePage: React.FC<NewLecturePageProps> = ({
  onLectureStarted,
  onCancel,
}) => {
  const { notify } = useToast();
  const recorder = useWavRecorder();
  const wirelessHost = useWirelessMicHost();
  const [step, setStep] = useState(1);

  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [devices, setDevices] = useState<AudioDeviceItem[]>([]);
  const [profiles, setProfiles] = useState<VoiceProfileItem[]>([]);
  const [providers, setProviders] = useState<AIProviderConfigItem[]>([]);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);

  // Form State
  const today = new Date().toISOString().slice(0, 10);
  const nowTime = new Date().toTimeString().slice(0, 5);
  const [form, setForm] = useState({
    institution_name: '',
    department: '',
    class_year: '',
    subject_id: '',
    unit_id: '',
    chapter: '',
    teacher_name: '',
    title: '',
    lecture_date: today,
    start_time: nowTime,
    planned_duration_min: 60,
    selected_textbook_id: '',
    selected_syllabus_id: '',
    audio_device_id: 'default',
    audio_source_mode: 'laptop' as AudioSourceMode,
    speaker_profile_id: '',
    projector_display_id: '',
    ai_provider: 'ollama' as 'ollama' | 'gemini' | 'groq',
    ai_model: '',
    language: 'en',
    allow_general_llm_fallback: true,
    teacher_voice_filtering: true,
    voice_confidence_threshold: 0.62,
    noise_suppression_enabled: true,
    ocr_enabled: false,
    require_teacher_approval: false,
    visual_budget_max_cards: 3,
    confidence_high_threshold: 0.78,
    confidence_medium_threshold: 0.52,
    open_projector_on_start: true,
    pdf_page_size: 'A4',
  });

  // Quick Subject Modal
  const [quickSubjectOpen, setQuickSubjectOpen] = useState(false);
  const [quickSub, setQuickSub] = useState({ name: '', code: '' });

  // Mic test & Enrollment state
  const [testingMic, setTestingMic] = useState(false);
  const [micResult, setMicResult] = useState<{ snr_db: number; has_speech: boolean } | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = async () => {
    try {
      const [sList, audioInfo, vProfiles, pList, appSettings] = await Promise.all([
        api.listSubjects(),
        api.getAudioDevices(),
        api.listVoiceProfiles(),
        api.listProviders(),
        api.getSettings(),
      ]);
      setSubjects(sList);
      setDevices(audioInfo.devices);
      setProfiles(vProfiles);
      setProviders(pList);

      const gen = (appSettings.general || {}) as Record<string, string>;
      const defProv = pList.find((p) => p.is_default) || pList[0];

      // Electron multi-display detection
      let detectedDisplays: DisplayInfo[] = [];
      if (window.liveclassElectron?.getDisplays) {
        detectedDisplays = await window.liveclassElectron.getDisplays();
      } else {
        detectedDisplays = [
          {
            id: 'primary',
            label: 'Primary Browser Window (Projector Tab Fallback)',
            width: window.screen.width,
            height: window.screen.height,
            x: 0,
            y: 0,
            isPrimary: true,
            scaleFactor: window.devicePixelRatio || 1,
          },
        ];
      }
      setDisplays(detectedDisplays);
      const external = detectedDisplays.find((d) => !d.isPrimary) || detectedDisplays[0];

      setForm((prev) => ({
        ...prev,
        institution_name: prev.institution_name || gen.institution_name || '',
        department: prev.department || gen.department || '',
        teacher_name: prev.teacher_name || gen.default_teacher_name || '',
        subject_id: prev.subject_id || sList[0]?.id || '',
        speaker_profile_id: prev.speaker_profile_id || vProfiles[0]?.id || '',
        ai_provider: (defProv?.provider || 'ollama') as 'ollama' | 'gemini' | 'groq',
        ai_model: defProv?.default_model || '',
        projector_display_id: prev.projector_display_id || external?.id || '',
      }));
    } catch (err) {
      notify('error', 'Failed to initialize lecture setup', err instanceof Error ? err.message : '');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const selectedSubject = subjects.find((s) => s.id === form.subject_id) || null;
  const textbooks = selectedSubject?.documents.filter((d) => d.doc_type !== 'syllabus') || [];
  const syllabi = selectedSubject?.documents.filter((d) => d.doc_type === 'syllabus') || [];
  const activeProviderCfg = providers.find((p) => p.provider === form.ai_provider);

  const [refUploading, setRefUploading] = useState(false);
  const [refUploadPct, setRefUploadPct] = useState(0);
  const [refUploadStage, setRefUploadStage] = useState('');
  const [refUploadFile, setRefUploadFile] = useState<{ name: string; sizeKb: number } | null>(null);
  const [refUploadConfirmed, setRefUploadConfirmed] = useState<{
    id: string;
    title: string;
    page_count: number;
    chunk_count: number;
    duplicate_detected?: boolean;
  } | null>(null);
  const [refUploadError, setRefUploadError] = useState('');

  const handleTestMic = async () => {
    setTestingMic(true);
    setMicResult(null);
    try {
      let sampleStream: MediaStream | null = null;
      if (form.audio_source_mode === 'wireless_phone') {
        if (!wirelessHost.remoteStream) {
          throw new Error('Connect your Android phone and tap "Start Microphone" on the phone before testing.');
        }
        sampleStream = wirelessHost.remoteStream;
      }
      const wav = await recorder.recordOneShot(2500, sampleStream);
      const res = await api.testMicrophone(wav);
      setMicResult({ snr_db: res.snr_db, has_speech: res.has_speech });
      notify(
        'success',
        'Microphone Verified',
        `SNR: ${res.snr_db} dB · ${res.has_speech ? 'Speech detected cleanly' : 'Quiet room floor measured'}`,
      );
    } catch (err) {
      notify('error', 'Microphone Test Failed', err instanceof Error ? err.message : '');
    } finally {
      setTestingMic(false);
    }
  };

  const handleEnrollVoice = async (reenrollExisting = false) => {
    if (!voiceConsent) {
      notify('error', 'Consent Required', 'Please confirm teacher voice recording consent first.');
      return;
    }
    if (!form.teacher_name.trim()) {
      notify('error', 'Teacher Name Required', 'Enter the teacher name before recording a voice profile.');
      return;
    }
    setEnrolling(true);
    try {
      let sampleStream: MediaStream | null = null;
      if (form.audio_source_mode === 'wireless_phone') {
        if (!wirelessHost.remoteStream) {
          throw new Error('Connect your Android phone and tap "Start Microphone" on the phone before enrolling.');
        }
        sampleStream = wirelessHost.remoteStream;
      }
      const wav = await recorder.recordOneShot(4000, sampleStream);
      const saved =
        reenrollExisting && form.speaker_profile_id
          ? await api.reenrollVoiceProfile(form.speaker_profile_id, true, wav, form.teacher_name.trim())
          : await api.enrollVoiceProfile(form.teacher_name.trim(), true, wav);
      const updated = await api.listVoiceProfiles();
      setProfiles(updated);
      setForm((prev) => ({ ...prev, speaker_profile_id: saved.id }));
      notify(
        'success',
        reenrollExisting ? 'Teacher Voice Updated' : 'Teacher Voice Enrolled',
        `Saved ${saved.teacher_name} (SNR ${saved.enrollment_snr_db ?? '-'} dB, voiced ${saved.voiced_duration_sec ?? saved.sample_duration_sec}s)`,
      );
    } catch (err) {
      notify('error', 'Voice Enrollment Failed', err instanceof Error ? err.message : '');
    } finally {
      setEnrolling(false);
    }
  };

  const validateBeforeSubmit = (): boolean => {
    if (!form.title.trim()) {
      notify('error', 'Lecture Title Required', 'Please enter a lecture title in Step 1.');
      setStep(1);
      return false;
    }
    if (!form.teacher_name.trim()) {
      notify('error', 'Teacher Name Required', 'Please enter the teacher name in Step 1.');
      setStep(1);
      return false;
    }
    return true;
  };

  const handleCreate = async (mode: 'live' | 'draft') => {
    if (!validateBeforeSubmit()) return;
    setSubmitting(true);
    try {
      const res = await api.createLecture({
        subject_id: form.subject_id || null,
        unit_id: form.unit_id || null,
        chapter: form.chapter,
        institution_name: form.institution_name,
        department: form.department,
        class_year: form.class_year,
        teacher_name: form.teacher_name,
        title: form.title,
        lecture_date: form.lecture_date,
        start_time: form.start_time,
        planned_duration_min: form.planned_duration_min,
        selected_textbook_id: form.selected_textbook_id || null,
        selected_syllabus_id: form.selected_syllabus_id || null,
        audio_device_id: form.audio_device_id,
        audio_source_mode: form.audio_source_mode,
        wireless_pairing_id:
          form.audio_source_mode === 'wireless_phone' && wirelessHost.pairing
            ? wirelessHost.pairing.pairing_id
            : null,
        speaker_profile_id: form.speaker_profile_id || null,
        projector_display_id: form.projector_display_id,
        ai_provider: form.ai_provider,
        ai_model: form.ai_model,
        language: form.language,
        pdf_preferences: { page_size: form.pdf_page_size },
        allow_general_llm_fallback: form.allow_general_llm_fallback,
        teacher_voice_filtering: form.teacher_voice_filtering,
        voice_confidence_threshold: form.voice_confidence_threshold,
        noise_suppression_enabled: form.noise_suppression_enabled,
        ocr_enabled: form.ocr_enabled,
        require_teacher_approval: form.require_teacher_approval,
        visual_budget_max_cards: form.visual_budget_max_cards,
        confidence_high_threshold: form.confidence_high_threshold,
        confidence_medium_threshold: form.confidence_medium_threshold,
        status: mode,
      });

      if (mode === 'draft') {
        notify('success', 'Lecture Draft Saved', res.session.title);
        onCancel();
      } else {
        notify('success', 'Lecture Started', 'Opening Live Classroom Control Centre');
        onLectureStarted(
          res.session.id,
          form.open_projector_on_start,
          form.projector_display_id,
        );
      }
    } catch (err) {
      notify('error', 'Failed to create lecture', err instanceof Error ? err.message : '');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Stepper */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {STEPS.map((s) => {
          const Icon = s.icon;
          const active = step === s.id;
          const done = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-all ${
                active
                  ? 'border-brand-roseGold bg-brand-blush text-ink-primary font-semibold shadow-sm'
                  : done
                    ? 'border-brand-teaRose bg-white text-brand-roseGold'
                    : 'border-brand-teaRose/50 bg-white/70 text-ink-secondary hover:bg-white'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                  active
                    ? 'bg-brand-roseGold text-white'
                    : done
                      ? 'bg-brand-teaRose/60 text-brand-roseGold'
                      : 'bg-brand-blush text-ink-muted'
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
              </span>
              <span className="truncate">{s.title}</span>
            </button>
          );
        })}
      </div>

      {/* Step Content Card */}
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
        {step === 1 && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Step 1 · Class &amp; Lecture Details</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-ink-secondary">Lecture Title *</label>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g. Deadlock Prevention & Banker's Algorithm"
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-ink-secondary">Subject</label>
                  <button
                    type="button"
                    onClick={() => setQuickSubjectOpen(true)}
                    className="text-xs font-semibold text-brand-roseGold hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="h-3 w-3" /> Quick Create
                  </button>
                </div>
                <select
                  value={form.subject_id}
                  onChange={(e) => {
                    const sub = subjects.find((x) => x.id === e.target.value);
                    setForm({
                      ...form,
                      subject_id: e.target.value,
                      unit_id: sub?.units[0]?.id || '',
                      department: sub?.department || form.department,
                      institution_name: sub?.institution_name || form.institution_name,
                      teacher_name: sub?.teacher_name || form.teacher_name,
                    });
                  }}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="">General Lecture (No Subject)</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-ink-secondary">Unit</label>
                <select
                  value={form.unit_id}
                  onChange={(e) => setForm({ ...form, unit_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="">All / Unspecified Unit</option>
                  {(selectedSubject?.units || []).map((u) => (
                    <option key={u.id} value={u.id}>
                      Unit {u.unit_number}: {u.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-ink-secondary">Teacher Name *</label>
                <input
                  value={form.teacher_name}
                  onChange={(e) => setForm({ ...form, teacher_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Chapter</label>
                <input
                  value={form.chapter}
                  onChange={(e) => setForm({ ...form, chapter: e.target.value })}
                  placeholder="e.g. Chapter 8"
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Institution Name</label>
                <input
                  value={form.institution_name}
                  onChange={(e) => setForm({ ...form, institution_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Department</label>
                <input
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Class / Year</label>
                <input
                  value={form.class_year}
                  onChange={(e) => setForm({ ...form, class_year: e.target.value })}
                  placeholder="e.g. III B.Tech CSE"
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-xs font-medium text-ink-secondary">Date</label>
                  <input
                    type="date"
                    value={form.lecture_date}
                    onChange={(e) => setForm({ ...form, lecture_date: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-2 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-ink-secondary">Start</label>
                  <input
                    type="time"
                    value={form.start_time}
                    onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-2 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-ink-secondary">Duration (m)</label>
                  <input
                    type="number"
                    min={5}
                    value={form.planned_duration_min}
                    onChange={(e) => setForm({ ...form, planned_duration_min: Number(e.target.value) })}
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-2 py-2 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Step 2 · Knowledge &amp; Textbook Sources</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Primary Textbook PDF</label>
                <select
                  value={form.selected_textbook_id}
                  onChange={(e) => setForm({ ...form, selected_textbook_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="">Search all subject textbooks</option>
                  {textbooks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.page_count}p)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">Selected Syllabus PDF</label>
                <select
                  value={form.selected_syllabus_id}
                  onChange={(e) => setForm({ ...form, selected_syllabus_id: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="">Default Subject Syllabus</option>
                  {syllabi.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedSubject ? (
              <div className="space-y-3">
                <UploadZone
                  label={
                    refUploading
                      ? refUploadStage || 'Uploading & indexing PDF...'
                      : 'Upload Additional Reference PDF for this Subject'
                  }
                  hint="Indexed immediately into Hybrid RAG with verified page references"
                  disabled={refUploading}
                  onFileSelected={async (file) => {
                    if (refUploading) return;
                    setRefUploading(true);
                    setRefUploadError('');
                    setRefUploadConfirmed(null);
                    setRefUploadFile({ name: file.name, sizeKb: Math.max(1, Math.round(file.size / 1024)) });
                    setRefUploadPct(0);
                    setRefUploadStage('Uploading PDF (0%)...');
                    try {
                      const fd = new FormData();
                      fd.append('file', file);
                      fd.append('doc_type', 'textbook');
                      fd.append('chapter', form.chapter);
                      const res = await api.uploadSubjectDocumentWithProgress(
                        selectedSubject.id,
                        fd,
                        (pct) => {
                          setRefUploadPct(pct);
                          if (pct < 95) {
                            setRefUploadStage(`Uploading PDF (${pct}%)...`);
                          } else if (pct < 100) {
                            setRefUploadStage('File uploaded · Extracting & indexing into Hybrid RAG...');
                          }
                        },
                      );
                      setRefUploadConfirmed({
                        id: res.id,
                        title: res.title,
                        page_count: res.page_count,
                        chunk_count: res.chunk_count,
                        duplicate_detected: res.duplicate_detected,
                      });
                      setForm((prev) => ({ ...prev, selected_textbook_id: res.id }));
                      notify(
                        res.duplicate_detected ? 'info' : 'success',
                        res.duplicate_detected ? 'Already Indexed' : 'Uploaded & Indexed',
                        `${res.title} (${res.page_count} pages, ${res.chunk_count} chunks)`,
                      );
                      await loadAll();
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : 'PDF upload failed.';
                      setRefUploadError(msg);
                      notify('error', 'Upload Failed', msg);
                    } finally {
                      setRefUploading(false);
                    }
                  }}
                />

                {refUploading && refUploadFile && (
                  <div className="rounded-xl border border-brand-roseGold/50 bg-brand-blush/35 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-semibold text-ink-primary">
                        <Loader2 className="h-4 w-4 animate-spin text-brand-roseGold" />
                        {refUploadFile.name} ({refUploadFile.sizeKb} KB)
                      </span>
                      <span className="font-medium text-brand-roseGold">{refUploadStage}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-brand-teaRose/40">
                      <div
                        className="h-full bg-brand-roseGold transition-all duration-200"
                        style={{ width: `${refUploadPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {!refUploading && refUploadConfirmed && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <div>
                        <div className="font-semibold text-emerald-900">
                          {refUploadConfirmed.duplicate_detected
                            ? 'Already Indexed & Selected as Primary Textbook'
                            : 'Upload Confirmed & Indexed into Hybrid RAG'}
                        </div>
                        <div className="text-emerald-800 mt-0.5">
                          {refUploadConfirmed.title} · {refUploadConfirmed.page_count} pages · {refUploadConfirmed.chunk_count} searchable chunks
                        </div>
                      </div>
                    </div>
                    <StatusBadge variant="success" status="Ready" />
                  </div>
                )}

                {!refUploading && refUploadError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                    Upload failed: {refUploadError}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
                <p className="font-semibold">No Subject Selected</p>
                <p className="mt-1">
                  To upload a textbook or syllabus PDF here, go back to <strong>Step 1 · Class Details</strong> and select a Subject (or create one in <strong>My Classes</strong>). You can still continue with general lecture mode.
                </p>
              </div>
            )}

            <label className="flex items-center gap-2.5 rounded-xl border border-brand-teaRose/60 bg-brand-blush/40 p-3.5 text-sm">
              <input
                type="checkbox"
                checked={form.allow_general_llm_fallback}
                onChange={(e) => setForm({ ...form, allow_general_llm_fallback: e.target.checked })}
                className="accent-brand-roseGold h-4 w-4"
              />
              <span>
                Allow general academic explanation when no uploaded textbook passage matches (always
                labelled as unverified general context)
              </span>
            </label>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <h3 className="font-display text-lg font-bold text-ink-primary">Step 3 · Audio &amp; Teacher Voice Verification</h3>

            {/* 3 Audio Source Options: Laptop / External / Wireless Phone */}
            <div>
              <label className="text-xs font-medium text-ink-secondary mb-2 block">Audio Input Source</label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  {
                    id: 'laptop' as AudioSourceMode,
                    title: 'Laptop Microphone',
                    desc: 'Built-in classroom laptop mic',
                    Icon: Laptop,
                  },
                  {
                    id: 'external' as AudioSourceMode,
                    title: 'External Microphone',
                    desc: 'USB, collar, or room system input',
                    Icon: Mic,
                  },
                  {
                    id: 'wireless_phone' as AudioSourceMode,
                    title: 'Wireless Phone Microphone',
                    desc: 'Android phone over local Wi-Fi (WebRTC)',
                    Icon: Smartphone,
                  },
                ].map((opt) => {
                  const Icon = opt.Icon;
                  const active = form.audio_source_mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={async () => {
                        setForm({ ...form, audio_source_mode: opt.id });
                        if (opt.id === 'wireless_phone' && !wirelessHost.pairing) {
                          try {
                            await wirelessHost.createPairing(null, form.title || 'New Lecture');
                          } catch (err) {
                            notify('error', 'Wireless Pairing Error', err instanceof Error ? err.message : '');
                          }
                        }
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition-all ${
                        active
                          ? 'border-brand-roseGold bg-brand-blush/60 shadow-card'
                          : 'border-brand-teaRose/70 bg-white hover:bg-brand-blush/25'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-display text-sm font-bold text-ink-primary">
                        <Icon className="h-4 w-4 text-brand-roseGold" />
                        {opt.title}
                      </div>
                      <div className="mt-1 text-xs text-ink-secondary">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {form.audio_source_mode === 'wireless_phone' && (
              <WirelessMicPairingPanel
                pairing={wirelessHost.pairing}
                creating={wirelessHost.creating}
                hasWebRTCStream={Boolean(wirelessHost.remoteStream)}
                onGeneratePairing={() => wirelessHost.createPairing(null, form.title || 'New Lecture')}
                onDisconnectPhone={() => wirelessHost.disconnectPhone()}
                onFallbackToLaptop={() => setForm({ ...form, audio_source_mode: 'laptop' })}
              />
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {form.audio_source_mode !== 'wireless_phone' ? (
                <div>
                  <label className="text-xs font-medium text-ink-secondary">
                    {form.audio_source_mode === 'external' ? 'External / System Input Device' : 'Laptop Input Device'}
                  </label>
                  <select
                    value={form.audio_device_id}
                    onChange={(e) => setForm({ ...form, audio_device_id: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                  >
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.hostapi})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 px-3.5 py-2.5 text-xs text-ink-secondary flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-brand-roseGold shrink-0" />
                  <span>
                    Wireless phone audio passes through the exact same Registered Teacher Verification gate.
                  </span>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-ink-secondary">Language</label>
                <select
                  value={form.language}
                  onChange={(e) => setForm({ ...form, language: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                  <option value="ta">Tamil</option>
                  <option value="auto">Auto-detect</option>
                </select>
              </div>
            </div>

            {/* Mic Test */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-teaRose/60 bg-brand-blush/40 p-4">
              <div className="flex items-center gap-3">
                <Volume2 className="h-5 w-5 text-brand-roseGold" />
                <div>
                  <div className="text-sm font-semibold text-ink-primary">Microphone Check</div>
                  <div className="text-xs text-ink-secondary">
                    {micResult
                      ? `Measured SNR: ${micResult.snr_db} dB (${micResult.has_speech ? 'Speech clear' : 'Room noise floor'})`
                      : 'Record a 2.5s sample to verify input gain and noise floor'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <AudioVisualizer level={recorder.volumeLevel} active={testingMic || enrolling} />
                <SecondaryButton type="button" onClick={handleTestMic} disabled={testingMic || enrolling}>
                  {testingMic ? 'Testing...' : 'Test Microphone'}
                </SecondaryButton>
              </div>
            </div>

            {/* Teacher Voice Profile */}
            <div className="rounded-xl border border-brand-teaRose/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                    <ShieldCheck className="h-4 w-4 text-brand-roseGold" />
                    Teacher Voice Profile (Consent-Based)
                  </div>
                  <p className="text-xs text-ink-muted">
                    Prioritizes teacher voice and marks uncertain background speech for review.
                  </p>
                </div>
                <select
                  value={form.speaker_profile_id}
                  onChange={(e) => setForm({ ...form, speaker_profile_id: e.target.value })}
                  className="rounded-xl border border-brand-teaRose bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">No enrolled profile selected (automatic STT will pause)</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.teacher_name} ({p.voiced_duration_sec ?? p.sample_duration_sec}s · SNR {p.enrollment_snr_db ?? '-'}dB)
                    </option>
                  ))}
                </select>
              </div>

              {form.teacher_voice_filtering && !form.speaker_profile_id && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    Teacher-only verification is active. Record or select your voice profile so student and background voices are excluded cleanly.
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-teaRose/40 pt-3">
                <label className="flex items-center gap-2 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={voiceConsent}
                    onChange={(e) => setVoiceConsent(e.target.checked)}
                    className="accent-brand-roseGold"
                  />
                  I consent to storing my local speaker embedding (no raw voice recordings stored).
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {form.speaker_profile_id && (
                    <SecondaryButton
                      type="button"
                      onClick={() => handleEnrollVoice(true)}
                      disabled={enrolling || testingMic}
                      className="text-xs py-1.5"
                    >
                      {enrolling ? 'Recording 4s...' : 'Re-enroll Selected'}
                    </SecondaryButton>
                  )}
                  <SecondaryButton
                    type="button"
                    onClick={() => handleEnrollVoice(false)}
                    disabled={enrolling || testingMic}
                    className="text-xs py-1.5"
                  >
                    {enrolling ? 'Recording 4s Sample...' : 'Record & Enroll New Voice (4s)'}
                  </SecondaryButton>
                </div>
              </div>

              {form.speaker_profile_id && (
                <VoiceVerificationTestCard
                  profileId={form.speaker_profile_id}
                  threshold={form.voice_confidence_threshold}
                  onThresholdSuggested={(nextThreshold) =>
                    setForm((prev) => ({ ...prev, voice_confidence_threshold: nextThreshold }))
                  }
                  recordSample={async (ms) => {
                    if (form.audio_source_mode === 'wireless_phone') {
                      if (!wirelessHost.remoteStream) {
                        throw new Error('Connect your Android phone and tap Start Microphone first.');
                      }
                      return recorder.recordOneShot(ms, wirelessHost.remoteStream);
                    }
                    return recorder.recordOneShot(ms);
                  }}
                />
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex items-center gap-2 rounded-xl border border-brand-teaRose/60 p-3 text-sm">
                <input
                  type="checkbox"
                  checked={form.noise_suppression_enabled}
                  onChange={(e) => setForm({ ...form, noise_suppression_enabled: e.target.checked })}
                  className="accent-brand-roseGold h-4 w-4"
                />
                <span>Enable Classroom Noise Suppression</span>
              </label>
              <label className="flex items-center gap-2 rounded-xl border border-brand-teaRose/60 p-3 text-sm">
                <input
                  type="checkbox"
                  checked={form.teacher_voice_filtering}
                  onChange={(e) => setForm({ ...form, teacher_voice_filtering: e.target.checked })}
                  className="accent-brand-roseGold h-4 w-4"
                />
                <span>Enable Teacher Voice Filtering</span>
              </label>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Step 4 · AI Intelligence Provider</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(['ollama', 'gemini', 'groq'] as const).map((prov) => {
                const cfg = providers.find((p) => p.provider === prov);
                const selected = form.ai_provider === prov;
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        ai_provider: prov,
                        ai_model: cfg?.default_model || '',
                      })
                    }
                    className={`rounded-2xl border p-4 text-left transition-all ${
                      selected
                        ? 'border-brand-roseGold bg-brand-blush/60 shadow-card'
                        : 'border-brand-teaRose/60 bg-white hover:bg-brand-blush/25'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold capitalize text-ink-primary">{prov}</span>
                      <StatusBadge status={cfg?.last_test_status || 'untested'} />
                    </div>
                    <div className="mt-1 text-xs text-ink-secondary">
                      {prov === 'ollama' ? 'Local Private LLM' : 'Cloud API Provider'}
                    </div>
                    <div className="mt-2 text-xs font-mono text-ink-muted truncate">
                      {cfg?.default_model || 'Default model'}
                    </div>
                  </button>
                );
              })}
            </div>

            {activeProviderCfg?.is_cloud && (
              <div className="flex items-center gap-2.5 rounded-xl border border-brand-beige bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  Cloud AI Provider selected ({form.ai_provider.toUpperCase()}). Verified transcript
                  windows and retrieved textbook snippets will be sent to your configured API key.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-ink-secondary">Model Name</label>
                <input
                  value={form.ai_model}
                  onChange={(e) => setForm({ ...form, ai_model: e.target.value })}
                  placeholder="e.g. llama3.2 or gemini-3.5-flash-lite"
                  className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-secondary">PDF Page Size</label>
                <select
                  value={form.pdf_page_size}
                  onChange={(e) => setForm({ ...form, pdf_page_size: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
                >
                  <option value="A4">A4 Academic Standard</option>
                  <option value="Letter">US Letter</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-primary">Step 5 · Projector &amp; Classroom Display</h3>
            <div className="space-y-2.5">
              {displays.map((d) => {
                const selected = form.projector_display_id === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setForm({ ...form, projector_display_id: d.id })}
                    className={`flex w-full items-center justify-between rounded-xl border p-4 text-left transition-all ${
                      selected
                        ? 'border-brand-roseGold bg-brand-blush/60'
                        : 'border-brand-teaRose/60 bg-white hover:bg-brand-blush/25'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Monitor className="h-5 w-5 text-brand-roseGold" />
                      <div>
                        <div className="font-medium text-sm text-ink-primary">{d.label}</div>
                        <div className="text-xs text-ink-muted">
                          {d.width} × {d.height} · {d.isPrimary ? 'Laptop Primary Screen' : 'External Projector'}
                        </div>
                      </div>
                    </div>
                    {selected && <StatusBadge status="selected" variant="brand" />}
                  </button>
                );
              })}
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-brand-teaRose/60 bg-brand-blush/35 p-3.5 text-sm">
              <input
                type="checkbox"
                checked={form.open_projector_on_start}
                onChange={(e) => setForm({ ...form, open_projector_on_start: e.target.checked })}
                className="accent-brand-roseGold h-4 w-4"
              />
              <span>Automatically open dedicated Projector Board window when lecture starts</span>
            </label>

            <div className="rounded-xl border border-brand-teaRose/70 p-4 space-y-3">
              <div className="text-sm font-semibold text-ink-primary">
                SA-PCG Teacher Control &amp; Projector Visual Budget
              </div>
              <label className="flex items-center gap-2.5 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={form.require_teacher_approval}
                  onChange={(e) => setForm({ ...form, require_teacher_approval: e.target.checked })}
                  className="accent-brand-roseGold h-4 w-4"
                />
                Require explicit teacher approval before projecting AI-generated notes or applying concept-graph updates
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                <div>
                  <label className="text-xs text-ink-secondary">Projector Visual Budget (Max Cards)</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={form.visual_budget_max_cards}
                    onChange={(e) =>
                      setForm({ ...form, visual_budget_max_cards: Number(e.target.value) || 3 })
                    }
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-secondary">High Confidence Threshold</label>
                  <input
                    type="number"
                    min={0.5}
                    max={0.98}
                    step={0.02}
                    value={form.confidence_high_threshold}
                    onChange={(e) =>
                      setForm({ ...form, confidence_high_threshold: Number(e.target.value) || 0.78 })
                    }
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-ink-secondary">Medium Confidence Threshold</label>
                  <input
                    type="number"
                    min={0.25}
                    max={0.85}
                    step={0.02}
                    value={form.confidence_medium_threshold}
                    onChange={(e) =>
                      setForm({ ...form, confidence_medium_threshold: Number(e.target.value) || 0.52 })
                    }
                    className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SecondaryButton type="button" onClick={onCancel}>
            Cancel
          </SecondaryButton>
          {step > 1 && (
            <SecondaryButton type="button" onClick={() => setStep((s) => s - 1)}>
              Previous
            </SecondaryButton>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SecondaryButton type="button" disabled={submitting} onClick={() => handleCreate('draft')}>
            <Save className="h-4 w-4" />
            Save as Draft
          </SecondaryButton>
          {step < 5 ? (
            <PrimaryButton type="button" onClick={() => setStep((s) => s + 1)}>
              Next Step
            </PrimaryButton>
          ) : (
            <PrimaryButton
              type="button"
              accent="red"
              disabled={submitting}
              onClick={() => handleCreate('live')}
            >
              <Play className="h-4 w-4" />
              {submitting ? 'Starting Lecture...' : 'Start Lecture'}
            </PrimaryButton>
          )}
        </div>
      </div>

      {/* Quick Create Subject Modal */}
      <Modal
        open={quickSubjectOpen}
        title="Quick Create Subject"
        onClose={() => setQuickSubjectOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Subject Name *</label>
            <input
              value={quickSub.name}
              onChange={(e) => setQuickSub({ ...quickSub, name: e.target.value })}
              placeholder="e.g. Computer Networks"
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Subject Code *</label>
            <input
              value={quickSub.code}
              onChange={(e) => setQuickSub({ ...quickSub, code: e.target.value })}
              placeholder="e.g. CS402"
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton onClick={() => setQuickSubjectOpen(false)}>Cancel</SecondaryButton>
            <PrimaryButton
              onClick={async () => {
                if (!quickSub.name.trim() || !quickSub.code.trim()) return;
                const created = await api.createSubject({
                  name: quickSub.name,
                  code: quickSub.code,
                  teacher_name: form.teacher_name,
                  department: form.department,
                  institution_name: form.institution_name,
                });
                setQuickSubjectOpen(false);
                setQuickSub({ name: '', code: '' });
                await loadAll();
                setForm((prev) => ({ ...prev, subject_id: created.id }));
                notify('success', 'Subject Created', `${created.code} · ${created.name}`);
              }}
            >
              Create
            </PrimaryButton>
          </div>
        </div>
      </Modal>
    </div>
  );
};
