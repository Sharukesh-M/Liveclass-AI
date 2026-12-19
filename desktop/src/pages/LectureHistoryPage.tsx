import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Download, FileText, History, Image as ImageIcon, Radio, Trash2 } from 'lucide-react';
import {
  ConfirmationDialog,
  DataTable,
  EmptyState,
  FilterDropdown,
  LoadingState,
  Modal,
  PrimaryButton,
  SearchBar,
  SecondaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { composeBoardPages, type BoardPage, type LayoutTemplateKind } from '@/layouts/idle/engine';
import { api, getApiBaseUrl } from '@/services/api';
import type { CanonicalLectureDocument, LectureSummary, SubjectItem } from '@/types/liveclass';
import {
  collectDiagramPngsForDocument,
  downloadBlobFile,
  downloadUrlFile,
  renderBoardToPng,
} from '@/utils/visualizationExport';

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
  const [vizModalLecture, setVizModalLecture] = useState<{
    lecture: LectureSummary;
    doc: CanonicalLectureDocument;
    boards: BoardPage[];
  } | null>(null);
  const [vizLoading, setVizLoading] = useState(false);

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
                  try {
                    const pdf = await api.generateLecturePdf(lec.id);
                    notify('success', 'Lecture Review PDF Ready', pdf.title);
                    await downloadUrlFile(
                      `${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`,
                      `${lec.title || 'lecture_review'}_review.pdf`,
                    );
                  } catch (err) {
                    notify('error', 'PDF Export Failed', err instanceof Error ? err.message : '');
                  }
                }}
                title="Download Lecture Review"
                className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose px-2 py-1 text-[11px] font-medium text-brand-roseGold hover:bg-brand-blush"
              >
                <Download className="h-3 w-3" />
                Notes PDF
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const detail = await api.getLectureDetail(lec.id);
                    const raw = (detail.canonical_document.sections || []).filter(
                      (s) => s.approval_status !== 'rejected',
                    );
                    const overrides = (detail.session.manual_layout_overrides || {}) as Record<
                      string,
                      LayoutTemplateKind
                    >;
                    const bds = composeBoardPages(raw, 1280, overrides);
                    setVizModalLecture({ lecture: lec, doc: detail.canonical_document, boards: bds });
                  } catch (err) {
                    notify('error', 'Failed to load visualizations', err instanceof Error ? err.message : '');
                  }
                }}
                title="Download Visualizations & Concept Graph PDF / PNG"
                className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose px-2 py-1 text-[11px] font-medium text-ink-primary hover:bg-brand-blush"
              >
                <ImageIcon className="h-3 w-3 text-brand-roseGold" />
                Visuals PDF
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.generateReport(lec.id);
                  notify('success', 'Syllabus Coverage Report Ready', 'View it in Coverage Reports.');
                }}
                title="Generate Syllabus Coverage Report"
                className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose px-2 py-1 text-[11px] font-medium text-ink-secondary hover:bg-brand-blush"
              >
                <FileText className="h-3 w-3" />
                Coverage
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const detail = await api.getLectureDetail(lec.id);
                    const pngs = await collectDiagramPngsForDocument(detail.canonical_document);
                    const pdf = await api.exportCompletePdf(lec.id, pngs);
                    notify('success', 'Complete Lecture Documentation Ready', `${pdf.page_count} pages`);
                    await downloadUrlFile(
                      `${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`,
                      `${lec.title || 'lecture'}_complete.pdf`,
                    );
                  } catch (err) {
                    notify('error', 'Complete PDF Failed', err instanceof Error ? err.message : '');
                  }
                }}
                title="Download Complete Lecture Documentation PDF"
                className="inline-flex items-center gap-1 rounded-lg border border-brand-roseGold/60 bg-brand-blush/40 px-2 py-1 text-[11px] font-semibold text-brand-roseGold hover:bg-brand-blush"
              >
                <Download className="h-3 w-3" />
                Complete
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

      <Modal
        open={Boolean(vizModalLecture)}
        title={`Download Visualizations — ${vizModalLecture?.lecture.title || ''}`}
        onClose={() => setVizModalLecture(null)}
      >
        {vizModalLecture && (
          <div className="space-y-4">
            <PrimaryButton
              disabled={vizLoading || vizModalLecture.boards.length === 0}
              onClick={async () => {
                setVizLoading(true);
                try {
                  const diagramPngs = await collectDiagramPngsForDocument(vizModalLecture.doc);
                  const boardPayloads = [];
                  for (const b of vizModalLecture.boards) {
                    const rendered = await renderBoardToPng(
                      vizModalLecture.doc,
                      b,
                      vizModalLecture.boards.length,
                      diagramPngs,
                    );
                    boardPayloads.push({
                      title: rendered.title,
                      topic: rendered.topic,
                      png_data_url: rendered.dataUrl,
                    });
                  }
                  const pdf = await api.exportVisualizationsPdf(vizModalLecture.lecture.id, {
                    boards: boardPayloads,
                    diagram_pngs: diagramPngs,
                  });
                  notify('success', 'Visualizations PDF Ready', `${pdf.page_count} landscape pages`);
                  await downloadUrlFile(
                    `${getApiBaseUrl()}/api/documents/pdfs/${pdf.id}/file`,
                    `${vizModalLecture.lecture.title || 'lecture'}_visualizations.pdf`,
                  );
                } catch (err) {
                  notify('error', 'Export Failed', err instanceof Error ? err.message : '');
                } finally {
                  setVizLoading(false);
                }
              }}
              className="w-full justify-center text-xs"
            >
              <Download className="h-4 w-4" />
              {vizLoading
                ? 'Generating Visualizations PDF...'
                : `Download All Boards (${vizModalLecture.boards.length} Landscape PDF)`}
            </PrimaryButton>

            {vizModalLecture.boards.length === 0 ? (
              <p className="text-xs text-ink-muted">No visualization boards found in this session.</p>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-1.5">
                {vizModalLecture.boards.map((b, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 rounded-xl border border-brand-teaRose/60 bg-white px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-ink-primary truncate">
                      Board {b.pageNumber}: {b.sections[0]?.section?.title || b.topic}
                    </span>
                    <SecondaryButton
                      disabled={vizLoading}
                      onClick={async () => {
                        setVizLoading(true);
                        try {
                          const diagramPngs = await collectDiagramPngsForDocument(vizModalLecture.doc);
                          const rendered = await renderBoardToPng(
                            vizModalLecture.doc,
                            b,
                            vizModalLecture.boards.length,
                            diagramPngs,
                          );
                          downloadBlobFile(rendered.blob, rendered.filename);
                          notify('success', `Board ${b.pageNumber} PNG Downloaded`, rendered.filename);
                        } finally {
                          setVizLoading(false);
                        }
                      }}
                      className="text-[11px] py-1 px-2.5 shrink-0"
                    >
                      PNG
                    </SecondaryButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
