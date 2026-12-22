import React, { useEffect, useState } from 'react';
import { BookMarked, Download, FileText, Search, Trash2 } from 'lucide-react';
import {
  ConfirmationDialog,
  EmptyState,
  FilterDropdown,
  LoadingState,
  PrimaryButton,
  SearchBar,
  StatusBadge,
  UploadZone,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { api, getApiBaseUrl } from '@/services/api';
import type { SubjectItem, UploadedDocumentItem } from '@/types/liveclass';
import { downloadUrlFile } from '@/utils/visualizationExport';

export const DocumentsLibraryPage: React.FC = () => {
  const { notify } = useToast();
  const [docs, setDocs] = useState<UploadedDocumentItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterType, setFilterType] = useState('');
  const [uploadSubjectId, setUploadSubjectId] = useState('');
  const [uploadType, setUploadType] = useState<'textbook' | 'syllabus' | 'notes' | 'reference' | 'question_paper'>('textbook');
  const [chapter, setChapter] = useState('');
  const [examYear, setExamYear] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [uploadFileMeta, setUploadFileMeta] = useState<{ name: string; sizeKb: number } | null>(null);
  const [uploadError, setUploadError] = useState<string>('');
  const [lastFailedFile, setLastFailedFile] = useState<File | null>(null);
  const [deleteDoc, setDeleteDoc] = useState<UploadedDocumentItem | null>(null);
  const [syllabusDrafts, setSyllabusDrafts] = useState<Array<Record<string, unknown>>>([]);
  const [approvingDraftId, setApprovingDraftId] = useState<string | null>(null);

  // RAG Test Search
  const [ragQuery, setRagQuery] = useState('');
  const [ragResults, setRagResults] = useState<Array<Record<string, unknown>> | null>(null);

  const loadDrafts = async (subjId: string) => {
    if (!subjId) return;
    try {
      const drafts = await api.listSyllabusDrafts(subjId);
      setSyllabusDrafts(drafts);
    } catch {
      setSyllabusDrafts([]);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [dList, sList] = await Promise.all([api.listAllDocuments(), api.listSubjects()]);
      setDocs(dList);
      setSubjects(sList);
      const targetSubj = uploadSubjectId || (sList[0]?.id ?? '');
      if (sList.length > 0 && !uploadSubjectId) {
        setUploadSubjectId(sList[0].id);
      }
      if (targetSubj) await loadDrafts(targetSubj);
    } catch (err) {
      notify('error', 'Failed to load document library', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (uploadSubjectId) loadDrafts(uploadSubjectId);
  }, [uploadSubjectId]);

  const handleUpload = async (file: File) => {
    if (uploading) return;
    if (!uploadSubjectId) {
      notify('error', 'Select a Subject', 'Create or select a subject before uploading PDFs.');
      return;
    }
    setUploading(true);
    setUploadError('');
    setLastFailedFile(null);
    setUploadFileMeta({ name: file.name, sizeKb: Math.max(1, Math.round(file.size / 1024)) });
    setUploadStage('File selected · Uploading...');
    setUploadPct(0);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('doc_type', uploadType);
      fd.append('chapter', chapter);
      fd.append('exam_year', examYear);
      fd.append('title', file.name.replace(/\.pdf$/i, ''));
      const res = await api.uploadSubjectDocumentWithProgress(uploadSubjectId, fd, (pct) => {
        setUploadPct(pct);
        if (pct < 95) {
          setUploadStage(`Uploading PDF (${pct}%)`);
        } else if (pct < 100) {
          setUploadStage('File uploaded · Extracting PDF content & identifying units...');
        }
      });
      if (res.duplicate_detected) {
        setUploadStage('Already indexed (duplicate skipped)');
        notify('info', 'Duplicate Document Detected', `${res.title} is already indexed for this subject.`);
      } else {
        setUploadStage(
          res.syllabus_draft_id
            ? 'Awaiting teacher review · Confirm extracted unit & topics below'
            : 'Indexed and ready',
        );
        notify('success', 'Indexed PDF', `${res.title} (${res.page_count} pages, ${res.chunk_count} chunks)`);
      }
      setChapter('');
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadError(msg);
      setLastFailedFile(file);
      setUploadStage('Upload / extraction failed');
      notify('error', 'Upload Failed', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleRagSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSubject = filterSubject || uploadSubjectId;
    if (!targetSubject || !ragQuery.trim()) return;
    try {
      const res = await api.searchSubjectRag(targetSubject, ragQuery.trim());
      setRagResults(res.hits);
    } catch (err) {
      notify('error', 'Search failed', err instanceof Error ? err.message : '');
    }
  };

  const filtered = docs.filter((d) => {
    if (filterSubject && d.subject_id !== filterSubject) return false;
    if (filterType && d.doc_type !== filterType) return false;
    if (
      search &&
      !d.title.toLowerCase().includes(search.toLowerCase()) &&
      !(d.subject_name || '').toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  if (loading) return <LoadingState label="Loading syllabus and textbook library..." />;

  return (
    <div className="space-y-6">
      {/* Upload Card */}
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-ink-primary">
              Upload Syllabus, Textbooks &amp; Reference PDFs
            </h2>
            <p className="text-xs text-ink-secondary">
              Documents are parsed with PyMuPDF, chunked with exact page numbers, and indexed into BM25 + Vector storage.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="text-xs font-medium text-ink-secondary">Subject</label>
            <select
              value={uploadSubjectId}
              onChange={(e) => setUploadSubjectId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
            >
              {subjects.length === 0 && <option value="">No subjects available</option>}
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">Document Type</label>
            <select
              value={uploadType}
              onChange={(e) => setUploadType(e.target.value as typeof uploadType)}
              className="mt-1 w-full rounded-xl border border-brand-teaRose bg-white px-3 py-2 text-sm"
            >
              <option value="textbook">Prescribed Textbook PDF</option>
              <option value="syllabus">Syllabus PDF</option>
              <option value="question_paper">Previous-Year Question Paper</option>
              <option value="notes">Lecture Notes</option>
              <option value="reference">Reference Document</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-ink-secondary">
              {uploadType === 'question_paper' ? 'Examination Year' : 'Chapter / Unit Label'}
            </label>
            {uploadType === 'question_paper' ? (
              <input
                value={examYear}
                onChange={(e) => setExamYear(e.target.value)}
                placeholder="e.g. 2024"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            ) : (
              <input
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
                placeholder="e.g. Chapter 3: Deadlocks"
                className="mt-1 w-full rounded-xl border border-brand-teaRose px-3 py-2 text-sm"
              />
            )}
          </div>
        </div>

        <UploadZone
          label={uploading ? uploadStage || 'Processing & indexing PDF...' : 'Drag and drop a PDF file here, or click to select'}
          hint="Supported: PDF (up to 100 MB) · Preserves exact page numbers & unit structure"
          disabled={uploading || subjects.length === 0}
          onFileSelected={handleUpload}
        />
        {(uploadFileMeta || uploadError) && (
          <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 p-3 space-y-2 text-xs">
            {uploadFileMeta && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink-primary">
                  {uploadFileMeta.name} ({uploadFileMeta.sizeKb} KB)
                </span>
                <span className="text-brand-roseGold font-medium">{uploadStage}</span>
              </div>
            )}
            {uploading && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-brand-teaRose/40">
                <div
                  className="h-full bg-brand-roseGold transition-all duration-200"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            )}
            {uploadError && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-red-700">
                <span>{uploadError}</span>
                {lastFailedFile && (
                  <button
                    type="button"
                    onClick={() => handleUpload(lastFailedFile)}
                    className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    Retry Upload
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Extracted Syllabus & Textbook Hierarchy Review */}
      {syllabusDrafts.filter((d) => d.status === 'pending_review').length > 0 && (
        <section className="rounded-2xl border border-brand-roseGold/60 bg-white p-5 shadow-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-ink-primary">
                Extracted Syllabus Structure (Review &amp; Approve)
              </h3>
              <p className="text-xs text-ink-muted">
                Verify extracted units, topics, subtopics, and textbook page references before activating the concept graph.
              </p>
            </div>
          </div>
          {syllabusDrafts
            .filter((d) => d.status === 'pending_review')
            .map((draft) => {
              const draftId = String(draft.id);
              const units = (draft.hierarchy as Array<Record<string, unknown>>) || [];
              const diff = (draft.diff_summary as Record<string, unknown>) || {};
              const addedTopics = (diff.added_topics as string[]) || [];
              return (
                <div key={draftId} className="rounded-xl border border-brand-teaRose/70 bg-brand-blush/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        variant={draft.source_scope === 'official_syllabus' ? 'success' : 'warning'}
                        status={
                          draft.source_scope === 'official_syllabus'
                            ? 'Official Syllabus'
                            : 'Textbook-Derived (Needs Review)'
                        }
                      />
                      <span className="text-xs text-ink-secondary">{units.length} units extracted</span>
                      {addedTopics.length > 0 && (
                        <span className="text-xs text-brand-roseGold">+{addedTopics.length} new topics vs approved</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.reprocessDocument(String(draft.document_id));
                          await loadDrafts(uploadSubjectId);
                          notify('info', 'Reprocessed Document', 'Extracted structure refreshed.');
                        }}
                        className="rounded-lg border border-brand-teaRose bg-white px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-brand-blush"
                      >
                        Reprocess Document
                      </button>
                      <PrimaryButton
                        accent="red"
                        disabled={approvingDraftId === draftId}
                        onClick={async () => {
                          setApprovingDraftId(draftId);
                          try {
                            await api.approveSyllabusDraft(draftId, { hierarchy: units });
                            notify('success', 'Syllabus Approved', 'Units, topics, subtopics, and concept graph created.');
                            await load();
                          } finally {
                            setApprovingDraftId(null);
                          }
                        }}
                      >
                        {approvingDraftId === draftId ? 'Approving...' : 'Approve Syllabus'}
                      </PrimaryButton>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {units.map((u, uIdx) => {
                      const topics = (u.topics as Array<Record<string, unknown>>) || [];
                      return (
                        <div key={uIdx} className="rounded-lg bg-white border border-brand-teaRose/50 p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink-primary">
                              Unit {String(u.unit_number || uIdx + 1)}: {String(u.title || '')}
                              {u.page_start ? ` (p.${String(u.page_start)})` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                const title = window.prompt('Add topic title:');
                                if (!title?.trim()) return;
                                const next = units.map((item, idx) =>
                                  idx === uIdx
                                    ? {
                                        ...item,
                                        topics: [...topics, { title: title.trim(), page_number: null, subtopics: [], concepts: [title.trim()] }],
                                      }
                                    : item,
                                );
                                await api.updateSyllabusDraft(draftId, { hierarchy: next });
                                await loadDrafts(uploadSubjectId);
                              }}
                              className="text-[11px] font-semibold text-brand-roseGold hover:underline"
                            >
                              + Add Topic
                            </button>
                          </div>
                          <ul className="space-y-1 pl-2">
                            {topics.map((t, tIdx) => {
                              const subs = (t.subtopics as Array<Record<string, unknown>>) || [];
                              return (
                                <li key={tIdx} className="text-xs text-ink-secondary">
                                  <div className="flex items-center justify-between gap-2">
                                    <span>
                                      • <strong className="text-ink-primary">{String(t.title)}</strong>
                                      {t.page_number ? ` (p.${String(t.page_number)})` : ''}
                                      {subs.length > 0 ? ` — ${subs.map((s) => String(s.title)).join(', ')}` : ''}
                                    </span>
                                    <span className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const renamed = window.prompt('Rename topic:', String(t.title || ''));
                                          if (!renamed?.trim()) return;
                                          const next = units.map((item, idx) =>
                                            idx === uIdx
                                              ? {
                                                  ...item,
                                                  topics: topics.map((tp, j) => (j === tIdx ? { ...tp, title: renamed.trim() } : tp)),
                                                }
                                              : item,
                                          );
                                          await api.updateSyllabusDraft(draftId, { hierarchy: next });
                                          await loadDrafts(uploadSubjectId);
                                        }}
                                        className="text-[11px] text-ink-muted hover:text-brand-roseGold"
                                      >
                                        Rename
                                      </button>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const next = units.map((item, idx) =>
                                            idx === uIdx
                                              ? { ...item, topics: topics.filter((_, j) => j !== tIdx) }
                                              : item,
                                          );
                                          await api.updateSyllabusDraft(draftId, { hierarchy: next });
                                          await loadDrafts(uploadSubjectId);
                                        }}
                                        className="text-[11px] text-red-600 hover:underline"
                                      >
                                        Delete
                                      </button>
                                    </span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </section>
      )}

      {/* Hybrid RAG Retrieval Test Bar */}
      {subjects.length > 0 && (
        <form
          onSubmit={handleRagSearch}
          className="rounded-2xl border border-brand-teaRose/70 bg-brand-blush/35 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[220px] relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                value={ragQuery}
                onChange={(e) => setRagQuery(e.target.value)}
                placeholder="Test Hybrid RAG retrieval (e.g. 'Banker algorithm deadlock')..."
                className="w-full rounded-xl border border-brand-teaRose bg-white py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <PrimaryButton type="submit" className="text-xs py-2">
              Verify Knowledge Retrieval
            </PrimaryButton>
          </div>
          {ragResults !== null && (
            <div className="space-y-2">
              {ragResults.length === 0 ? (
                <p className="text-xs text-ink-secondary">
                  No verified textbook passage matched that query in the selected subject.
                </p>
              ) : (
                ragResults.map((hit, i) => (
                  <div key={i} className="rounded-xl bg-white p-3 border border-brand-teaRose/60 text-xs">
                    <div className="flex items-center justify-between font-semibold text-brand-roseGold">
                      <span>
                        {String(hit.document_title)} · Page {String(hit.page_number)}
                      </span>
                      <span>Score: {String(hit.final_score)}</span>
                    </div>
                    <p className="mt-1 text-ink-secondary line-clamp-2">{String(hit.excerpt)}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </form>
      )}

      {/* Filter & Library Table */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchBar value={search} onChange={setSearch} placeholder="Filter uploaded PDFs..." />
        <FilterDropdown
          label="Subject"
          value={filterSubject}
          onChange={setFilterSubject}
          options={[
            { value: '', label: 'All Subjects' },
            ...subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
          ]}
        />
        <FilterDropdown
          label="Type"
          value={filterType}
          onChange={setFilterType}
          options={[
            { value: '', label: 'All Types' },
            { value: 'textbook', label: 'Textbook' },
            { value: 'syllabus', label: 'Syllabus' },
            { value: 'question_paper', label: 'Question Paper' },
            { value: 'notes', label: 'Notes' },
            { value: 'reference', label: 'Reference' },
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<BookMarked className="h-6 w-6" />}
          title="No PDFs Found"
          description="Upload a syllabus or textbook PDF above to make its verified pages available during live lectures."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((doc) => (
            <div
              key={doc.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-blush text-brand-roseGold border border-brand-teaRose/60">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="truncate font-display text-sm font-bold text-ink-primary">
                      {doc.title}
                    </h4>
                    <StatusBadge status={doc.indexing_status} />
                  </div>
                  <div className="mt-0.5 text-xs text-ink-secondary">
                    {doc.subject_code} · {doc.doc_type.toUpperCase()} {doc.chapter ? `· ${doc.chapter}` : ''}
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-muted">
                    {doc.page_count} pages · {doc.chunk_count} chunks · {(doc.file_size_bytes / (1024 * 1024)).toFixed(2)} MB
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void downloadUrlFile(
                      `${getApiBaseUrl()}/api/subjects/documents/${doc.id}/file`,
                      doc.original_filename || `${doc.title || 'document'}.pdf`,
                    )
                  }
                  className="rounded-xl border border-brand-teaRose p-2 text-ink-secondary hover:bg-brand-blush"
                  title="Download PDF"
                >
                  <Download className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteDoc(doc)}
                  className="rounded-xl border border-brand-teaRose p-2 text-brand-radicalRed hover:bg-rose-50"
                  title="Delete PDF"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(deleteDoc)}
        title="Delete Uploaded Document"
        message={`Remove "${deleteDoc?.title}" and its indexed RAG chunks?`}
        confirmLabel="Delete PDF"
        onCancel={() => setDeleteDoc(null)}
        onConfirm={async () => {
          if (!deleteDoc) return;
          await api.deleteSubjectDocument(deleteDoc.id);
          notify('info', 'Document Removed', deleteDoc.title);
          setDeleteDoc(null);
          await load();
        }}
      />
    </div>
  );
};
