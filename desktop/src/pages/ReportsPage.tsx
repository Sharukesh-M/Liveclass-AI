import React, { useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Download, FileSpreadsheet, Send } from 'lucide-react';
import {
  EmptyState,
  LoadingState,
  Modal,
  PrimaryButton,
  ProgressBar,
  SecondaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { api, getApiBaseUrl } from '@/services/api';
import { downloadUrlFile } from '@/utils/visualizationExport';
import type { SubjectItem } from '@/types/liveclass';

interface ReportItem {
  id: string;
  session_id: string;
  report_data: Record<string, unknown>;
  syllabus_progress_pct: number;
  is_estimated_coverage: boolean;
  approval_status: 'pending_review' | 'approved' | 'needs_revision';
  remarks: string;
  updated_at: string;
}

interface ERPLogItem {
  id: string;
  report_id: string;
  endpoint_url: string;
  status_code?: number;
  status: string;
  response_summary: string;
  submitted_by: string;
  created_at: string;
}

export const ReportsPage: React.FC = () => {
  const { notify } = useToast();
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [erpLogs, setErpLogs] = useState<ERPLogItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [reviewTarget, setReviewTarget] = useState<ReportItem | null>(null);
  const [approvalStatus, setApprovalStatus] = useState<'pending_review' | 'approved' | 'needs_revision'>('approved');
  const [remarks, setRemarks] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [repRes, subList] = await Promise.all([api.listReports(), api.listSubjects()]);
      setReports(repRes.reports);
      setErpLogs(repRes.erp_logs);
      setSubjects(subList);
    } catch (err) {
      notify('error', 'Failed to load reports', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <LoadingState label="Loading institutional reports..." />;

  const approvedCount = reports.filter((r) => r.approval_status === 'approved').length;

  return (
    <div className="space-y-6">
      {/* Subject-wise Syllabus Coverage Summary */}
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-display text-lg font-bold text-ink-primary">
              Subject-Wise Syllabus Coverage
            </h2>
            <p className="text-xs text-ink-secondary">
              Automatically estimated from lecture transcript alignment; verify and adjust topic statuses in Subjects.
            </p>
          </div>
          <span className="rounded-full bg-brand-blush px-3 py-1 text-xs font-medium text-brand-roseGold border border-brand-teaRose">
            {approvedCount} / {reports.length} Reports Teacher-Approved
          </span>
        </div>

        {subjects.length === 0 ? (
          <p className="text-sm text-ink-muted">No subjects configured yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {subjects.map((sub) => (
              <div
                key={sub.id}
                className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-brand-roseGold">{sub.code}</span>
                  <span className="text-ink-muted">{sub.topic_count} syllabus topics</span>
                </div>
                <div className="font-display text-sm font-bold text-ink-primary">{sub.name}</div>
                <ProgressBar value={sub.syllabus_progress_pct} label="Estimated Coverage" />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Institutional Lecture Reports */}
      <div className="space-y-3">
        <h3 className="font-display text-base font-bold text-ink-primary">
          Lecture Reports &amp; Institutional Export
        </h3>

        {reports.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="h-6 w-6" />}
            title="No Lecture Reports Yet"
            description="Complete a lecture or generate a report from Lecture History to review syllabus coverage, approve notes, and export CSV/PDF."
          />
        ) : (
          <div className="space-y-3">
            {reports.map((rep) => {
              const rd = rep.report_data || {};
              const topics = (rd.topics_covered as string[]) || [];
              return (
                <div
                  key={rep.id}
                  className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-display text-base font-bold text-ink-primary">
                          {String(rd.lecture_title || 'Lecture Report')}
                        </h4>
                        <StatusBadge status={rep.approval_status} />
                      </div>
                      <div className="mt-1 text-xs text-ink-secondary">
                        {String(rd.subject || 'General')} · Teacher: {String(rd.teacher || '-')} · Date:{' '}
                        {String(rd.lecture_date || '-')} ({String(rd.day || '')}) · Duration:{' '}
                        {Math.round(Number(rd.duration_sec || 0) / 60)} min
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {topics.map((t, i) => (
                          <span
                            key={i}
                            className="rounded-full bg-brand-blush px-2.5 py-0.5 text-xs text-brand-roseGold border border-brand-teaRose/60"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      {((rd.concepts_covered as string[])?.length > 0 ||
                        (rd.concepts_partial as string[])?.length > 0 ||
                        (rd.concepts_pending as string[])?.length > 0) && (
                        <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                          <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800 border border-emerald-200">
                            Covered: {(rd.concepts_covered as string[])?.length || 0}
                          </span>
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900 border border-amber-200">
                            Partial: {(rd.concepts_partial as string[])?.length || 0}
                          </span>
                          <span className="rounded bg-gray-100 px-2 py-0.5 text-ink-secondary border border-gray-200">
                            Pending: {(rd.concepts_pending as string[])?.length || 0}
                          </span>
                          {(rd.previous_year_questions_mapped as unknown[])?.length > 0 && (
                            <span className="rounded bg-brand-blush px-2 py-0.5 text-brand-roseGold border border-brand-teaRose">
                              Mapped PYQs: {(rd.previous_year_questions_mapped as unknown[]).length}
                            </span>
                          )}
                        </div>
                      )}
                      {Boolean(rd.latency_metrics) && (
                        <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-ink-muted">
                          {Object.entries(
                            rd.latency_metrics as Record<string, { count: number; p50_ms: number | null; p95_ms: number | null }>,
                          )
                            .filter(([, m]) => m.count > 0)
                            .map(([stage, m]) => (
                              <span key={stage} className="rounded bg-surface-warm px-2 py-0.5 border border-brand-teaRose/40">
                                {stage}: p50 {m.p50_ms}ms / p95 {m.p95_ms}ms
                              </span>
                            ))}
                        </div>
                      )}
                      {rep.remarks && (
                        <p className="mt-2 text-xs text-ink-secondary italic">Remarks: {rep.remarks}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <SecondaryButton
                        onClick={() => {
                          setReviewTarget(rep);
                          setApprovalStatus(rep.approval_status);
                          setRemarks(rep.remarks || '');
                        }}
                        className="text-xs py-1.5"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-brand-roseGold" />
                        Review &amp; Approve
                      </SecondaryButton>
                      <SecondaryButton
                        onClick={() =>
                          void downloadUrlFile(
                            `${getApiBaseUrl()}/api/documents/reports/${rep.id}/export/pdf`,
                            `coverage_report_${rep.id.slice(0, 8)}.pdf`,
                          )
                        }
                        className="text-xs py-1.5"
                      >
                        <Download className="h-3.5 w-3.5" />
                        PDF
                      </SecondaryButton>
                      <SecondaryButton
                        onClick={() =>
                          void downloadUrlFile(
                            `${getApiBaseUrl()}/api/documents/reports/${rep.id}/export/csv`,
                            `coverage_report_${rep.id.slice(0, 8)}.csv`,
                          )
                        }
                        className="text-xs py-1.5"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        CSV
                      </SecondaryButton>
                      <PrimaryButton
                        onClick={async () => {
                          try {
                            const res = await api.submitReportToErp(rep.id);
                            notify('success', 'ERP Submission', `Status: ${res.status}`);
                            await load();
                          } catch (err) {
                            notify('error', 'ERP Submission Unavailable', err instanceof Error ? err.message : '');
                          }
                        }}
                        className="text-xs py-1.5"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Submit ERP
                      </PrimaryButton>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ERP Submission History */}
      {erpLogs.length > 0 && (
        <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
          <h3 className="font-display text-sm font-bold text-ink-primary mb-3">
            Institutional ERP Submission History
          </h3>
          <div className="space-y-2 text-xs">
            {erpLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between rounded-xl border border-brand-teaRose/50 px-3 py-2"
              >
                <div>
                  <span className="font-semibold text-ink-primary">{log.endpoint_url}</span>
                  <span className="ml-2 text-ink-muted">by {log.submitted_by}</span>
                </div>
                <StatusBadge status={log.status === 'submitted' ? 'approved' : 'failed'} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Teacher Approval Modal */}
      <Modal
        open={Boolean(reviewTarget)}
        title="Teacher Report Approval"
        onClose={() => setReviewTarget(null)}
      >
        <div className="space-y-4">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Approval Status</label>
            <select
              value={approvalStatus}
              onChange={(e) => setApprovalStatus(e.target.value as typeof approvalStatus)}
              className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
            >
              <option value="approved">Approved for Institutional Record</option>
              <option value="pending_review">Pending Review</option>
              <option value="needs_revision">Needs Revision</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Teacher / Reviewer Remarks</label>
            <textarea
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional syllabus alignment notes or remarks..."
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setReviewTarget(null)}>Cancel</SecondaryButton>
            <PrimaryButton
              onClick={async () => {
                if (!reviewTarget) return;
                await api.updateReportApproval(reviewTarget.id, approvalStatus, remarks);
                setReviewTarget(null);
                await load();
                notify('success', 'Report Approval Saved', `Status: ${approvalStatus}`);
              }}
            >
              Save Approval
            </PrimaryButton>
          </div>
        </div>
      </Modal>
    </div>
  );
};
