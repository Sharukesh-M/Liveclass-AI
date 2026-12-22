'use client';

import { motion } from 'framer-motion';
import { BookOpen, CheckCircle2, Mic, MonitorPlay, Sparkles } from 'lucide-react';
import { useState } from 'react';

type PreviewTab = 'classroom' | 'projector' | 'syllabus';

export function AppPreview() {
  const [tab, setTab] = useState<PreviewTab>('classroom');

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-rose-400" />
          <span className="h-3 w-3 rounded-full bg-amber-400" />
          <span className="h-3 w-3 rounded-full bg-emerald-400" />
          <span className="ml-2 text-xs font-semibold text-slate-600">
            LIVECLASS AI — Desktop Workspace
          </span>
        </div>

        <div className="flex gap-1.5 rounded-lg bg-white p-1 ring-1 ring-slate-200">
          {(
            [
              { id: 'classroom', label: 'Teacher Workspace' },
              { id: 'projector', label: 'Projector Blackboard' },
              { id: 'syllabus', label: 'Syllabus & RAG' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                tab === t.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <motion.div
        key={tab}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="p-5 sm:p-8"
      >
        {tab === 'classroom' && (
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <Mic className="h-3.5 w-3.5" />
                    Registered Teacher Verified (96%)
                  </span>
                  <span className="rounded bg-cyan-100 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                    STT 88%
                  </span>
                </div>
                <p className="mt-3 text-sm font-medium text-slate-900">
                  &ldquo;Collaborative agents work alongside humans to accomplish shared goals through coordination.&rdquo;
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Background student voices automatically filtered before transcription.
                </p>
              </div>

              <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-violet-800">
                  <Sparkles className="h-3.5 w-3.5" />
                  Syllabus-Grounded Suggestion
                </div>
                <p className="mt-1.5 text-xs text-slate-700">
                  Recognized: <span className="line-through">Calibrative Agent</span> → Suggested:{' '}
                  <strong>Collaborative Agent</strong> (Unit IV Textbook, p. 18)
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#13201B] p-6 text-slate-100 shadow-inner lg:col-span-7">
              <div className="flex items-center justify-between border-b border-emerald-900/60 pb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-pink-300">
                  Board 3 · Collaborative Agents
                </span>
                <span className="rounded bg-emerald-900/70 px-2 py-0.5 text-[11px] text-emerald-200">
                  Synced to Projector
                </span>
              </div>
              <h4 className="mt-4 text-lg font-bold text-amber-200">Collaborative Agents</h4>
              <p className="mt-2 text-sm leading-relaxed text-slate-200">
                Autonomous agents designed to coordinate with humans and peer agents to complete shared objectives.
              </p>
              <div className="mt-5 grid grid-cols-3 gap-3 text-center text-xs">
                <div className="rounded-lg border border-amber-200/70 bg-white/5 p-2.5 font-semibold text-amber-200">
                  1. Shared Goal
                </div>
                <div className="rounded-lg border border-slate-300/60 bg-white/5 p-2.5 font-semibold">
                  2. Coordination
                </div>
                <div className="rounded-lg border border-pink-300/70 bg-white/5 p-2.5 font-semibold text-pink-200">
                  3. Joint Action
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'projector' && (
          <div className="rounded-xl bg-[#111D18] p-8 text-slate-100">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-300">
                <MonitorPlay className="h-4 w-4" />
                Dedicated External Projector Window (Zero Debug Clutter)
              </span>
              <span className="text-xs text-slate-400">Board 4 of 4</span>
            </div>
            <h4 className="mt-5 text-2xl font-bold text-pink-300 underline decoration-pink-400/60 underline-offset-8">
              How LLM Agents Work
            </h4>
            <div className="mt-7 grid gap-3 sm:grid-cols-5">
              {[
                '1. Prompt Interpretation',
                '2. Task Planning',
                '3. Tool Execution',
                '4. Result Evaluation',
                '5. Response Generation',
              ].map((step, i) => (
                <div
                  key={step}
                  className={`rounded-xl border p-3.5 text-center text-xs font-semibold ${
                    i === 0
                      ? 'border-amber-300 bg-amber-300/10 text-amber-200'
                      : 'border-slate-400/50 bg-white/5 text-slate-100'
                  }`}
                >
                  {step}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'syllabus' && (
          <div className="grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                SA-PCG Syllabus Coverage Tracker
              </div>
              <ul className="mt-3 space-y-2.5 text-xs">
                {[
                  { name: 'Large Language Models (LLMs)', status: 'Covered', cls: 'bg-emerald-100 text-emerald-800' },
                  { name: 'Conversational Agents', status: 'Covered', cls: 'bg-emerald-100 text-emerald-800' },
                  { name: 'Collaborative Agents', status: 'Partial', cls: 'bg-amber-100 text-amber-800' },
                  { name: 'Types of Memory in AI Agents', status: 'Pending', cls: 'bg-slate-100 text-slate-700' },
                ].map((c) => (
                  <li key={c.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                    <span className="font-medium text-slate-800">{c.name}</span>
                    <span className={`rounded-full px-2.5 py-0.5 font-semibold ${c.cls}`}>{c.status}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <BookOpen className="h-4 w-4 text-violet-700" />
                Hybrid RAG Textbook Citations
              </div>
              <div className="mt-3 space-y-2.5 text-xs text-slate-600">
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="font-semibold text-slate-900">Agentic AI Unit IV Textbook · Page 14</p>
                  <p className="mt-1">
                    &ldquo;Conversational agents engage in natural dialogue, answer questions, and assist users with tasks.&rdquo;
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <p className="font-semibold text-slate-900">Agentic AI Unit IV Textbook · Page 18</p>
                  <p className="mt-1">
                    &ldquo;Collaborative agents coordinate with humans and peer systems toward shared objectives.&rdquo;
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
