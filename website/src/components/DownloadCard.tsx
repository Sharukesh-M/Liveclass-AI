'use client';

import { Check, Clock, Copy, Download, ExternalLink, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { LATEST_RELEASE } from '@/config/release';

export function DownloadCard({ compact = false }: { compact?: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopyChecksum = async () => {
    if (!LATEST_RELEASE.sha256) return;
    await navigator.clipboard.writeText(LATEST_RELEASE.sha256).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700">
              {LATEST_RELEASE.version}
            </span>
            <span className="rounded-full bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-700">
              {LATEST_RELEASE.architecture}
            </span>
          </div>
          <h3 className="mt-3 text-xl font-bold text-slate-900">
            {LATEST_RELEASE.installerFilename}
          </h3>
        </div>

        {LATEST_RELEASE.isPublished && LATEST_RELEASE.downloadUrl ? (
          <a
            href={LATEST_RELEASE.downloadUrl}
            className="inline-flex items-center gap-2.5 rounded-xl bg-slate-900 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700"
          >
            <Download className="h-4 w-4" />
            Download for Windows
          </a>
        ) : (
          <div className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm font-semibold text-amber-900">
            <Clock className="h-4 w-4 text-amber-600" />
            {LATEST_RELEASE.comingSoonMessage}
          </div>
        )}
      </div>

      <dl className="mt-5 grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
        <div className="rounded-xl bg-slate-50 p-3.5">
          <dt className="text-xs font-medium text-slate-500">File Size</dt>
          <dd className="mt-1 font-semibold text-slate-900">{LATEST_RELEASE.fileSize}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 p-3.5">
          <dt className="text-xs font-medium text-slate-500">Release Date</dt>
          <dd className="mt-1 font-semibold text-slate-900">{LATEST_RELEASE.releaseDate}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 p-3.5">
          <dt className="text-xs font-medium text-slate-500">Distribution</dt>
          <dd className="mt-1 font-semibold text-slate-900">Public GitHub Release</dd>
        </div>
      </dl>

      <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <ShieldCheck className="h-4 w-4 text-cyan-600" />
            SHA-256 Checksum
          </span>
          {LATEST_RELEASE.sha256 && (
            <button
              type="button"
              onClick={handleCopyChecksum}
              className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>
        <p className="mt-2 break-all font-mono text-xs text-slate-600">
          {LATEST_RELEASE.sha256 || 'Checksum will appear here once the Windows .exe is published to GitHub Releases.'}
        </p>
      </div>

      {!compact && (
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900">Release Notes ({LATEST_RELEASE.version})</h4>
          <ul className="mt-2.5 space-y-2 text-sm text-slate-600">
            {LATEST_RELEASE.releaseNotes.map((note) => (
              <li key={note} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-600" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5">
            <a
              href={LATEST_RELEASE.releasePageUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700 hover:underline"
            >
              View all releases on GitHub
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
