import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Footer } from '@/components/Footer';
import { Navbar } from '@/components/Navbar';

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Navbar />

      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-violet-700"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Home
        </Link>

        <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-800">
          <ShieldCheck className="h-3.5 w-3.5" />
          Local-First Classroom Privacy
        </div>

        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
          Privacy &amp; Data Handling
        </h1>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-700">
          <section className="rounded-xl border border-slate-200 p-5">
            <h2 className="text-base font-bold text-slate-900">1. Local Storage by Default</h2>
            <p className="mt-2">
              LIVECLASS AI stores your subjects, uploaded syllabus/textbook PDFs, lecture transcripts,
              generated chalkboard notes, and exported reports locally on your Windows machine in SQLite
              and local app storage.
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 p-5">
            <h2 className="text-base font-bold text-slate-900">2. Teacher Voice Verification</h2>
            <p className="mt-2">
              Teacher voice enrollment creates a mathematical speaker embedding used solely to distinguish
              the registered teacher from background classroom noise and student voices. Unregistered
              speakers are excluded from lecture note generation.
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 p-5">
            <h2 className="text-base font-bold text-slate-900">3. AI Provider Choice</h2>
            <p className="mt-2">
              You can run LIVECLASS AI completely offline using local Ollama models and Faster-Whisper,
              or optionally configure your own Gemini or Groq API keys in desktop Settings. Your API
              keys remain on your local machine.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
