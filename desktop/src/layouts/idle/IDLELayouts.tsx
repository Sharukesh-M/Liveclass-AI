import React from 'react';
import { BookOpen, CheckCircle2, HelpCircle, Lightbulb, Sparkles } from 'lucide-react';
import type { CanonicalSection } from '@/types/liveclass';
import type { LayoutDecision } from '@/layouts/idle/engine';
import { DiagramRenderer } from '@/components/visuals/DiagramRenderer';
import { FormulaRenderer } from '@/components/visuals/FormulaRenderer';

export interface IDLELayoutProps {
  section: CanonicalSection;
  decision: LayoutDecision;
  projectorMode?: boolean;
  onSvgRendered?: (contentId: string, svg: string) => void;
}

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

const BulletList: React.FC<{ points: string[]; projectorMode?: boolean }> = ({
  points,
  projectorMode,
}) => {
  if (!points || points.length === 0) return null;
  return (
    <ul className={`space-y-2 ${projectorMode ? 'text-lg' : 'text-sm'} text-ink-primary`}>
      {points.map((pt, idx) => (
        <li key={idx} className="flex items-start gap-2.5">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-roseGold" />
          <span className="leading-relaxed">{pt}</span>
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
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
      <div className="text-center mb-5">
        <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose/60 mb-2">
          Definition
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-3xl' : 'text-xl'}`}>
          {section.title}
        </h3>
        {section.subtopic && <p className="text-sm text-ink-muted mt-1">{section.subtopic}</p>}
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-4' : 'space-y-4'}>
          {section.definitions.map((d, i) => (
            <div key={i} className="rounded-xl border-l-4 border-brand-roseGold bg-brand-blush/50 p-4">
              <div className="font-display font-semibold text-brand-roseGold text-base">{d.term}</div>
              <p className={`mt-1 leading-relaxed text-ink-primary ${projectorMode ? 'text-xl' : 'text-base'}`}>
                {d.definition}
              </p>
            </div>
          ))}
          {section.explanation && (
            <p className={`leading-relaxed text-ink-secondary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
              {section.explanation}
            </p>
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} />
        </div>
        {(section.examples.length > 0 || section.visualization?.code) && (
          <div className={isSide ? 'lg:col-span-5 space-y-4' : 'space-y-4'}>
            <ExamplesBlock section={section} projectorMode={projectorMode} />
            {section.visualization?.code && (
              <DiagramRenderer
                visualization={section.visualization}
                contentId={section.id}
                onSvgRendered={onSvgRendered}
              />
            )}
          </div>
        )}
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ExplanationLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
          {section.subtopic && <p className="text-xs text-brand-roseGold font-medium mt-0.5">{section.subtopic}</p>}
        </div>
        <span className="rounded-full bg-brand-blush px-2.5 py-0.5 text-xs font-medium text-brand-roseGold border border-brand-teaRose/60">
          Concept Explanation
        </span>
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-7 space-y-4' : 'space-y-4'}>
          {section.explanation && (
            <p className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-xl' : 'text-base'}`}>
              {section.explanation}
            </p>
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} />
          {section.formula?.latex && <FormulaRenderer formula={section.formula} />}
        </div>
        {section.visualization?.code && (
          <div className={isSide ? 'lg:col-span-5' : ''}>
            <DiagramRenderer
              visualization={section.visualization}
              contentId={section.id}
              onSvgRendered={onSvgRendered}
            />
          </div>
        )}
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ProcessLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
            Process &amp; Workflow
          </span>
          <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
            {section.title}
          </h3>
        </div>
      </div>

      <div className={`grid gap-6 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        <div className={isSide ? 'lg:col-span-5 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <p className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
              {section.explanation}
            </p>
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} />
        </div>
        {section.visualization?.code && (
          <div className={isSide ? 'lg:col-span-7' : ''}>
            <DiagramRenderer
              visualization={section.visualization}
              contentId={section.id}
              onSvgRendered={onSvgRendered}
            />
          </div>
        )}
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ArchitectureLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="rounded-2xl border border-brand-roseGold/40 bg-white p-6 shadow-card">
      <div className="mb-4">
        <span className="inline-block rounded-full bg-brand-blush px-2.5 py-0.5 text-xs font-semibold text-brand-roseGold border border-brand-teaRose mb-1">
          System Architecture
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
          {section.title}
        </h3>
      </div>

      <div className={`grid gap-6 ${isSide ? 'lg:grid-cols-12 items-start' : 'grid-cols-1'}`}>
        {section.visualization?.code && (
          <div className={isSide ? 'lg:col-span-7' : ''}>
            <DiagramRenderer
              visualization={section.visualization}
              contentId={section.id}
              onSvgRendered={onSvgRendered}
            />
          </div>
        )}
        <div className={isSide ? 'lg:col-span-5 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <p className={`leading-relaxed text-ink-primary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
              {section.explanation}
            </p>
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const FormulaLayout: React.FC<IDLELayoutProps> = ({ section, projectorMode }) => (
  <div className="rounded-2xl border border-brand-teaRose/80 bg-white p-6 shadow-card">
    <div className="text-center mb-4">
      <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose mb-1.5">
        Mathematical Formula
      </span>
      <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
        {section.title}
      </h3>
    </div>

    {section.formula?.latex && <FormulaRenderer formula={section.formula} large={projectorMode} />}
    {section.explanation && (
      <p className={`mt-4 leading-relaxed text-ink-secondary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
        {section.explanation}
      </p>
    )}
    <div className="mt-3">
      <BulletList points={section.bullet_points} projectorMode={projectorMode} />
    </div>
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);

export const ComparisonLayout: React.FC<IDLELayoutProps> = ({ section, projectorMode }) => {
  const cols = section.comparison_data?.columns || [];
  const rows = section.comparison_data?.rows || [];
  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
      <div className="mb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          Structured Comparison
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
          {section.title}
        </h3>
      </div>

      {section.explanation && (
        <p className={`mb-4 text-ink-secondary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
          {section.explanation}
        </p>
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
  onSvgRendered,
}) => {
  const isSide = decision.splitDirection === 'side-by-side';
  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
      <div className="mb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          Classification &amp; Hierarchy
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
          {section.title}
        </h3>
      </div>

      <div className={`grid gap-5 ${isSide ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        {section.visualization?.code && (
          <div className={isSide ? 'lg:col-span-7' : ''}>
            <DiagramRenderer
              visualization={section.visualization}
              contentId={section.id}
              onSvgRendered={onSvgRendered}
            />
          </div>
        )}
        <div className={isSide ? 'lg:col-span-5 space-y-3' : 'space-y-3'}>
          {section.explanation && (
            <p className={`text-ink-primary leading-relaxed ${projectorMode ? 'text-lg' : 'text-sm'}`}>
              {section.explanation}
            </p>
          )}
          <BulletList points={section.bullet_points} projectorMode={projectorMode} />
        </div>
      </div>
      <SourceFooter section={section} projectorMode={projectorMode} />
    </div>
  );
};

export const ExampleLayout: React.FC<IDLELayoutProps> = ({ section, projectorMode }) => (
  <div className="rounded-2xl border border-brand-beige/70 bg-white p-6 shadow-card">
    <div className="mb-4 flex items-center gap-2">
      {section.content_type === 'question_answer' ? (
        <HelpCircle className="h-5 w-5 text-brand-roseGold" />
      ) : (
        <Lightbulb className="h-5 w-5 text-brand-beige" />
      )}
      <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-lg'}`}>
        {section.title}
      </h3>
    </div>
    {section.explanation && (
      <p className={`mb-4 text-ink-secondary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
        {section.explanation}
      </p>
    )}
    <ExamplesBlock section={section} projectorMode={projectorMode} />
    <div className="mt-3">
      <BulletList points={section.bullet_points} projectorMode={projectorMode} />
    </div>
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);

export const ConceptMapLayout: React.FC<IDLELayoutProps> = ({
  section,
  decision,
  projectorMode,
  onSvgRendered,
}) => (
  <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-6 shadow-card">
    <div className="text-center mb-4">
      <span className="inline-block rounded-full bg-brand-blush px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold border border-brand-teaRose mb-1">
        Concept Map
      </span>
      <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
        {section.title}
      </h3>
    </div>

    {section.visualization?.code && (
      <DiagramRenderer
        visualization={section.visualization}
        contentId={section.id}
        onSvgRendered={onSvgRendered}
        className="mb-4"
      />
    )}
    {section.explanation && (
      <p className={`text-ink-primary leading-relaxed mb-3 ${projectorMode ? 'text-lg' : 'text-sm'}`}>
        {section.explanation}
      </p>
    )}
    <div className={`grid gap-3 ${decision.splitDirection === 'side-by-side' ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {section.bullet_points.map((pt, i) => (
        <div
          key={i}
          className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/40 px-4 py-2.5 text-sm font-medium text-ink-primary"
        >
          {pt}
        </div>
      ))}
    </div>
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);

export const SummaryLayout: React.FC<IDLELayoutProps> = ({ section, projectorMode }) => (
  <div className="rounded-2xl border-2 border-brand-roseGold/50 bg-gradient-to-b from-brand-blush/50 to-white p-6 shadow-card">
    <div className="mb-4 flex items-center justify-between">
      <div>
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          Lecture Summary &amp; Key Takeaways
        </span>
        <h3 className={`font-display font-bold text-ink-primary ${projectorMode ? 'text-2xl' : 'text-xl'}`}>
          {section.title}
        </h3>
      </div>
    </div>

    {section.explanation && (
      <p className={`mb-4 leading-relaxed text-ink-primary ${projectorMode ? 'text-lg' : 'text-sm'}`}>
        {section.explanation}
      </p>
    )}

    {section.definitions.length > 0 && (
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {section.definitions.map((d, i) => (
          <div key={i} className="rounded-xl bg-white p-3.5 border border-brand-teaRose/60">
            <div className="font-semibold text-brand-roseGold text-sm">{d.term}</div>
            <div className="text-sm text-ink-secondary mt-1">{d.definition}</div>
          </div>
        ))}
      </div>
    )}

    <BulletList points={section.bullet_points} projectorMode={projectorMode} />
    {section.formula?.latex && (
      <div className="mt-4">
        <FormulaRenderer formula={section.formula} />
      </div>
    )}
    <SourceFooter section={section} projectorMode={projectorMode} />
  </div>
);
