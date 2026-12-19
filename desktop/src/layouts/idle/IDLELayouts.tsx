import React from 'react';
import { BookOpen, CheckCircle2, HelpCircle, Lightbulb, PenTool, Sparkles } from 'lucide-react';
import type { CanonicalSection } from '@/types/liveclass';
import type { LayoutDecision } from '@/layouts/idle/engine';
import { DiagramRenderer } from '@/components/visuals/DiagramRenderer';
import { DrawingExplanationCanvas } from '@/components/visuals/DrawingExplanationCanvas';
import { FormulaRenderer } from '@/components/visuals/FormulaRenderer';
import { LivePenWriter } from '@/components/visuals/LivePenWriter';

const SectionVisualOrDrawing: React.FC<{
  section: CanonicalSection;
  projectorMode?: boolean;
  isWritingActive?: boolean;
  writingSpeedCps?: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ section, projectorMode, isWritingActive, writingSpeedCps, onSvgRendered }) => {
  if (section.visualization?.code) {
    return (
      <DiagramRenderer
        visualization={section.visualization}
        contentId={section.id}
        onSvgRendered={onSvgRendered}
        animateDrawing={isWritingActive}
        explanationHint={section.explanation}
      />
    );
  }
  return (
    <DrawingExplanationCanvas
      section={section}
      active={isWritingActive}
      speedCps={writingSpeedCps}
      projectorMode={projectorMode}
    />
  );
};

export interface IDLELayoutProps {
  section: CanonicalSection;
  decision: LayoutDecision;
  projectorMode?: boolean;
  isWritingActive?: boolean;
  writingSpeedCps?: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}

const WritingStatusPill: React.FC<{ active?: boolean; speedCps?: number }> = ({
  active,
  speedCps = 16,
}) => {
  if (!active) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-brand-roseGold/50 bg-brand-blush px-2 py-0.5 text-[10px] font-semibold text-brand-roseGold">
      <PenTool className="h-2.5 w-2.5 animate-pen-write" />
      Writing · {Math.round(speedCps)} ch/s
    </span>
  );
};

const SourceFooter: React.FC<{ section: CanonicalSection; projectorMode?: boolean }> = ({
  section,
  projectorMode,
}) => {
  const hasVerified = section.references && section.references.length > 0;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-brand-teaRose/40 pt-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        {hasVerified ? (
          section.references.map((r, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-blush px-2.5 py-0.5 text-brand-roseGold border border-brand-teaRose/70 font-medium"
            >
              <BookOpen className="h-3 w-3" />
              {r.document_title}
              {r.page_number ? ` · p. ${r.page_number}` : ''}
            </span>
          ))
        ) : section.source_type === 'unverified_general' ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-800 border border-amber-200">
            <Sparkles className="h-3 w-3" />
            General Academic Context (No uploaded textbook match)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-blush/70 px-2.5 py-0.5 text-ink-secondary border border-brand-teaRose/50">
            Teacher Lecture Explanation
          </span>
        )}
      </div>
      {!projectorMode && (
        <span className="text-ink-muted">Confidence: {Math.round((section.confidence || 0.85) * 100)}%</span>
      )}
    </div>
  );
};

const BulletList: React.FC<{
  points: string[];
  projectorMode?: boolean;
  isWritingActive?: boolean;
  writingSpeedCps?: number;
}> = ({ points, projectorMode, isWritingActive = false, writingSpeedCps = 16 }) => {
  if (!points || points.length === 0) return null;
  return (
    <ul className={`space-y-1.5 ${projectorMode ? 'text-lg' : 'text-sm'} text-ink-primary`}>
      {points.map((pt, idx) => (
        <li key={idx} className="flex items-start gap-2.5">
          <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-brand-roseGold" />
          <LivePenWriter
            text={pt}
            active={Boolean(isWritingActive && idx === points.length - 1)}
            speedCps={writingSpeedCps}
            handwritten
            className={`leading-relaxed ${projectorMode ? 'text-xl' : 'text-base'} text-ink-primary`}
          />
        </li>
      ))}
    </ul>
  );
};

