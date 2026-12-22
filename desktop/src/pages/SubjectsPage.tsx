import React, { useEffect, useState } from 'react';
import { BookOpen, FileUp, FolderPlus, GitBranch, HelpCircle, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  ConfirmationDialog,
  EmptyState,
  LoadingState,
  Modal,
  PrimaryButton,
  ProgressBar,
  SearchBar,
  SecondaryButton,
  StatusBadge,
  UploadZone,
} from '@/components/ui/DesignSystem';
import { ConceptGraphPanel } from '@/components/visuals/ConceptGraphPanel';
import { useToast } from '@/components/ui/ToastContext';
import { api } from '@/services/api';
import type { SubjectConceptGraph, SubjectItem, SubjectQuestionsResponse } from '@/types/liveclass';

interface SubjectsPageProps {
  initialSubjectId?: string | null;
}

export const SubjectsPage: React.FC<SubjectsPageProps> = ({ initialSubjectId }) => {
  const { notify } = useToast();
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSubjectId || null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [unitOpen, setUnitOpen] = useState(false);
  const [topicUnitId, setTopicUnitId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SubjectItem | null>(null);

  // Subject form
  const [form, setForm] = useState({
    name: '',
    code: '',
    department: '',
    semester: '',
    class_year: '',
    teacher_name: '',
    institution_name: '',
    course_details: '',
  });
  const [unitForm, setUnitForm] = useState({ unit_number: 1, title: '', description: '' });
  const [topicTitle, setTopicTitle] = useState('');

  // Quick upload inside subject
  const [uploadType, setUploadType] = useState<'syllabus' | 'textbook' | 'notes' | 'reference' | 'question_paper'>('textbook');
  const [uploadChapter, setUploadChapter] = useState('');
  const [uploadYear, setUploadYear] = useState('');
  const [uploading, setUploading] = useState(false);

  // SA-PCG Concept Graph & Question Bank
  const [conceptGraph, setConceptGraph] = useState<SubjectConceptGraph | null>(null);
  const [questionBank, setQuestionBank] = useState<SubjectQuestionsResponse | null>(null);
  const [conceptModalOpen, setConceptModalOpen] = useState(false);
  const [newConcept, setNewConcept] = useState({ title: '', subtopic: '', description: '', textbook_page: '' });
  const [generatingPractice, setGeneratingPractice] = useState(false);

  // Classes, Sections & Timetable
  const [classes, setClasses] = useState<Array<Record<string, unknown>>>([]);
  const [timetable, setTimetable] = useState<Array<Record<string, unknown>>>([]);
  const [newClassName, setNewClassName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [ttForm, setTtForm] = useState({ section_id: '', subject_id: '', day_of_week: 0, start_time: '10:00', end_time: '10:50' });

  const loadSubjectIntelligence = async (sid: string) => {
    try {
      const [g, qb] = await Promise.all([api.getConceptGraph(sid), api.listSubjectQuestions(sid)]);
      setConceptGraph(g);
      setQuestionBank(qb);
    } catch {
      // ignore if empty
    }
  };

  const loadSubjects = async (preferId?: string) => {
    setLoading(true);
    try {
      const [list, clsList, ttList] = await Promise.all([
        api.listSubjects(),
        api.listClasses().catch(() => []),
        api.listTimetable().catch(() => []),
      ]);
      setSubjects(list);
      setClasses(clsList);
      setTimetable(ttList);
      if (clsList.length > 0 && !selectedClassId) {
        setSelectedClassId(String(clsList[0].id || ''));
      }
      if (preferId) {
        setSelectedId(preferId);
      } else if (list.length > 0 && (!selectedId || !list.some((s) => s.id === selectedId))) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      notify('error', 'Failed to load subjects', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSubjects(initialSubjectId || undefined);
  }, [initialSubjectId]);

  useEffect(() => {
    if (selectedId) {
      loadSubjectIntelligence(selectedId);
    }
  }, [selectedId]);

  const selected = subjects.find((s) => s.id === selectedId) || null;
  const filtered = subjects.filter(
    (s) =>
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.code.toLowerCase().includes(search.toLowerCase()),
  );

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim()) return;
    try {
      const created = await api.createSubject(form);
      notify('success', 'Subject Created', `${created.code} · ${created.name}`);
      setCreateOpen(false);
      setForm({
        name: '',
        code: '',
        department: '',
        semester: '',
        class_year: '',
        teacher_name: '',
        institution_name: '',
        course_details: '',
      });
      await loadSubjects(created.id);
    } catch (err) {
      notify('error', 'Could not create subject', err instanceof Error ? err.message : '');
    }
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !unitForm.title.trim()) return;
    try {
      await api.createUnit(selected.id, unitForm);
      notify('success', 'Unit Added', unitForm.title);
      setUnitOpen(false);
      setUnitForm({ unit_number: selected.units.length + 2, title: '', description: '' });
      await loadSubjects(selected.id);
    } catch (err) {
      notify('error', 'Could not add unit', err instanceof Error ? err.message : '');
    }
  };

  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !topicUnitId || !topicTitle.trim()) return;
    try {
      await api.createTopic(selected.id, topicUnitId, { title: topicTitle.trim() });
      notify('success', 'Topic Added', topicTitle);
      setTopicTitle('');
      setTopicUnitId(null);
      await loadSubjects(selected.id);
    } catch (err) {
      notify('error', 'Could not add topic', err instanceof Error ? err.message : '');
    }
  };

  const handleUploadPdf = async (file: File) => {
    if (!selected) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('doc_type', uploadType);
      fd.append('chapter', uploadChapter);
      fd.append('exam_year', uploadYear);
      fd.append('title', file.name.replace(/\.pdf$/i, ''));
      const res = await api.uploadSubjectDocument(selected.id, fd);
      notify(
        'success',
        'PDF Indexed Successfully',
        `${res.title} · ${res.page_count} pages, ${res.chunk_count} searchable chunks.`,
      );
      setUploadChapter('');
      setUploadYear('');
      await loadSubjects(selected.id);
      await loadSubjectIntelligence(selected.id);
    } catch (err) {
      notify('error', 'PDF Upload Failed', err instanceof Error ? err.message : '');
    } finally {
      setUploading(false);
    }
  };

  if (loading) return <LoadingState label="Loading subjects..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBar value={search} onChange={setSearch} placeholder="Search subjects by name or code..." />
        <PrimaryButton onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New Subject
        </PrimaryButton>
      </div>

      {/* Classes, Sections & Timetable Management */}
      <section className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-ink-primary">
              Classes, Sections &amp; Timetable
            </h3>
            <p className="text-xs text-ink-muted">
              Track independent syllabus progress per class &amp; section and configure 15-minute class reminders.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="New Class (e.g. Class 10)"
              className="rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
            />
            <SecondaryButton
              onClick={async () => {
                if (!newClassName.trim()) return;
                const created = await api.createClass({ name: newClassName.trim() });
                setNewClassName('');
                setSelectedClassId(String(created.id || ''));
                await loadSubjects();
              }}
              className="px-3 py-1.5 text-xs"
            >
              + Add Class
            </SecondaryButton>
          </div>
        </div>

        {classes.length > 0 && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-brand-teaRose/50 bg-brand-blush/20 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="rounded-lg border border-brand-teaRose bg-white px-2.5 py-1 text-xs font-medium"
                >
                  {classes.map((c) => (
                    <option key={String(c.id)} value={String(c.id)}>
                      {String(c.name)}
                    </option>
                  ))}
                </select>
                <input
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  placeholder="Section (e.g. Section A)"
                  className="rounded-lg border border-brand-teaRose bg-white px-2.5 py-1 text-xs flex-1 min-w-[120px]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!selectedClassId || !newSectionName.trim()) return;
                    await api.createSection(selectedClassId, { name: newSectionName.trim() });
                    setNewSectionName('');
                    await loadSubjects();
                  }}
                  className="rounded-lg bg-brand-roseGold px-2.5 py-1 text-xs font-semibold text-white"
                >
                  + Section
                </button>
              </div>
              <div className="space-y-2">
                {(
                  (classes.find((c) => String(c.id) === selectedClassId)?.sections as Array<Record<string, unknown>>) || []
                ).map((sec) => {
                  const secSubjects = (sec.subjects as Array<Record<string, unknown>>) || [];
                  return (
                    <div key={String(sec.id)} className="rounded-lg bg-white border border-brand-teaRose/50 p-2.5 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-ink-primary">{String(sec.name)}</span>
                        {selected && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.assignSubjectToSection(String(sec.id), { subject_id: selected.id });
                              await loadSubjects();
                            }}
                            className="text-[11px] font-semibold text-brand-roseGold hover:underline"
                          >
                            + Assign {selected.code}
                          </button>
                        )}
                      </div>
                      {secSubjects.length === 0 ? (
                        <div className="text-[11px] text-ink-muted">No subjects assigned yet.</div>
                      ) : (
                        secSubjects.map((asg) => (
                          <div key={String(asg.id)} className="flex items-center justify-between text-[11px] text-ink-secondary">
                            <span>
                              {String(asg.subject_name)} ({String(asg.covered || 0)} covered · {String(asg.partial || 0)} partial)
                            </span>
                            <span className="font-semibold text-brand-roseGold">{String(asg.progress_pct || 0)}%</span>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-brand-teaRose/50 bg-brand-blush/20 p-3.5 space-y-2.5">
              <div className="text-xs font-bold text-ink-primary">Weekly Timetable (15-Min Reminders)</div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={ttForm.section_id}
                  onChange={(e) => setTtForm({ ...ttForm, section_id: e.target.value })}
                  className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-xs"
                >
                  <option value="">Select Section</option>
                  {classes.flatMap((c) =>
                    ((c.sections as Array<Record<string, unknown>>) || []).map((sec) => (
                      <option key={String(sec.id)} value={String(sec.id)}>
                        {String(c.name)} — {String(sec.name)}
                      </option>
                    )),
                  )}
                </select>
                <select
                  value={ttForm.subject_id}
                  onChange={(e) => setTtForm({ ...ttForm, subject_id: e.target.value })}
                  className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-xs"
                >
                  <option value="">Subject</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={ttForm.day_of_week}
                  onChange={(e) => setTtForm({ ...ttForm, day_of_week: Number(e.target.value) })}
                  className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-xs"
                >
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, idx) => (
                    <option key={d} value={idx}>
                      {d}
                    </option>
                  ))}
                </select>
                <input
                  type="time"
                  value={ttForm.start_time}
                  onChange={(e) => setTtForm({ ...ttForm, start_time: e.target.value })}
                  className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const cls = classes.find((c) =>
                      ((c.sections as Array<Record<string, unknown>>) || []).some((s) => String(s.id) === ttForm.section_id),
                    );
                    if (!cls || !ttForm.section_id || !ttForm.subject_id) return;
                    await api.createTimetableSlot({
                      class_id: String(cls.id),
                      section_id: ttForm.section_id,
                      subject_id: ttForm.subject_id,
                      day_of_week: ttForm.day_of_week,
                      start_time: ttForm.start_time,
                      end_time: ttForm.end_time,
                    });
                    await loadSubjects();
                  }}
                  className="rounded-lg bg-brand-roseGold px-2.5 py-1 text-xs font-semibold text-white"
                >
                  + Add Slot
                </button>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {timetable.map((sl) => (
                  <div key={String(sl.id)} className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1 text-[11px] border border-brand-teaRose/40">
                    <span>
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][Number(sl.day_of_week || 0)]} {String(sl.start_time)} ·{' '}
                      <strong>{String(sl.class_name)} {String(sl.section_name)}</strong> — {String(sl.subject_name)}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteTimetableSlot(String(sl.id));
                        await loadSubjects();
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {subjects.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-6 w-6" />}
          title="No Subjects Created Yet"
          description="Create your first subject to organize units, syllabus topics, and textbook PDFs for grounded AI lecture notes."
          action={
            <PrimaryButton onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Create First Subject
            </PrimaryButton>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Subject List */}
          <div className="space-y-2.5 lg:col-span-4">
            {filtered.map((s) => {
              const active = s.id === selected?.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  className={`w-full text-left rounded-2xl border p-4 transition-all ${
                    active
                      ? 'border-brand-roseGold bg-brand-blush/60 shadow-card'
                      : 'border-brand-teaRose/60 bg-white hover:bg-brand-blush/30'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded-lg bg-white px-2 py-0.5 text-xs font-semibold text-brand-roseGold border border-brand-teaRose/70">
                      {s.code}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {s.unit_count} units · {s.document_count} PDFs
                    </span>
                  </div>
                  <div className="mt-2 font-display font-bold text-ink-primary">{s.name}</div>
                  <div className="mt-1 text-xs text-ink-secondary">
                    {[s.department, s.semester, s.class_year].filter(Boolean).join(' · ') || 'Academic Course'}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Subject Detail */}
          {selected && (
            <div className="space-y-6 lg:col-span-8">
              <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
                      {selected.code} · {selected.department || 'Department'}
                    </div>
                    <h2 className="mt-1 font-display text-xl font-bold text-ink-primary">
                      {selected.name}
                    </h2>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Teacher: {selected.teacher_name || 'Unassigned'} · Semester: {selected.semester || '-'} · Class: {selected.class_year || '-'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SecondaryButton
                      onClick={() => {
                        setUnitForm({ unit_number: selected.units.length + 1, title: '', description: '' });
                        setUnitOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Add Unit
                    </SecondaryButton>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(selected)}
                      className="rounded-xl border border-brand-teaRose p-2 text-brand-radicalRed hover:bg-rose-50"
                      title="Delete Subject"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                {selected.course_details && (
                  <p className="mt-3 text-sm text-ink-secondary">{selected.course_details}</p>
                )}
                <div className="mt-4">
                  <ProgressBar
                    value={selected.syllabus_progress_pct}
                    label="Estimated Syllabus Coverage (Auto-tracked & Teacher-editable)"
                  />
                </div>
              </div>

              {/* Units & Topics */}
              <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
                <h3 className="font-display text-base font-bold text-ink-primary mb-4">
                  Curriculum Units &amp; Topics
                </h3>
                {selected.units.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No units added yet. Add units manually or upload a Syllabus PDF below to auto-extract units.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {selected.units.map((u) => (
                      <div key={u.id} className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-4">
                        <div className="flex items-center justify-between">
                          <div className="font-display font-semibold text-ink-primary">
                            Unit {u.unit_number}: {u.title}
                          </div>
                          <button
                            type="button"
                            onClick={() => setTopicUnitId(u.id)}
                            className="text-xs font-semibold text-brand-roseGold hover:underline"
                          >
                            + Add Topic
                          </button>
                        </div>
                        {u.topics.length > 0 && (
                          <div className="mt-3 space-y-1.5">
                            {u.topics.map((t) => (
                              <div
                                key={t.id}
                                className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-brand-teaRose/40"
                              >
                                <span className="font-medium text-ink-primary">{t.title}</span>
                                <select
                                  value={t.coverage_status}
                                  onChange={async (e) => {
                                    await api.updateTopicCoverage(t.id, e.target.value);
                                    await loadSubjects(selected.id);
                                  }}
                                  className="rounded-lg border border-brand-teaRose/70 bg-brand-blush/40 px-2 py-1 text-xs text-ink-primary"
                                >
                                  <option value="not_covered">Not Covered</option>
                                  <option value="partially_covered">Partially Covered</option>
                                  <option value="covered">Covered</option>
                                </select>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PDF Upload & Indexing inside Subject */}
              <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="font-display text-base font-bold text-ink-primary flex items-center gap-2">
                    <FileUp className="h-4 w-4 text-brand-roseGold" />
                    Upload Syllabus, Textbook, or Notes PDF
                  </h3>
                  <div className="flex items-center gap-2">
                    <select
                      value={uploadType}
                      onChange={(e) => setUploadType(e.target.value as typeof uploadType)}
                      className="rounded-xl border border-brand-teaRose bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="textbook">Prescribed Textbook</option>
                      <option value="syllabus">Syllabus</option>
                      <option value="question_paper">Previous-Year Question Paper</option>
                      <option value="notes">Lecture Notes</option>
                      <option value="reference">Reference Material</option>
                    </select>
                    {uploadType === 'question_paper' ? (
                      <input
                        type="text"
                        value={uploadYear}
                        onChange={(e) => setUploadYear(e.target.value)}
                        placeholder="Exam Year (e.g. 2024)"
                        className="rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                      />
                    ) : (
                      <input
                        type="text"
                        value={uploadChapter}
                        onChange={(e) => setUploadChapter(e.target.value)}
                        placeholder="Chapter (optional)"
                        className="rounded-xl border border-brand-teaRose px-3 py-1.5 text-xs"
                      />
                    )}
                  </div>
                </div>

                <UploadZone
                  label={uploading ? 'Extracting & indexing PDF...' : 'Drop PDF here or click to browse'}
                  hint="Extracts page numbers, headings, chunks, and builds Hybrid BM25 + Vector index"
                  disabled={uploading}
                  onFileSelected={handleUploadPdf}
                />

                {selected.documents.length > 0 && (
                  <div className="space-y-2 pt-2">
                    {selected.documents.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-xl border border-brand-teaRose/50 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-ink-primary">{d.title}</span>
                          <span className="ml-2 text-ink-muted">
                            ({d.doc_type}) · {d.page_count} pages · {d.chunk_count} chunks
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={d.indexing_status} />
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteSubjectDocument(d.id);
                              await loadSubjects(selected.id);
                            }}
                            className="text-brand-radicalRed hover:opacity-75"
                            title="Delete PDF"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* SA-PCG Concept Graph Builder & Preview */}
              <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-ink-primary flex items-center gap-2">
                      <GitBranch className="h-4 w-4 text-brand-roseGold" />
                      Pre-Class Syllabus Concept Graph (SA-PCG)
                    </h3>
                    <p className="text-xs text-ink-secondary">
                      Extracts syllabus &amp; textbook concepts with verified page anchors. Click a concept to inspect or edit coverage.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SecondaryButton
                      onClick={() => setConceptModalOpen(true)}
                      className="px-3 py-1.5 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Concept
                    </SecondaryButton>
                    <PrimaryButton
                      onClick={async () => {
                        const built = await api.buildConceptGraph(selected.id);
                        setConceptGraph(built);
                        notify('success', 'Concept Graph Built', `${built.total_concepts} concepts anchored.`);
                      }}
                      className="px-3 py-1.5 text-xs"
                    >
                      Build / Refresh Graph
                    </PrimaryButton>
                  </div>
                </div>

                <ConceptGraphPanel
                  graph={conceptGraph}
                  maxVisibleNodes={8}
                  onChangeConceptState={async (cid, st) => {
                    const updated = await api.updateConceptNode(cid, {
                      coverage_state: st,
                      is_teacher_confirmed: true,
                    });
                    setConceptGraph(updated);
                    await loadSubjects(selected.id);
                  }}
                />
              </div>

              {/* Question Bank: Strict Separation of Actual PYQs vs AI Practice */}
              <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-ink-primary flex items-center gap-2">
                      <HelpCircle className="h-4 w-4 text-brand-roseGold" />
                      Examination Question Bank &amp; Concept Mapping
                    </h3>
                    <p className="text-xs text-ink-secondary">
                      Actual Previous-Year Questions (from uploaded papers) are strictly separated from AI-Generated Practice Questions.
                    </p>
                  </div>
                  <SecondaryButton
                    disabled={generatingPractice}
                    onClick={async () => {
                      setGeneratingPractice(true);
                      try {
                        await api.generatePracticeQuestions(selected.id, { count: 3, marks: 5 });
                        await loadSubjectIntelligence(selected.id);
                        notify('success', 'Practice Questions Drafted', 'Review and approve them below.');
                      } catch (err) {
                        notify('error', 'Practice Generation Failed', err instanceof Error ? err.message : '');
                      } finally {
                        setGeneratingPractice(false);
                      }
                    }}
                    className="px-3 py-1.5 text-xs"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-brand-beige" />
                    {generatingPractice ? 'Drafting...' : 'Draft AI Practice Qs'}
                  </SecondaryButton>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* Actual Previous-Year Questions */}
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/35 p-4 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                      Actual Previous-Year Questions ({questionBank?.previous_year_questions.length || 0})
                    </div>
                    {!questionBank || questionBank.previous_year_questions.length === 0 ? (
                      <p className="text-xs text-ink-muted">
                        Upload a Previous-Year Question Paper PDF above to extract and map real exam questions.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {questionBank.previous_year_questions.map((q) => (
                          <div key={q.id} className="rounded-lg bg-white p-2.5 text-xs border border-emerald-200/80 space-y-1.5">
                            <div className="font-medium text-ink-primary">{q.question_text}</div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                              <span>
                                {q.exam_year || 'PYQ'} {q.marks ? `· ${q.marks}m` : ''}{' '}
                                {q.page_number ? `· p.${q.page_number}` : ''}
                              </span>
                              {conceptGraph && conceptGraph.nodes.length > 0 && (
                                <select
                                  value={q.concepts?.[0]?.concept_id || ''}
                                  onChange={async (e) => {
                                    if (!e.target.value) return;
                                    await api.remapQuestion(q.id, e.target.value);
                                    await loadSubjectIntelligence(selected.id);
                                    notify('success', 'Mapping Saved', 'Question mapped to concept.');
                                  }}
                                  className="rounded border border-brand-teaRose px-1.5 py-0.5 text-[11px]"
                                >
                                  <option value="">Map to concept...</option>
                                  {conceptGraph.nodes.map((cn) => (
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
                  </div>

                  {/* AI-Generated Practice Questions */}
                  <div className="rounded-xl border border-brand-beige/70 bg-amber-50/35 p-4 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                      AI-Generated Practice Questions ({questionBank?.ai_practice_questions.length || 0})
                    </div>
                    {!questionBank || questionBank.ai_practice_questions.length === 0 ? (
                      <p className="text-xs text-ink-muted">
                        Click "Draft AI Practice Qs" to create textbook-grounded practice questions for teacher review.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {questionBank.ai_practice_questions.map((q) => (
                          <div key={q.id} className="rounded-lg bg-white p-2.5 text-xs border border-brand-beige/60 space-y-1.5">
                            <div className="font-medium text-ink-primary">{q.question_text}</div>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-ink-muted">{q.source_reference}</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.approveQuestion(q.id, !q.teacher_approved);
                                  await loadSubjectIntelligence(selected.id);
                                }}
                                className={`rounded-full px-2 py-0.5 font-semibold border ${
                                  q.teacher_approved
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-brand-blush text-brand-roseGold border-brand-teaRose'
                                }`}
                              >
                                {q.teacher_approved ? 'Teacher Approved' : 'Approve Practice Q'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Subject Modal */}
      <Modal open={createOpen} title="Create New Subject" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateSubject} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-ink-secondary">Subject Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Operating Systems"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Subject Code *</label>
              <input
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. CS301"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Department</label>
              <input
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="Computer Science"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Semester / Class</label>
              <input
                value={form.semester}
                onChange={(e) => setForm({ ...form, semester: e.target.value })}
                placeholder="Semester 5 / Year 3"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Teacher Name</label>
              <input
                value={form.teacher_name}
                onChange={(e) => setForm({ ...form, teacher_name: e.target.value })}
                placeholder="Dr. A. Sharma"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Institution Name</label>
              <input
                value={form.institution_name}
                onChange={(e) => setForm({ ...form, institution_name: e.target.value })}
                placeholder="Institute of Technology"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Course Details</label>
            <textarea
              rows={2}
              value={form.course_details}
              onChange={(e) => setForm({ ...form, course_details: e.target.value })}
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit">Create Subject</PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Add Unit Modal */}
      <Modal open={unitOpen} title="Add Curriculum Unit" onClose={() => setUnitOpen(false)}>
        <form onSubmit={handleAddUnit} className="space-y-3">
          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-medium text-ink-secondary">Unit #</label>
              <input
                type="number"
                min={1}
                value={unitForm.unit_number}
                onChange={(e) => setUnitForm({ ...unitForm, unit_number: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div className="col-span-3">
              <label className="text-xs font-medium text-ink-secondary">Unit Title *</label>
              <input
                required
                value={unitForm.title}
                onChange={(e) => setUnitForm({ ...unitForm, title: e.target.value })}
                placeholder="e.g. Process Scheduling & Synchronization"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton type="button" onClick={() => setUnitOpen(false)}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit">Add Unit</PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Add Topic Modal */}
      <Modal open={Boolean(topicUnitId)} title="Add Syllabus Topic" onClose={() => setTopicUnitId(null)}>
        <form onSubmit={handleAddTopic} className="space-y-3">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Topic Title *</label>
            <input
              required
              value={topicTitle}
              onChange={(e) => setTopicTitle(e.target.value)}
              placeholder="e.g. Deadlock Prevention and Banker's Algorithm"
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton type="button" onClick={() => setTopicUnitId(null)}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit">Add Topic</PrimaryButton>
          </div>
        </form>
      </Modal>

      <Modal open={conceptModalOpen} title="Add Syllabus Concept Node" onClose={() => setConceptModalOpen(false)}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!selected || !newConcept.title.trim()) return;
            const updated = await api.createConceptNode(selected.id, {
              title: newConcept.title.trim(),
              subtopic: newConcept.subtopic.trim(),
              description: newConcept.description.trim(),
              textbook_page: newConcept.textbook_page ? Number(newConcept.textbook_page) : null,
            });
            setConceptGraph(updated);
            setNewConcept({ title: '', subtopic: '', description: '', textbook_page: '' });
            setConceptModalOpen(false);
            notify('success', 'Concept Added', 'SA-PCG updated.');
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs font-medium text-ink-secondary">Concept Title *</label>
            <input
              required
              value={newConcept.title}
              onChange={(e) => setNewConcept({ ...newConcept, title: e.target.value })}
              placeholder="e.g. Lemmatization vs Stemming"
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-ink-secondary">Subtopic / Unit</label>
              <input
                value={newConcept.subtopic}
                onChange={(e) => setNewConcept({ ...newConcept, subtopic: e.target.value })}
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-ink-secondary">Textbook Page #</label>
              <input
                type="number"
                min={1}
                value={newConcept.textbook_page}
                onChange={(e) => setNewConcept({ ...newConcept, textbook_page: e.target.value })}
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Description</label>
            <textarea
              rows={2}
              value={newConcept.description}
              onChange={(e) => setNewConcept({ ...newConcept, description: e.target.value })}
              className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton type="button" onClick={() => setConceptModalOpen(false)}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit">Add Concept</PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        title="Delete Subject"
        message={`Delete "${deleteTarget?.name}" and all its uploaded textbooks and vector chunks?`}
        confirmLabel="Delete Subject"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deleteSubject(deleteTarget.id);
          notify('info', 'Subject Deleted', deleteTarget.name);
          setDeleteTarget(null);
          setSelectedId(null);
          await loadSubjects();
        }}
      />
    </div>
  );
};
