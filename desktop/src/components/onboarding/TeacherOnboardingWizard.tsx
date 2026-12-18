import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  FileText,
  GraduationCap,
  Mic,
  Monitor,
  Play,
  Sliders,
} from 'lucide-react';
import { Modal, PrimaryButton, SecondaryButton } from '@/components/ui/DesignSystem';
import { VoiceVerificationTestCard } from '@/components/audio/VoiceVerificationTestCard';
import { useToast } from '@/components/ui/ToastContext';
import { useWavRecorder } from '@/hooks/useWavRecorder';
import { api } from '@/services/api';
import type { PageId, VoiceProfileItem } from '@/types/liveclass';

interface TeacherOnboardingWizardProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
}

const STEPS = [
  { num: 1, title: 'Teacher & Voice', icon: Mic },
  { num: 2, title: 'Teaching Materials', icon: BookOpen },
  { num: 3, title: 'Classroom Setup', icon: Monitor },
  { num: 4, title: 'Start Lecture', icon: Play },
  { num: 5, title: 'Adaptive Canvas', icon: Sliders },
  { num: 6, title: '4-Format Export', icon: FileText },
];

export const TeacherOnboardingWizard: React.FC<TeacherOnboardingWizardProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const { notify } = useToast();
  const recorder = useWavRecorder();
  const [step, setStep] = useState(1);
  const [teacherName, setTeacherName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [department, setDepartment] = useState('');
  const [consent, setConsent] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [profiles, setProfiles] = useState<VoiceProfileItem[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [subjectCount, setSubjectCount] = useState(0);

  useEffect(() => {
    if (!open) return;
    Promise.all([api.getSettings(), api.listVoiceProfiles(), api.listSubjects()])
      .then(([cfg, vps, subs]) => {
        const g = (cfg.general || {}) as Record<string, string>;
        setTeacherName((prev) => prev || g.default_teacher_name || 'Professor');
        setInstitutionName((prev) => prev || g.institution_name || '');
        setDepartment((prev) => prev || g.department || '');
        setProfiles(vps);
        if (vps[0]?.id) setSelectedProfileId(vps[0].id);
        setSubjectCount(subs.length);
      })
      .catch(() => {});
  }, [open]);

  const handleSaveIdentity = async () => {
    await api.updateSettings({
      general: {
        default_teacher_name: teacherName.trim() || 'Professor',
        institution_name: institutionName.trim(),
        department: department.trim(),
      },
    });
    notify('success', 'Teacher Profile Saved', teacherName || 'Professor');
  };

  const handleEnrollSample = async () => {
    if (!consent) {
      notify('info', 'Consent Required', 'Please confirm local embedding storage consent.');
      return;
    }
    setEnrolling(true);
    try {
      await handleSaveIdentity();
      const wav = await recorder.recordOneShot(4000);
      const saved = await api.enrollVoiceProfile(teacherName.trim() || 'Professor', true, wav);
      const list = await api.listVoiceProfiles();
      setProfiles(list);
      setSelectedProfileId(saved.id);
      notify('success', 'Teacher Voice Enrolled', `SNR ${saved.enrollment_snr_db ?? '-'} dB`);
    } catch (err) {
      notify('error', 'Enrollment Failed', err instanceof Error ? err.message : '');
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <Modal open={open} title="LIVECLASS AI — 6-Step Teacher Guided Setup" onClose={onClose} maxWidthClass="max-w-3xl">
      <div className="space-y-5">
        {/* Stepper Header */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = step === s.num;
            const done = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => setStep(s.num)}
                className={`rounded-xl border p-2 text-left transition-all ${
                  active
                    ? 'border-brand-roseGold bg-brand-blush text-ink-primary'
                    : done
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-brand-teaRose/60 bg-white text-ink-muted'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span>Step {s.num}</span>
                  {done ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <Icon className="h-3.5 w-3.5" />}
                </div>
                <div className="mt-1 text-[11px] font-semibold line-clamp-1">{s.title}</div>
              </button>
            );
          })}
        </div>

        {/* Step Body */}
        {step === 1 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-ink-primary">
              <GraduationCap className="h-4 w-4 text-brand-roseGold" />
              Step 1 — Teacher Registration & Voice Verification
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                value={teacherName}
                onChange={(e) => setTeacherName(e.target.value)}
                placeholder="Teacher Name"
                className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
              />
              <input
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                placeholder="Institution"
                className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
              />
              <input
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Department"
                className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="accent-brand-roseGold"
                />
                Store local teacher speaker voiceprint (no raw recordings kept).
              </label>
              <div className="flex items-center gap-2">
                <SecondaryButton type="button" onClick={handleSaveIdentity} className="text-xs py-1.5">
                  Save Details
                </SecondaryButton>
                <PrimaryButton type="button" onClick={handleEnrollSample} disabled={enrolling} className="text-xs py-1.5">
                  <Mic className="h-3.5 w-3.5" />
                  {enrolling ? 'Recording 4s...' : 'Enroll Voice (4s)'}
                </PrimaryButton>
              </div>
            </div>

            {profiles.length > 0 && (
              <div className="space-y-2 pt-1">
                <select
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  className="w-full rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      Active Profile: {p.teacher_name} ({p.voiced_duration_sec ?? p.sample_duration_sec}s · SNR {p.enrollment_snr_db ?? '-'} dB)
                    </option>
                  ))}
                </select>
                {selectedProfileId && (
                  <VoiceVerificationTestCard
                    profileId={selectedProfileId}
                    recordSample={(ms) => recorder.recordOneShot(ms)}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-3 text-xs">
            <div className="text-sm font-bold text-ink-primary">Step 2 — Teaching Materials (Syllabus, Textbooks & PYQs)</div>
            <p className="text-ink-secondary leading-relaxed">
              Upload your syllabus PDF, prescribed textbooks (automatically extracting headings, tables, figures, and captions), and previous-year question papers. You currently have <b>{subjectCount}</b> configured subject(s).
            </p>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate('subjects');
                }}
                className="text-xs py-2"
              >
                Open Subjects & Upload Materials
              </PrimaryButton>
              <SecondaryButton
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate('documents-library');
                }}
                className="text-xs py-2"
              >
                Open Document Library
              </SecondaryButton>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-3 text-xs">
            <div className="text-sm font-bold text-ink-primary">Step 3 — Classroom Display & Preferences</div>
            <p className="text-ink-secondary leading-relaxed">
              Select laptop microphone, external USB mic, or pair an Android wireless microphone via QR code, and customize automatic zoom, visual density, and transition preferences.
            </p>
            <SecondaryButton
              type="button"
              onClick={() => {
                onClose();
                onNavigate('settings');
              }}
              className="text-xs py-2"
            >
              Configure Teacher Preferences & AI Providers
            </SecondaryButton>
          </div>
        )}

        {step === 4 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-3 text-xs">
            <div className="text-sm font-bold text-ink-primary">Step 4 — Start Lecture & Teacher Speech Verification</div>
            <p className="text-ink-secondary leading-relaxed">
              Choose subject, syllabus unit, and topic. Automatic speech recognition runs strictly on your verified voice—student chatter is filtered out before AI note generation.
            </p>
            <PrimaryButton
              type="button"
              accent="red"
              onClick={() => {
                onClose();
                onNavigate('new-lecture');
              }}
              className="text-xs py-2"
            >
              <Play className="h-3.5 w-3.5" /> Go to Start New Lecture
            </PrimaryButton>
          </div>
        )}

        {step === 5 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-2.5 text-xs">
            <div className="text-sm font-bold text-ink-primary">Step 5 — Live Classroom & Voice-Driven Adaptive Screen</div>
            <ul className="list-disc pl-4 space-y-1 text-ink-secondary">
              <li>Content generates progressively strictly matching what you actually teach — never dumping future syllabus topics prematurely.</li>
              <li>Use <b>Automatic</b>, <b>Voice</b>, or <b>Hybrid</b> control modes or speak commands like <i>&ldquo;Zoom in&rdquo;</i>, <i>&ldquo;Show complete diagram&rdquo;</i>, <i>&ldquo;Focus on ...&rdquo;</i>, <i>&ldquo;Go back&rdquo;</i>, or <i>&ldquo;Show textbook diagram&rdquo;</i>.</li>
              <li>Approve uncertain alignments, edit transcript lines inline, and switch projector boards anytime.</li>
            </ul>
          </div>
        )}

        {step === 6 && (
          <div className="rounded-xl border border-brand-teaRose/70 bg-white p-4 space-y-2.5 text-xs">
            <div className="text-sm font-bold text-ink-primary">Step 6 — End Lecture & 4-Format Academic Exports</div>
            <p className="text-ink-secondary">
              After ending the session, review syllabus coverage, verify PYQ mappings, and export:
              <b> Lecture Notes PDF</b>, <b>Visualization &amp; Concept Graph PDF</b>, <b>Syllabus Coverage Report</b>, or <b>Complete Lecture Documentation</b>.
            </p>
            <SecondaryButton
              type="button"
              onClick={() => {
                onClose();
                onNavigate('generated-documents');
              }}
              className="text-xs py-2"
            >
              Preview Exported PDFs
            </SecondaryButton>
          </div>
        )}

        {/* Footer Step Navigation */}
        <div className="flex items-center justify-between border-t border-brand-teaRose/40 pt-3">
          <SecondaryButton
            type="button"
            disabled={step <= 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="text-xs py-1.5"
          >
            Previous Step
          </SecondaryButton>
          <div className="text-xs text-ink-muted">Step {step} of 6</div>
          {step < 6 ? (
            <PrimaryButton type="button" onClick={() => setStep((s) => Math.min(6, s + 1))} className="text-xs py-1.5">
              Next Step
            </PrimaryButton>
          ) : (
            <PrimaryButton type="button" onClick={onClose} className="text-xs py-1.5">
              Finish Guide
            </PrimaryButton>
          )}
        </div>
      </div>
    </Modal>
  );
};
