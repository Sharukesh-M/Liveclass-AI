import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, FileQuestion, HelpCircle, Sparkles } from 'lucide-react';
import {
  EmptyState,
  LoadingState,
  PrimaryButton,
  StatusBadge,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { api } from '@/services/api';
import type { SubjectConceptGraph, SubjectItem, SubjectQuestionsResponse } from '@/types/liveclass';

interface QuestionBankPageProps {
  initialSubjectId?: string | null;
}

export const QuestionBankPage: React.FC<QuestionBankPageProps> = ({ initialSubjectId }) => {
  const { notify } = useToast();
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId || '');
  const [loading, setLoading] = useState(true);
  const [qb, setQb] = useState<SubjectQuestionsResponse | null>(null);
  const [graph, setGraph] = useState<SubjectConceptGraph | null>(null);
  const [unitFilter, setUnitFilter] = useState('');
  const [conceptFilter, setConceptFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'previous_year' | 'ai_practice'>('all');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const list = await api.listSubjects();
        setSubjects(list);
        const sid = initialSubjectId || list[0]?.id || '';
        setSubjectId(sid);
      } catch (err) {
        notify('error', 'Failed to load subjects', err instanceof Error ? err.message : '');
      } finally {
        setLoading(false);
      }
    })();
  }, [initialSubjectId]);

  const loadQuestions = async (sid: string) => {
    if (!sid) return;
    try {
      const [qRes, gRes] = await Promise.all([api.listSubjectQuestions(sid), api.getConceptGraph(sid)]);
      setQb(qRes);
      setGraph(gRes);
    } catch (err) {
      notify('error', 'Failed to load Question Bank', err instanceof Error ? err.message : '');
    }
  };

  useEffect(() => {
    if (subjectId) loadQuestions(subjectId);
  }, [subjectId]);

  const selectedSubject = subjects.find((s) => s.id === subjectId) || null;
  const conceptById = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of graph?.nodes || []) m.set(n.id, n.title);
    return m;
  }, [graph]);

  const years = useMemo(() => {
    const set = new Set<string>();
    for (const q of qb?.previous_year_questions || []) {
      if (q.exam_year) set.add(q.exam_year);
    }
    return Array.from(set).sort().reverse();
  }, [qb]);

  const filterFn = (q: SubjectQuestionsResponse['previous_year_questions'][number]) => {
    if (unitFilter && q.unit_id !== unitFilter) return false;
    if (yearFilter && q.exam_year !== yearFilter) return false;
    if (conceptFilter && !(q.concepts || []).some((c) => c.concept_id === conceptFilter)) return false;
    return true;
  };

  const pyqList = (qb?.previous_year_questions || []).filter(filterFn);
  const aiList = (qb?.ai_practice_questions || []).filter(filterFn);

  if (loading) return <LoadingState label="Loading Question Bank..." />;

  if (subjects.length === 0) {
    return (
      <EmptyState
        icon={<HelpCircle className="h-6 w-6" />}
        title="No Subjects Available"
        description="Create a subject and upload previous-year question papers or textbooks to view concept-mapped questions."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-ink-primary">Question Bank</h2>
          <p className="text-xs text-ink-muted">
            Verified previous-year exam questions separated cleanly from textbook-grounded AI practice questions.
          </p>
        </div>
        <PrimaryButton
          accent="red"
          disabled={generating || !subjectId}
          onClick={async () => {
            if (!subjectId) return;
            setGenerating(true);
            try {
              await api.generatePracticeQuestions(subjectId, { count: 4 });
              await loadQuestions(subjectId);
              notify('success', 'Practice Questions Generated', 'Created from approved syllabus concepts.');
            } catch (err) {
              notify('error', 'Generation Failed', err instanceof Error ? err.message : '');
            } finally {
              setGenerating(false);
            }
          }}
        >
          <Sparkles className="h-4 w-4" />
          {generating ? 'Generating...' : 'Generate Practice Questions'}
        </PrimaryButton>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <select
          value={subjectId}
          onChange={(e) => {
            setSubjectId(e.target.value);
            setUnitFilter('');
            setConceptFilter('');
            setYearFilter('');
          }}
          className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs font-medium"
        >
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>
        <select
          value={unitFilter}
          onChange={(e) => setUnitFilter(e.target.value)}
          className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
        >
          <option value="">All Units</option>
          {(selectedSubject?.units || []).map((u) => (
            <option key={u.id} value={u.id}>
              Unit {u.unit_number}: {u.title}
            </option>
          ))}
        </select>
        <select
          value={conceptFilter}
          onChange={(e) => setConceptFilter(e.target.value)}
          className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
        >
          <option value="">All Concepts</option>
          {(graph?.nodes || []).map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
        >
          <option value="">All Exam Years</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value as 'all' | 'previous_year' | 'ai_practice')}
          className="rounded-xl border border-brand-teaRose px-3 py-2 text-xs"
        >
          <option value="all">All Question Types</option>
          <option value="previous_year">Previous-Year Only</option>
          <option value="ai_practice">AI Practice Only</option>
        </select>
      </div>

      {/* Category A: Verified Previous-Year Questions */}
      {(originFilter === 'all' || originFilter === 'previous_year') && (
        <section className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileQuestion className="h-4 w-4 text-brand-roseGold" />
              <h3 className="font-display text-base font-bold text-ink-primary">
                Previous-Year Questions ({pyqList.length})
              </h3>
            </div>
            <StatusBadge variant="success" status="Verified Exam Papers" />
          </div>
          {pyqList.length === 0 ? (
            <p className="text-xs text-ink-muted py-4">
              No verified previous-year questions found for the selected filters. Upload a question paper PDF under Documents to extract authentic exam questions.
            </p>
          ) : (
            <div className="space-y-2.5">
              {pyqList.map((q) => (
                <div key={q.id} className="rounded-xl border border-brand-teaRose/50 bg-brand-blush/20 p-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
                    <span className="font-semibold text-brand-roseGold">
                      {q.source_reference || 'Uploaded Question Paper'}
                      {q.exam_year ? ` · ${q.exam_year}` : ''}
                      {q.page_number ? ` · p.${q.page_number}` : ''}
                    </span>
                    {q.marks ? <span className="rounded bg-white px-2 py-0.5 font-semibold border border-brand-teaRose/50">{q.marks} Marks</span> : null}
                  </div>
                  <p className="text-sm text-ink-primary leading-relaxed">{q.question_text}</p>
                  {(q.concepts || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(q.concepts || []).map((c) => (
                        <span key={c.concept_id} className="rounded-full bg-white border border-brand-teaRose/60 px-2 py-0.5 text-[10px] font-medium text-ink-secondary">
                          {c.concept_title || conceptById.get(c.concept_id) || 'Syllabus Concept'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Category B: AI-Generated Practice Questions */}
      {(originFilter === 'all' || originFilter === 'ai_practice') && (
        <section className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-brand-roseGold" />
              <h3 className="font-display text-base font-bold text-ink-primary">
                AI-Generated Practice Questions ({aiList.length})
              </h3>
            </div>
            <StatusBadge variant="neutral" status="Practice Only (Not Exam PYQ)" />
          </div>
          {aiList.length === 0 ? (
            <p className="text-xs text-ink-muted py-4">
              No AI practice questions generated yet. Click &ldquo;Generate Practice Questions&rdquo; above to create textbook-grounded practice items.
            </p>
          ) : (
            <div className="space-y-2.5">
              {aiList.map((q) => (
                <div key={q.id} className="rounded-xl border border-brand-teaRose/50 bg-white p-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
                    <span>AI Practice · Grounded in approved syllabus</span>
                    {q.marks ? <span className="rounded bg-brand-blush px-2 py-0.5 font-semibold">{q.marks} Marks</span> : null}
                  </div>
                  <p className="text-sm text-ink-primary leading-relaxed">{q.question_text}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
