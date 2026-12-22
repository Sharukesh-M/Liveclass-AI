'use client';

import { motion } from 'framer-motion';
import {
  ArrowRight,
  BookCheck,
  Cpu,
  Download,
  FileText,
  GraduationCap,
  Layers,
  Mic,
  Monitor,
  Shield,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { AppPreview } from '@/components/AppPreview';
import { DownloadCard } from '@/components/DownloadCard';
import { Footer } from '@/components/Footer';
import { Navbar } from '@/components/Navbar';
import { LATEST_RELEASE } from '@/config/release';

const FEATURES = [
  {
    icon: Mic,
    title: 'Registered Teacher Voice Verification',
    desc: 'Filters out student chatter and background classroom noise using speaker embeddings + VAD so only verified teacher speech enters lecture notes.',
  },
  {
    icon: Sparkles,
    title: 'Confidence-Aware Transcription',
    desc: 'Separates speaker confidence from Faster-Whisper STT confidence and suggests syllabus-grounded technical corrections without silently rewriting uncertain terms.',
  },
  {
    icon: BookCheck,
    title: 'Textbook-Grounded Hybrid RAG',
    desc: 'Combines BM25 keyword search, vector embeddings, and reranking across uploaded syllabus and textbook PDFs with verified page citations.',
  },
  {
    icon: Layers,
    title: 'Syllabus-Anchored Concept Graph',
    desc: 'Tracks Unit → Topic → Concept progression in real time (Pending, Partial, Covered) without falsely marking concepts covered from a brief mention.',
  },
  {
    icon: Monitor,
    title: 'Adaptive Projector Blackboard',
    desc: 'Projects clean, distraction-free chalkboard explanations, flowcharts, comparisons, and KaTeX formulas onto the classroom projector.',
  },
  {
    icon: FileText,
    title: 'Automated Academic PDFs & Reports',
    desc: 'Exports structured lecture notes, rendered chalkboard visualizations, and institutional syllabus coverage reports immediately after class.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Upload Syllabus & Textbooks',
    desc: 'Index your subject syllabus and reference PDFs locally into Hybrid RAG and review the extracted unit concept hierarchy.',
  },
  {
    step: '02',
    title: 'Enroll Teacher Voice',
    desc: 'Record a short voice sample once so LIVECLASS AI locks onto the teacher and ignores surrounding student conversations.',
  },
  {
    step: '03',
    title: 'Teach Naturally with Projector Sync',
    desc: 'Speak as you normally do—via laptop mic, external mic, or wireless Android phone mic—while boards update progressively.',
  },
  {
    step: '04',
    title: 'Review & Export Academic PDF',
    desc: 'Confirm any flagged terms or boards, then download classroom-ready lecture notes and syllabus tracking reports.',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <Navbar />

      {/* HERO */}
      <section className="relative overflow-hidden border-b border-slate-100 bg-gradient-to-b from-slate-50 via-white to-white">
        <div className="pointer-events-none absolute -top-24 left-1/2 h-72 w-[44rem] -translate-x-1/2 rounded-full bg-gradient-to-r from-violet-200/40 via-cyan-200/35 to-indigo-200/40 blur-3xl" />

        <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="mx-auto max-w-3xl text-center"
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-violet-200 bg-violet-50/80 px-3.5 py-1 text-xs font-semibold text-violet-700">
              <GraduationCap className="h-3.5 w-3.5" />
              Teacher-Controlled · Textbook-Grounded · Local-First
            </div>

            <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-slate-950 sm:text-5xl lg:text-6xl">
              Turn Live Lectures into Structured Knowledge.
            </h1>

            <p className="mt-6 text-lg leading-relaxed text-slate-600">
              LIVECLASS AI listens exclusively to the registered teacher, verifies technical terminology
              against your syllabus and textbooks, syncs adaptive chalkboard visuals to the classroom
              projector, and exports structured academic PDFs automatically.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/download"
                className="inline-flex items-center gap-2.5 rounded-xl bg-slate-900 px-6 py-3.5 text-sm font-semibold text-white shadow-md transition hover:bg-violet-700"
              >
                <Download className="h-4 w-4" />
                Download for Windows
              </Link>
              <Link
                href="/#preview"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3.5 text-sm font-semibold text-slate-800 transition hover:border-cyan-500 hover:text-cyan-700"
              >
                Explore Live Preview
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <p className="mt-4 text-xs text-slate-500">
              {LATEST_RELEASE.isPublished
                ? `Latest stable: ${LATEST_RELEASE.version} · ${LATEST_RELEASE.architecture}`
                : `${LATEST_RELEASE.comingSoonMessage} (${LATEST_RELEASE.version} · ${LATEST_RELEASE.architecture})`}
            </p>
          </motion.div>
        </div>
      </section>

      {/* FEATURES */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-bold uppercase tracking-wider text-violet-700">Core Capabilities</span>
          <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Built for Real Classrooms, Not Generic Meeting Transcripts
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Every component is engineered to keep the teacher in control of accuracy, syllabus pacing, and projector output.
          </p>
        </div>

        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, idx) => {
            const Icon = f.icon;
            return (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.3, delay: idx * 0.04 }}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-violet-300 hover:shadow-md"
              >
                <div className="inline-flex rounded-xl bg-gradient-to-br from-violet-50 to-cyan-50 p-3 text-violet-700">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-slate-900">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.desc}</p>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how-it-works" className="border-y border-slate-100 bg-slate-50/70 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-cyan-700">Workflow</span>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              From Spoken Explanation to Classroom Documentation
            </h2>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <div key={s.step} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <span className="text-xs font-extrabold tracking-widest text-violet-700">STEP {s.step}</span>
                <h3 className="mt-3 text-base font-bold text-slate-900">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* APPLICATION PREVIEW */}
      <section id="preview" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="mb-10 max-w-2xl">
          <span className="text-xs font-bold uppercase tracking-wider text-violet-700">Application Preview</span>
          <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Separate Teacher Control &amp; Clean Projector View
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Switch between the teacher monitoring workspace, the distraction-free projector blackboard, and the syllabus coverage tracker.
          </p>
        </div>

        <AppPreview />
      </section>

      {/* DOWNLOAD SECTION */}
      <section id="download" className="border-y border-slate-100 bg-slate-50 py-20">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8 text-center">
            <span className="text-xs font-bold uppercase tracking-wider text-cyan-700">Public Release</span>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Download LIVECLASS AI for Windows
            </h2>
            <p className="mt-3 text-sm text-slate-600">
              Distributed publicly via GitHub Releases with SHA-256 verification.
            </p>
          </div>
          <DownloadCard />
        </div>
      </section>

      {/* INSTALLATION GUIDE & SYSTEM REQUIREMENTS */}
      <section id="installation" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-2">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-violet-700">Installation Guide</span>
            <h2 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
              How to Install on Windows 10 / 11
            </h2>
            <ol className="mt-6 space-y-4 text-sm text-slate-700">
              <li className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <strong className="text-slate-900">1. Download the Installer:</strong> Click{' '}
                <em>Download for Windows</em> on the Download page to get{' '}
                <code className="rounded bg-white px-1.5 py-0.5 text-xs">{LATEST_RELEASE.installerFilename}</code>.
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <strong className="text-slate-900">2. Verify Checksum (Optional):</strong> In PowerShell, run{' '}
                <code className="rounded bg-white px-1.5 py-0.5 text-xs">
                  Get-FileHash {LATEST_RELEASE.installerFilename} -Algorithm SHA256
                </code>{' '}
                and compare with the published SHA-256 hash.
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <strong className="text-slate-900">3. Run Setup Wizard:</strong> Double-click the installer, choose your install folder, and launch LIVECLASS AI from the Desktop or Start Menu shortcut.
              </li>
              <li className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <strong className="text-slate-900">4. Grant Mic Access &amp; Select AI Provider:</strong> Allow microphone permission when prompted and configure local Ollama or a Gemini/Groq API key in Settings.
              </li>
            </ol>
          </div>

          <div id="requirements">
            <span className="text-xs font-bold uppercase tracking-wider text-cyan-700">System Requirements</span>
            <h2 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
              Classroom Hardware &amp; Runtime Specs
            </h2>
            <div className="mt-6 space-y-4">
              <div className="rounded-xl border border-slate-200 p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cpu className="h-4 w-4 text-violet-700" />
                  Recommended Classroom Laptop
                </div>
                <ul className="mt-3 space-y-1.5 text-sm text-slate-600">
                  <li>• OS: Windows 10 or Windows 11 (64-bit x64)</li>
                  <li>• CPU: Intel Core i5 / AMD Ryzen 5 (8th gen or newer)</li>
                  <li>• RAM: 16 GB (8 GB minimum without local Ollama)</li>
                  <li>• Storage: 4 GB free disk space (plus local LLM models if used)</li>
                  <li>• Audio &amp; Display: Built-in/external mic + HDMI/USB-C projector</li>
                </ul>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Shield className="h-4 w-4 text-cyan-700" />
                  Privacy-First Architecture
                </div>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Lecture databases, voice embeddings, textbooks, and generated PDFs are stored locally on your machine. Cloud LLM calls are optional and only used when you choose Gemini or Groq in Settings.{' '}
                  <Link href="/privacy" className="font-semibold text-violet-700 hover:underline">
                    Read our Privacy Policy
                  </Link>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ABOUT */}
      <section id="about" className="border-t border-slate-100 bg-slate-50/70 py-16">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <span className="text-xs font-bold uppercase tracking-wider text-violet-700">About LIVECLASS AI</span>
          <h2 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Designed to Reduce Academic Documentation Workload
          </h2>
          <p className="mt-4 text-base leading-relaxed text-slate-600">
            LIVECLASS AI helps faculty members focus on teaching while automatically tracking syllabus coverage,
            retrieving verified textbook passages, projecting structured chalkboard visuals, and producing
            examination-ready lecture notes for students.
          </p>
        </div>
      </section>

      <Footer />
    </div>
  );
}
