import Image from 'next/image';
import Link from 'next/link';
import { LATEST_RELEASE } from '@/config/release';

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 md:grid-cols-4">
          <div className="md:col-span-2">
            <div className="flex items-center gap-3">
              <Image src="/icon.png" alt="LIVECLASS AI" width={32} height={32} className="rounded-lg" />
              <span className="text-base font-bold text-slate-900">LIVECLASS AI</span>
            </div>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-600">
              A teacher-controlled, syllabus-aware classroom system for real-time lecture documentation,
              textbook-grounded RAG, and adaptive chalkboard projector visualization.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900">Product</h3>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li><Link href="/#features" className="hover:text-violet-700">Features</Link></li>
              <li><Link href="/#how-it-works" className="hover:text-violet-700">How It Works</Link></li>
              <li><Link href="/#preview" className="hover:text-violet-700">Application Preview</Link></li>
              <li><Link href="/download" className="hover:text-violet-700">Download ({LATEST_RELEASE.version})</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900">Resources</h3>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li><Link href="/#installation" className="hover:text-violet-700">Installation Guide</Link></li>
              <li><Link href="/#requirements" className="hover:text-violet-700">System Requirements</Link></li>
              <li><Link href="/privacy" className="hover:text-violet-700">Privacy &amp; Local Data</Link></li>
              <li>
                <a
                  href={LATEST_RELEASE.releasePageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-violet-700"
                >
                  GitHub Releases
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-slate-200 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} LIVECLASS AI. Built for teachers and academic institutions.</p>
          <p>Latest release config: {LATEST_RELEASE.version} · {LATEST_RELEASE.architecture}</p>
        </div>
      </div>
    </footer>
  );
}
