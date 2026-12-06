import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Download, FileText, History, Radio, Trash2 } from 'lucide-react';
import {
  ConfirmationDialog,
  DataTable,
  EmptyState,
  FilterDropdown,
  LoadingState,
  SearchBar,
  SecondaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { api, getApiBaseUrl } from '@/services/api';
import type { LectureSummary, SubjectItem } from '@/types/liveclass';

interface LectureHistoryPageProps {
  initialSearch?: string;
  onOpenLecture: (sessionId: string) => void;
}

export const LectureHistoryPage: React.FC<LectureHistoryPageProps> = ({
  initialSearch = '',
  onOpenLecture,
}) => {
  const { notify } = useToast();
  const [lectures, setLectures] = useState<LectureSummary[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(initialSearch);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LectureSummary | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [lList, sList] = await Promise.all([
        api.listLectures({ q: search, subject_id: subjectFilter, status: statusFilter }),
        api.listSubjects(),
      ]);
      setLectures(lList);
      setSubjects(sList);
    } catch (err) {
      notify('error', 'Failed to load lecture history', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [subjectFilter, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search lectures by title, teacher, or chapter..."
        />
        <SecondaryButton onClick={load} className="text-xs">
          Search
        </SecondaryButton>
        <FilterDropdown
          label="Subject"
          value={subjectFilter}
          onChange={setSubjectFilter}
          options={[
            { value: '', label: 'All Subjects' },
            ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
          ]}
        />
        <FilterDropdown
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'live', label: 'Live' },
            { value: 'paused', label: 'Paused' },
            { value: 'completed', label: 'Completed' },
            { value: 'draft', label: 'Draft' },
          ]}
        />
      </div>

      {loading ? (
        <LoadingState label="Loading lecture archive..." />
      ) : lectures.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6" />}
          title="No Lecture Sessions Found"
          description="Your completed, paused, and draft lecture sessions will appear here with searchable notes, transcripts, and PDF exports."
        />
      ) : (
        <DataTable
          headers={['Lecture Title', 'Subject', 'Teacher', 'Date', 'Duration', 'Notes', 'Status', 'Actions']}
          rows={lectures.map((lec) => [
            <div key="title" className="font-semibold text-ink-primary">
              {lec.title}
              {lec.chapter && <div className="text-xs font-normal text-ink-muted">{lec.chapter}</div>}
            </div>,
            <span key="sub" className="text-xs text-ink-secondary">
              {lec.subject_code ? `${lec.subject_code} · ${lec.subject_name}` : 'General'}
            </span>,
            <span key="teacher" className="text-xs">
              {lec.teacher_name}
            </span>,
            <span key="date" className="inline-flex items-center gap-1 text-xs text-ink-secondary">
              <Calendar className="h-3.5 w-3.5" />
              {lec.lecture_date || '-'}
            </span>,
            <span key="dur" className="inline-flex items-center gap-1 text-xs text-ink-secondary">
              <Clock className="h-3.5 w-3.5" />
              {Math.max(1, Math.round(lec.actual_duration_sec / 60))}m
            </span>,
            <span key="notes" className="text-xs font-medium text-brand-roseGold">
              {lec.notes_count} blocks
            </span>,
            <StatusBadge key="status" status={lec.status} />,
            <div key="actions" className="flex items-center gap-1.5">
              <SecondaryButton
                onClick={() => onOpenLecture(lec.id)}
                className="px-2.5 py-1 text-xs"
              >
                <Radio className="h-3 w-3 text-brand-roseGold" />
                Open
              </SecondaryButton>
              <button
                type="button"
                onClick={async () => {
                  const pdf = await api.generateLecturePdf(lec.id);
                  notify('success', 'PDF Ready', pdf.title);
                  window.open(`${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`, '_blank');
                }}
                title="Generate & Download PDF"
                className="rounded-lg border border-brand-teaRose p-1.5 text-brand-roseGold hover:bg-brand-blush"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.generateReport(lec.id);
                  notify('success', 'Report Updated', 'View it in the Reports tab.');
                }}
                title="Generate Institutional Report"
                className="rounded-lg border border-brand-teaRose p-1.5 text-ink-secondary hover:bg-brand-blush"
              >
                <FileText className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(lec)}
                title="Delete Session"
                className="rounded-lg border border-brand-teaRose p-1.5 text-brand-radicalRed hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>,
          ])}
        />
      )}

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        title="Delete Lecture Session"
        message={`Permanently delete "${deleteTarget?.title}" including its transcripts and generated notes?`}
        confirmLabel="Delete Session"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deleteLecture(deleteTarget.id);
          notify('info', 'Lecture Deleted', deleteTarget.title);
          setDeleteTarget(null);
          await load();
        }}
      />
    </div>
  );
};
