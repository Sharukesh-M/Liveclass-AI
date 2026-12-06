import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import type { CanonicalLectureDocument } from '@/types/liveclass';
import { composeBoardPages, type LayoutTemplateKind } from '@/layouts/idle/engine';
import {
  ArchitectureLayout,
  ClassificationLayout,
  ComparisonLayout,
  ConceptMapLayout,
  DefinitionLayout,
  ExampleLayout,
  ExplanationLayout,
  FormulaLayout,
  ProcessLayout,
  SummaryLayout,
  type IDLELayoutProps,
} from '@/layouts/idle/IDLELayouts';

const TEMPLATE_MAP: Record<LayoutTemplateKind, React.FC<IDLELayoutProps>> = {
  DefinitionLayout,
  ExplanationLayout,
  ProcessLayout,
  ArchitectureLayout,
  FormulaLayout,
  ComparisonLayout,
  ClassificationLayout,
  ExampleLayout,
  ConceptMapLayout,
  SummaryLayout,
};

interface IDLEBoardComposerProps {
  document: CanonicalLectureDocument | null;
  projectorMode?: boolean;
  layoutFrozen?: boolean;
  manualOverrides?: Record<string, LayoutTemplateKind>;
  onSvgRendered?: (contentId: string, svg: string) => void;
}

export const IDLEBoardComposer: React.FC<IDLEBoardComposerProps> = ({
  document,
  projectorMode = false,
  layoutFrozen = false,
  manualOverrides = {},
  onSvgRendered,
}) => {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [activePageIdx, setActivePageIdx] = useState(0);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const pages = useMemo(
    () => composeBoardPages(document?.sections || [], viewportWidth, manualOverrides),
    [document?.sections, viewportWidth, manualOverrides],
  );

  // Follow latest page automatically unless layout is frozen
  useEffect(() => {
    if (!layoutFrozen && pages.length > 0) {
      setActivePageIdx(pages.length - 1);
    } else if (activePageIdx >= pages.length && pages.length > 0) {
      setActivePageIdx(pages.length - 1);
    }
  }, [pages.length, layoutFrozen, activePageIdx]);

  if (!document || pages.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-brand-teaRose bg-white/80 p-12 text-center">
        <div className="text-xs font-semibold uppercase tracking-widest text-brand-roseGold mb-2">
          Intelligent Dynamic Layout Engine
        </div>
        <h3 className="font-display text-2xl font-bold text-ink-primary">
          {document?.metadata?.title || 'Ready for Lecture Content'}
        </h3>
        <p className="mt-2 max-w-md text-sm text-ink-secondary">
          As verified teacher speech is analyzed and matched against uploaded textbooks, structured
          explanations, formulas, tables, and diagrams will compose here automatically.
        </p>
      </div>
    );
  }

  const safeIdx = Math.min(activePageIdx, pages.length - 1);
  const currentPage = pages[safeIdx];

  return (
    <div className="flex flex-col gap-5">
      {/* Main Topic Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-brand-teaRose/60 pb-4">
        <div className="text-center sm:text-left flex-1">
          <div className="text-xs font-semibold uppercase tracking-widest text-brand-roseGold">
            {document.metadata.subject_code ? `${document.metadata.subject_code} · ` : ''}
            {document.metadata.subject_name || 'Live Lecture'}
          </div>
          <h2
            className={`font-display font-bold text-ink-primary mt-0.5 ${
              projectorMode ? 'text-4xl text-center' : 'text-2xl'
            }`}
          >
            {currentPage.topic}
          </h2>
        </div>

        {/* Page navigation */}
        <div className="flex items-center gap-2">
          {layoutFrozen && (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-blush px-2.5 py-1 text-xs font-medium text-brand-roseGold border border-brand-teaRose">
              <Lock className="h-3 w-3" /> Frozen
            </span>
          )}
          <button
            type="button"
            onClick={() => setActivePageIdx((i) => Math.max(0, i - 1))}
            disabled={safeIdx === 0}
            className="rounded-lg border border-brand-teaRose bg-white p-1.5 text-ink-secondary hover:bg-brand-blush disabled:opacity-40"
            aria-label="Previous board page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs font-medium text-ink-secondary px-1">
            Board {safeIdx + 1} / {pages.length}
          </span>
          <button
            type="button"
            onClick={() => setActivePageIdx((i) => Math.min(pages.length - 1, i + 1))}
            disabled={safeIdx >= pages.length - 1}
            className="rounded-lg border border-brand-teaRose bg-white p-1.5 text-ink-secondary hover:bg-brand-blush disabled:opacity-40"
            aria-label="Next board page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Deterministic non-overlapping vertical/grid composition */}
      <div className="space-y-5">
        {currentPage.sections.map(({ section, decision }) => {
          const LayoutComp = TEMPLATE_MAP[decision.template] || ExplanationLayout;
          return (
            <LayoutComp
              key={section.id}
              section={section}
              decision={decision}
              projectorMode={projectorMode}
              onSvgRendered={onSvgRendered}
            />
          );
        })}
      </div>
    </div>
  );
};
