import React from 'react';
import { BookOpen, Cpu, HelpCircle, Mic, Monitor, ShieldCheck } from 'lucide-react';

export const HelpPage: React.FC = () => {
  const cards = [
    {
      icon: BookOpen,
      title: '1. Syllabus & Textbook Grounding',
      body: 'Create a Subject, then upload Syllabus and Textbook PDFs. PyMuPDF extracts page numbers and headings so every classroom board citation matches a real page.',
    },
    {
      icon: Mic,
      title: '2. Teacher Voice & Audio Pipeline',
      body: 'Enroll a 3–4 second teacher voice sample with consent in Settings or New Lecture. Live lectures process ~10s overlapping audio chunks with noise suppression, VAD, and Faster-Whisper STT.',
    },
    {
      icon: Cpu,
      title: '3. Local & Cloud AI Providers',
      body: 'Run completely offline with local Ollama models, or configure encrypted Gemini / Groq API keys in Settings → AI Providers. Fallback switches are always announced clearly.',
    },
    {
      icon: Monitor,
      title: '4. External Classroom Projector',
      body: 'Connect your classroom projector via HDMI/USB-C in Extended Display mode. LIVECLASS AI detects external monitors and opens a distraction-free digital board via IDLE.',
    },
    {
      icon: ShieldCheck,
      title: '5. Privacy & Institutional Compliance',
      body: 'API keys are Fernet-encrypted locally. Raw audio blobs are never stored in SQL columns. Institutional ERP submissions require explicit teacher approval.',
    },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
        <div className="flex items-center gap-2.5">
          <HelpCircle className="h-5 w-5 text-brand-roseGold" />
          <h2 className="font-display text-lg font-bold text-ink-primary">
            LIVECLASS AI Setup &amp; Classroom Guide
          </h2>
        </div>
        <p className="mt-1 text-sm text-ink-secondary">
          Quick reference for setting up local models, classroom audio, external projectors, and academic PDF exports.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.title}
              className="rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card space-y-2"
            >
              <div className="flex items-center gap-2 text-brand-roseGold font-display font-bold text-sm">
                <Icon className="h-4 w-4" />
                {c.title}
              </div>
              <p className="text-xs leading-relaxed text-ink-secondary">{c.body}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
