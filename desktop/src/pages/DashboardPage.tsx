import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Clock,
  Cpu,
  Database,
  FilePlus2,
  FileText,
  Mic,
  Plus,
  Radio,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  DocumentCard,
  EmptyState,
  ErrorState,
  LectureCard,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  StatCard,
  StatusBadge,
  SubjectCard,
} from '@/components/ui/DesignSystem';
import { TeacherOnboardingWizard } from '@/components/onboarding/TeacherOnboardingWizard';
import { api, getApiBaseUrl } from '@/services/api';
import type { DashboardSummary, PageId } from '@/types/liveclass';
import { downloadUrlFile } from '@/utils/visualizationExport';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
  onOpenLecture: (sessionId: string) => void;
  onOpenSubject: (subjectId: string) => void;
  teacherName: string;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNavigate,
  onOpenLecture,
  onOpenSubject,
  teacherName,
}) => {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [reminderData, setReminderData] = useState<{
    has_timetable: boolean;
    reminders: Array<Record<string, unknown>>;
    todays_classes: Array<Record<string, unknown>>;
  } | null>(null);
  const [snoozedIds, setSnoozedIds] = useState<Record<string, boolean>>({});

  const load = async (attempt = 0) => {
    if (attempt === 0) setLoading(true);
    setError('');
    try {
      const [res, remRes] = await Promise.all([
        api.dashboard(),
        api.getUpcomingReminders().catch(() => null),
      ]);
      setData(res);
      if (remRes) setReminderData(remRes);
      setLoading(false);
    } catch (err) {
      if (attempt < 5) {
        setTimeout(() => load(attempt + 1), 1500);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to reach LIVECLASS AI backend.');
      setLoading(false);
    }
  };

  useEffect(() => {
    load(0);
  }, []);

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  if (loading) return <LoadingState label="Loading classroom workspace..." />;
  if (error || !data) return <ErrorState message={error || 'Dashboard unavailable'} onRetry={() => load(0)} />;

  return (
    <div className="space-y-6">
      {/* Hero Welcome Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-brand-teaRose/70 bg-gradient-to-r from-brand-blush via-white to-brand-blush/50 p-6 shadow-card sm:flex-row sm:items-center">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-beige/60 bg-white px-3 py-0.5 text-xs font-semibold text-brand-roseGold">
            <Sparkles className="h-3.5 w-3.5 text-brand-beige" />
            Syllabus-Aware Classroom Intelligence
          </span>
          <h2 className="mt-2 font-display text-2xl font-bold text-ink-primary">
            {greeting}, {teacherName || 'Teacher'}
          </h2>
          <p className="mt-0.5 text-sm text-ink-secondary">
            Your intelligent classroom workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <SecondaryButton
            onClick={() => setOnboardingOpen(true)}
            className="px-4 py-3 text-sm"
          >
            <Sparkles className="h-4 w-4 text-brand-roseGold" />
            Guided Setup (6 Steps)
          </SecondaryButton>
          <PrimaryButton
            accent="red"
            onClick={() => onNavigate('new-lecture')}
            className="px-5 py-3 text-sm"
          >
            <Plus className="h-4 w-4" />
            Start New Lecture
          </PrimaryButton>
        </div>
      </div>

      <TeacherOnboardingWizard
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onNavigate={onNavigate}
      />

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total Lectures"
          value={data.stats.total_lectures}
          sublabel="Recorded & draft sessions"
          icon={<Radio className="h-5 w-5" />}
        />
        <StatCard
          label="Subjects"
          value={data.stats.total_subjects}
          sublabel="Active curriculum courses"
          icon={<BookOpen className="h-5 w-5" />}
        />
        <StatCard
          label="Generated Notes"
          value={data.stats.generated_notes}
          sublabel="Structured concept blocks"
          icon={<FileText className="h-5 w-5" />}
        />
        <StatCard
          label="Hours Processed"
          value={`${data.stats.hours_processed}h`}
          sublabel="Verified lecture duration"
          icon={<Clock className="h-5 w-5" />}
        />
      </div>

      {/* 15-Minute Smart Class Reminders & Today's Classes */}
      {reminderData &&
        reminderData.reminders
          .filter((r) => !snoozedIds[String(r.slot_id || '')])
          .map((r) => (
            <section
              key={String(r.slot_id)}
              className="rounded-2xl border border-brand-roseGold/60 bg-brand-blush/60 p-4 shadow-card flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-[240px]">
                <div className="text-xs font-bold uppercase tracking-wide text-brand-roseGold">
                  Upcoming Class Reminder ({String(r.minutes_until_start)} min)
                </div>
                <p className="text-sm font-medium text-ink-primary">{String(r.message || '')}</p>
              </div>
              <div className="flex items-center gap-2">
                <SecondaryButton
                  onClick={() =>
                    setSnoozedIds((prev) => ({ ...prev, [String(r.slot_id || '')]: true }))
                  }
                >
                  Remind Me Later
                </SecondaryButton>
                <PrimaryButton accent="red" onClick={() => onNavigate('new-lecture')}>
                  Start Class
                </PrimaryButton>
              </div>
            </section>
          ))}

      {reminderData && (
        <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="font-display text-base font-bold text-ink-primary">Today&apos;s Classes</h3>
              <p className="text-xs text-ink-muted">
                Your scheduled classes, section progress, and recommended next concept
              </p>
            </div>
            <SecondaryButton onClick={() => onNavigate('subjects')}>
              {reminderData.has_timetable ? 'Manage Classes & Timetable' : 'Set Up Timetable'}
            </SecondaryButton>
          </div>
          {!reminderData.has_timetable ? (
            <p className="text-xs text-ink-muted">
              No timetable configured yet. Add your classes, sections, and class timings under My Classes to enable 15-minute reminders.
            </p>
          ) : reminderData.todays_classes.length === 0 ? (
            <p className="text-xs text-ink-muted">No classes scheduled for today.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {reminderData.todays_classes.map((tc) => {
                const rec = tc.recommended_next_concept as Record<string, unknown> | null;
                return (
                  <div
                    key={String(tc.slot_id)}
                    className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink-primary">
                        {String(tc.class_name)} · {String(tc.section_name)}
                      </span>
                      <span className="text-[11px] font-medium text-brand-roseGold">
                        {String(tc.start_time)}{tc.end_time ? `–${String(tc.end_time)}` : ''}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-ink-secondary">
                      {String(tc.subject_name)} · {String(tc.progress_pct || 0)}% Complete
                    </div>
                    <div className="text-xs text-ink-muted">
                      Last completed: <span className="text-ink-primary">{String(tc.last_completed_concept || 'None yet')}</span>
                    </div>
                    {rec && (
                      <div className="rounded-lg bg-white border border-brand-teaRose/50 px-2.5 py-1.5 text-xs text-ink-primary">
                        <span className="font-semibold text-brand-roseGold">Next Concept:</span> {String(rec.title)}
                      </div>
                    )}
                    <PrimaryButton
                      accent="red"
                      onClick={() => onNavigate('new-lecture')}
                      className="w-full justify-center"
                    >
                      Start Class
                    </PrimaryButton>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SA-PCG Syllabus Coverage & Question Bank Overview */}
      {(data.concept_overview || data.question_bank_overview) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {data.concept_overview && (
            <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-display text-base font-bold text-ink-primary">
                  Syllabus Concept Coverage (SA-PCG)
                </h3>
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 border border-emerald-200">
                    {data.concept_overview.covered} Covered
                  </span>
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 border border-amber-200">
                    {data.concept_overview.partial} Partial
                  </span>
                  <span className="rounded-full bg-gray-100 px-2.5 py-0.5 font-medium text-ink-secondary border border-gray-200">
                    {data.concept_overview.pending} Pending
                  </span>
                </div>
              </div>
              {data.concept_overview.total === 0 ? (
                <p className="text-xs text-ink-muted">
                  Build a Concept Graph inside any Subject to track pending and partially covered concepts.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3">
                    <div className="font-semibold text-amber-900 mb-1.5">Partially Covered Concepts</div>
                    {data.concept_overview.partial_list.length === 0 ? (
                      <p className="text-ink-muted">None partially covered.</p>
                    ) : (
                      <ul className="space-y-1">
                        {data.concept_overview.partial_list.map((c) => (
                          <li key={c.id} className="truncate text-ink-primary">
                            • {c.title} {c.textbook_page ? `(p.${c.textbook_page})` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/30 p-3">
                    <div className="font-semibold text-brand-roseGold mb-1.5">Next Pending Concepts</div>
                    {data.concept_overview.pending_list.length === 0 ? (
                      <p className="text-ink-muted">All mapped concepts covered.</p>
                    ) : (
                      <ul className="space-y-1">
                        {data.concept_overview.pending_list.map((c) => (
                          <li key={c.id} className="truncate text-ink-primary">
                            • {c.title} {c.textbook_page ? `(p.${c.textbook_page})` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {data.question_bank_overview && (
            <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card lg:col-span-4 flex flex-col justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-ink-primary mb-2">
                  Question Bank Overview
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-brand-blush/40 px-3 py-2">
                    <span className="text-ink-secondary">Uploaded Question Papers</span>
                    <span className="font-bold text-ink-primary">{data.question_bank_overview.papers_count}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-emerald-50/70 px-3 py-2">
                    <span className="text-emerald-900">Actual Previous-Year Qs</span>
                    <span className="font-bold text-emerald-800">{data.question_bank_overview.previous_year_count}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-amber-50/70 px-3 py-2">
                    <span className="text-amber-900">AI Practice Questions</span>
                    <span className="font-bold text-amber-800">{data.question_bank_overview.ai_practice_count}</span>
                  </div>
                </div>
              </div>
              <SecondaryButton
                onClick={() => onNavigate('subjects')}
                className="mt-3 w-full text-xs py-1.5"
              >
                Manage Question Bank
              </SecondaryButton>
            </section>
          )}
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left 8 Cols: Recent Lectures + My Subjects */}
        <div className="space-y-6 xl:col-span-8">
          <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-ink-primary">Recent Lectures</h3>
              <SecondaryButton
                onClick={() => onNavigate('lecture-history')}
                className="px-3 py-1.5 text-xs"
              >
                View All
              </SecondaryButton>
            </div>
            {data.recent_lectures.length === 0 ? (
              <EmptyState
                icon={<Radio className="h-5 w-5" />}
                title="No lectures yet"
                description="Configure your first lecture session to capture voice, retrieve textbook context, and project structured notes."
                action={
                  <PrimaryButton accent="red" onClick={() => onNavigate('new-lecture')}>
                    + Start New Lecture
                  </PrimaryButton>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {data.recent_lectures.map((lec) => (
                  <LectureCard
                    key={lec.id}
                    title={lec.title}
                    subjectLabel={lec.subject_code ? `${lec.subject_code} · ${lec.subject_name}` : lec.subject_name}
                    teacherName={lec.teacher_name}
                    date={lec.lecture_date}
                    durationSec={lec.actual_duration_sec}
                    status={lec.status}
                    onOpen={() => onOpenLecture(lec.id)}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-ink-primary">My Subjects</h3>
              <SecondaryButton
                onClick={() => onNavigate('subjects')}
                className="px-3 py-1.5 text-xs"
              >
                Manage Subjects
              </SecondaryButton>
            </div>
            {data.subjects.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" />}
                title="No subjects configured"
                description="Create a subject and upload its syllabus and textbooks to ground AI lecture notes in verified pages."
                action={
                  <SecondaryButton onClick={() => onNavigate('subjects')}>
                    Create Subject
                  </SecondaryButton>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {data.subjects.map((sub) => (
                  <SubjectCard
                    key={sub.id}
                    name={sub.name}
                    code={sub.code}
                    department={sub.department}
                    unitCount={sub.unit_count}
                    docCount={sub.document_count}
                    progressPct={sub.syllabus_progress_pct}
                    onClick={() => onOpenSubject(sub.id)}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right 4 Cols: Quick Actions, System Status, Recent Documents */}
        <div className="space-y-6 xl:col-span-4">
          <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
            <h3 className="font-display text-base font-bold text-ink-primary mb-3">Quick Actions</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <SecondaryButton onClick={() => onNavigate('subjects')} className="justify-start text-xs">
                <FilePlus2 className="h-4 w-4 text-brand-roseGold" />
                Create Subject
              </SecondaryButton>
              <SecondaryButton onClick={() => onNavigate('documents-library')} className="justify-start text-xs">
                <Upload className="h-4 w-4 text-brand-roseGold" />
                Upload Textbook
              </SecondaryButton>
              <SecondaryButton onClick={() => onNavigate('new-lecture')} className="justify-start text-xs">
                <Radio className="h-4 w-4 text-brand-radicalRed" />
                Start Lecture
              </SecondaryButton>
              <SecondaryButton onClick={() => onNavigate('reports')} className="justify-start text-xs">
                <BarChart3 className="h-4 w-4 text-brand-roseGold" />
                View Reports
              </SecondaryButton>
            </div>
          </section>

          <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
            <h3 className="font-display text-base font-bold text-ink-primary mb-3">System Status</h3>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-ink-secondary">
                  <Database className="h-3.5 w-3.5 text-brand-roseGold" />
                  Backend &amp; DB ({data.system_status.database.engine})
                </span>
                <StatusBadge status={data.system_status.backend} />
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-ink-secondary">
                  <Mic className="h-3.5 w-3.5 text-brand-roseGold" />
                  Speech Recognition
                </span>
                <StatusBadge
                  status={data.system_status.stt.installed ? 'connected' : 'model_pending'}
                  variant={data.system_status.stt.installed ? 'success' : 'warning'}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-ink-secondary">
                  <Cpu className="h-3.5 w-3.5 text-brand-roseGold" />
                  LLM ({data.system_status.ai_provider.active})
                </span>
                <StatusBadge
                  status={data.system_status.ai_provider.status || 'untested'}
                  variant={data.system_status.ai_provider.status === 'connected' ? 'success' : 'neutral'}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-ink-secondary">
                  <BookOpen className="h-3.5 w-3.5 text-brand-roseGold" />
                  Hybrid RAG ({data.system_status.rag.vector_store})
                </span>
                <StatusBadge status="connected" />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-brand-teaRose/60 bg-white p-5 shadow-card">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-ink-primary">Recent Documents</h3>
              <button
                type="button"
                onClick={() => onNavigate('generated-documents')}
                className="text-xs font-medium text-brand-roseGold hover:underline"
              >
                All PDFs
              </button>
            </div>
            {data.recent_documents.length === 0 ? (
              <p className="text-xs text-ink-muted py-4 text-center">
                No generated lecture PDFs yet. Complete a lecture to auto-generate academic notes.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.recent_documents.map((doc) => (
                  <DocumentCard
                    key={doc.id}
                    title={doc.title}
                    subtitle="Academic Notes PDF"
                    pageCount={doc.page_count}
                    date={doc.created_at}
                    onPreview={() => onNavigate('generated-documents')}
                    onDownload={() =>
                      void downloadUrlFile(
                        `${getApiBaseUrl()}/api/documents/pdfs/${doc.id}/file`,
                        `${doc.title || 'lecture_notes'}.pdf`,
                      )
                    }
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
