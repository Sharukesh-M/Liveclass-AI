import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DownloadCard } from '@/components/DownloadCard';
import { Footer } from '@/components/Footer';
import { Navbar } from '@/components/Navbar';

export default function DownloadPage() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Navbar />

      <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-violet-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
          Download LIVECLASS AI for Windows
        </h1>
        <p className="mt-3 text-base text-slate-600">
          Public installer distribution hosted on GitHub Releases. No account or login is required to download.
        </p>

        <div className="mt-8">
          <DownloadCard />
        </div>
      </main>

      <Footer />
    </div>
  );
}
