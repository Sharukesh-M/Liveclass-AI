import React, { useEffect, useState } from 'react';
import { Download, Eye, FileText, Trash2 } from 'lucide-react';
import {
  ConfirmationDialog,
  DocumentCard,
  EmptyState,
  LoadingState,
  SearchBar,
  SecondaryButton,
} from '@/components/ui/DesignSystem';
import { useToast } from '@/components/ui/ToastContext';
import { api, getApiBaseUrl } from '@/services/api';
import { downloadUrlFile } from '@/utils/visualizationExport';

interface PdfDocItem {
  id: string;
  session_id: string;
  lecture_title: string;
  teacher_name: string;
  doc_kind: string;
  title: string;
  page_count: number;
  file_size_bytes: number;
  created_at: string;
}

export const GeneratedDocumentsPage: React.FC = () => {
  const { notify } = useToast();
  const [pdfs, setPdfs] = useState<PdfDocItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [previewDoc, setPreviewDoc] = useState<PdfDocItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PdfDocItem | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.listGeneratedPdfs();
      setPdfs(list);
      if (list.length > 0 && !previewDoc) {
        setPreviewDoc(list[0]);
      }
    } catch (err) {
      notify('error', 'Failed to load generated documents', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = pdfs.filter(
    (p) =>
      p.title.toLowerCase().includes(search.toLowerCase()) ||
      p.lecture_title.toLowerCase().includes(search.toLowerCase()),
  );

  if (loading) return <LoadingState label="Loading generated PDFs..." />;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <SearchBar value={search} onChange={setSearch} placeholder="Search generated academic PDFs..." />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No Generated PDFs Yet"
          description="Academic lecture notes PDFs generated from Live Classroom or Lecture History will appear here for preview and export."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-5">
            {filtered.map((doc) => (
              <DocumentCard
                key={doc.id}
                title={doc.title}
                subtitle={`${doc.doc_kind === 'visualizations' ? 'Visualizations PDF' : 'Lecture Review PDF'} · ${doc.lecture_title} · ${doc.teacher_name}`}
                pageCount={doc.page_count}
                date={doc.created_at}
                onPreview={() => setPreviewDoc(doc)}
                onDownload={() =>
                  void downloadUrlFile(
                    `${getApiBaseUrl()}/api/documents/pdfs/${doc.id}/file`,
                    `${doc.title || 'document'}.pdf`,
                  )
                }
                onDelete={() => setDeleteTarget(doc)}
              />
            ))}
          </div>

          <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card lg:col-span-7 flex flex-col min-h-[540px]">
            {previewDoc ? (
              <>
                <div className="flex items-center justify-between border-b border-brand-teaRose/50 pb-3 mb-3">
                  <div>
                    <div className="font-display text-sm font-bold text-ink-primary">
                      {previewDoc.title}
                    </div>
                    <div className="text-xs text-ink-muted">
                      {previewDoc.page_count} pages · {(previewDoc.file_size_bytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <SecondaryButton
                      onClick={() =>
                        void downloadUrlFile(
                          `${getApiBaseUrl()}/api/documents/pdfs/${previewDoc.id}/file`,
                          `${previewDoc.title || 'document'}.pdf`,
                        )
                      }
                      className="text-xs py-1.5"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {previewDoc.doc_kind === 'visualizations'
                        ? 'Download Visualizations'
                        : 'Download Lecture Review'}
                    </SecondaryButton>
                  </div>
                </div>
                <iframe
                  title={previewDoc.title}
                  src={`${getApiBaseUrl()}/api/documents/pdfs/${previewDoc.id}/file`}
                  className="w-full flex-1 rounded-xl border border-brand-teaRose/50 bg-brand-blush/20"
                />
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-sm text-ink-muted">
                <Eye className="h-8 w-8 text-brand-teaRose mb-2" />
                Select a document to preview
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        title="Delete Generated PDF"
        message={`Delete "${deleteTarget?.title}" from local storage?`}
        confirmLabel="Delete PDF"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deleteGeneratedPdf(deleteTarget.id);
          if (previewDoc?.id === deleteTarget.id) setPreviewDoc(null);
          notify('info', 'PDF Deleted', deleteTarget.title);
          setDeleteTarget(null);
          await load();
        }}
      />
    </div>
  );
};