const ExamplesBlock: React.FC<{ section: CanonicalSection; projectorMode?: boolean }> = ({
  section,
  projectorMode,
}) => {
  if (!section.examples || section.examples.length === 0) return null;
  return (
    <div className="space-y-3">
      {section.examples.map((ex, i) => (
        <div
          key={i}
          className="rounded-xl border border-brand-beige/50 bg-brand-blush/40 p-4"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand-roseGold mb-1.5">
            <Lightbulb className="h-3.5 w-3.5" />
            Worked Example
          </div>
          <p className={`font-medium text-ink-primary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
            {ex.problem}
          </p>
          {ex.steps && ex.steps.length > 0 && (
            <ol
              className={`mt-2 space-y-1 list-decimal list-inside text-ink-secondary ${
                projectorMode ? 'text-base' : 'text-sm'
              }`}
            >
              {ex.steps.map((s, si) => (
                <li key={si}>{s}</li>
              ))}
            </ol>
          )}
          {ex.final_answer && (
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-sm font-semibold text-brand-roseGold border border-brand-teaRose">
              <CheckCircle2 className="h-4 w-4" />
              Answer: {ex.final_answer}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export const DefinitionLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
      <div className="text-center mb-4">
        <div className="flex items-center justify-center gap-2 mb-1.5">
          <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose/60">
            Definition
          </span>
          <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
        </div>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-3xl' : 'text-xl'}`}>
          {section.title}
        </h3>
        {section.subtopic && <p className="text-sm text-ink-muted mt-1">{section.subtopic}</p>}
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
          {section.definitions.map((d, i) => (
            <div key={i} className="rounded-xl border-l-4 border-brand-roseGold bg-brand-blush/50 p-3.5">
              <div className="font-display font-semibold text-brand-roseGold text-base">{d.term}</div>
              <LivePenWriter
                as="p"
                text={d.definition}
                active={Boolean(isWritingActive && i === section.definitions.length - 1)}
                speedCps={writingSpeedCps}
                handwritten
                className={`mt-1 leading-relaxed text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}
              />
            </div>
          ))}
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.definitions.length === 0 && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-ink-secondary ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <BulletList
            points={section.bullet_points}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
          />
        </div>
        <div className={isSide ? 'lg:col-span-5 space-y-4' : 'space-y-4'}>
          <ExamplesBlock section={section} projectorMode={projectorMode} />
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ExplanationLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
          {section.subtopic && <p className="text-xs text-brand-roseGold font-medium mt-0.5">{section.subtopic}</p>}
        </div>
        <div className="flex items-center gap-2">
          <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
          <span className="rounded-full bg-brand-blush px-2.5 py-0.5 text-xs font-medium text-brand-roseGold border border-brand-teaRose/60">
            Concept Note
          </span>
        </div>
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}
            />
          )}
          <BulletList
            points={section.bullet_points}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
          />
          {section.formula?.latex && <FormulaRenderer formula={section.formula} />}
        </div>
        <div className={isSide ? 'lg:col-span-5' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ProcessLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
            Process &amp; Workflow
          </span>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>

      <div className={`grid gap-6 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-5 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <BulletList
            points={section.bullet_points}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
          />
        </div>
        <div className={isSide ? 'lg:col-span-7' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ArchitectureLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-roseGold/40 bg-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-block rounded-full bg-brand-blush px-2.5 py-0.5 text-xs font-semibold text-brand-roseGold border border-brand-teaRose mb-1">
            System Architecture
          </span>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>

      <div className={`grid gap-6 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
        <div className={isSide ? 'lg:col-span-5 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} isWritingActive={isWritingActive} writingSpeedCps={writingSpeedCps} />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const FormulaLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/80 bg-white p-5 shadow-card">
      <div className="text-center mb-3">
        <div className="flex items-center justify-center gap-2 mb-1.5">
          <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose">
            Mathematical Formula
          </span>
          <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
        </div>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
          {section.title}
        </h3>
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
          {section.formula?.latex && <FormulaRenderer formula={section.formula} large={projectorMode} />}
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-ink-secondary ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} isWritingActive={isWritingActive} writingSpeedCps={writingSpeedCps} />
        </div>
        <div className={isSide ? 'lg:col-span-5' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ComparisonLayout: React.FC<IDLELayoutProps> = ({
  section,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
}) => {
  const cols = section.comparison_data?.columns || [];
  const rows = section.comparison_data?.rows || [];
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
            Structured Comparison
          </span>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>

      {section.explanation && (
        <LivePenWriter
          as="p"
          text={section.explanation}
          active={Boolean(isWritingActive)}
          speedCps={writingSpeedCps}
          handwritten
          className={`mb-3 text-ink-secondary ${projectorMode ? 'text-xl' : 'text-base'}`}
        />
      )}

      {cols.length > 0 && rows.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-brand-teaRose/70">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-brand-roseGold text-white">
                {cols.map((col, idx) => (
                  <th key={idx} className={`px-4 py-3 font-semibold ${projectorMode ? 'text-base' : 'text-sm'}`}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-brand-blush/55'}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`border-t border-brand-teaRose/40 px-4 py-3 text-ink-primary ${
                        cIdx === 0 ? 'font-semibold' : ''
                      } ${projectorMode ? 'text-base' : 'text-sm'}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <BulletList points={section.bullet_points} projectorMode={projectorMode} />
      )}
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ClassificationLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
            Classification &amp; Hierarchy
          </span>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-6' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
        <div className={isSide ? 'lg:col-span-6 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`text-ink-primary leading-relaxed ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} isWritingActive={isWritingActive} writingSpeedCps={writingSpeedCps} />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ExampleLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="chalkboard-surface rounded-2xl border border-brand-beige/70 bg-white p-5 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {section.content_type === 'question_answer' ? (
            <HelpCircle className="h-5 w-5 text-brand-roseGold" />
          ) : (
            <Lightbulb className="h-5 w-5 text-brand-beige" />
          )}
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>
      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isWritingActive && section.bullet_points.length === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`text-ink-secondary ${projectorMode ? 'text-xl' : 'text-base'}`}
            />
          )}
          <ExamplesBlock section={section} projectorMode={projectorMode} />
          <BulletList points={section.bullet_points} projectorMode={projectorMode} isWritingActive={isWritingActive} writingSpeedCps={writingSpeedCps} />
        </div>
        <div className={isSide ? 'lg:col-span-5' : ''}>
          <SectionVisualOrDrawing
            section={section}
            projectorMode={projectorMode}
            isWritingActive={isWritingActive}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ConceptMapLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
  onSvgRendered,
}) => (
  <div className="chalkboard-surface rounded-2xl border border-brand-teaRose/70 bg-white p-5 shadow-card">
    <div className="text-center mb-3">
      <div className="flex items-center justify-center gap-2 mb-1">
        <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose">
          Concept Map
        </span>
        <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
      </div>
      <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
        {section.title}
      </h3>
    </div>

    <SectionVisualOrDrawing
      section={section}
      projectorMode={projectorMode}
      isWritingActive={isWritingActive}
      writingSpeedCps={writingSpeedCps}
      onSvgRendered={onSvgRendered}
    />
    {section.explanation && (
      <LivePenWriter
        as="p"
        text={section.explanation}
        active={Boolean(isWritingActive && section.bullet_points.length === 0)}
        speedCps={writingSpeedCps}
        handwritten
        className={`text-ink-primary leading-relaxed mt-3 mb-3 ${projectorMode ? 'text-xl' : 'text-base'}`}
      />
    )}
    <div className={`grid gap-3 ${decision.splitDirection === 'side-by-side' ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {section.bullet_points.map((pt, i) => (
        <div
          key={i}
          className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/40 px-4 py-2 text-sm font-medium text-ink-primary"
        >
          <LivePenWriter
            text={pt}
            active={Boolean(isWritingActive && i === section.bullet_points.length - 1)}
            speedCps={writingSpeedCps}
            handwritten
          />
        </div>
      ))}
    </div>
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);

export const SummaryLayout: React.FC<IDLELayoutProps> = ({
  section,
  projectorMode,
  isWritingActive,
  writingSpeedCps,
}) => (
  <div className="chalkboard-surface rounded-2xl border-2 border-brand-roseGold/50 bg-gradient-to-b from-brand-blush/50 to-white p-5 shadow-card">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          Lecture Summary &amp; Key Takeaways
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
          {section.title}
        </h3>
      </div>
      <WritingStatusPill active={isWritingActive} speedCps={writingSpeedCps} />
    </div>

    {section.explanation && (
      <LivePenWriter
        as="p"
        text={section.explanation}
        active={Boolean(isWritingActive && section.bullet_points.length === 0)}
        speedCps={writingSpeedCps}
        handwritten
        className={`mb-3 leading-relaxed text-ink-primary ${projectorMode ? 'text-xl' : 'text-base'}`}
      />
    )}

    {section.definitions.length > 0 && (
      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        {section.definitions.map((d, i) => (
          <div key={i} className="rounded-xl bg-white p-3.5 border border-brand-teaRose/60">
            <div className="font-semibold text-brand-roseGold text-sm">{d.term}</div>
            <div className="text-sm text-ink-secondary mt-1">{d.definition}</div>
          </div>
        ))}
      </div>
    )}

    <BulletList points={section.bullet_points} projectorMode={projectorMode} isWritingActive={isWritingActive} writingSpeedCps={writingSpeedCps} />
    {section.formula?.latex && (
      <div className="mt-4">
        <FormulaRenderer formula={section.formula} />
      </div>
    )}
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);
