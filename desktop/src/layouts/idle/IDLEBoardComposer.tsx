import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Layers, Lock } from 'lucide-react';
import type { CanonicalLectureDocument } from '@/types/liveclass';
import {
  applyVisualBudget,
  composeBoardPages,
  type BoardPage,
  type LayoutTemplateKind,
} from '@/layouts/idle/engine';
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
import { BlackboardScene } from '@/components/blackboard/BlackboardScene';
import { ConceptGraphPanel } from '@/components/visuals/ConceptGraphPanel';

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
  activeBoardIndex?: number;
  onActiveBoardChange?: (index: number, page: BoardPage) => void;
  onBoardsChange?: (boards: BoardPage[]) => void;
  onSvgRendered?: (contentId: string, svg: string) => void;
}

export const IDLEBoardComposer: React.FC<IDLEBoardComposerProps> = ({
  document,
  projectorMode = false,
  layoutFrozen = false,
  manualOverrides = {},
  activeBoardIndex,
  onActiveBoardChange,
  onBoardsChange,
  onSvgRendered,
}) => {
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [internalPageIdx, setInternalPageIdx] = useState(0);
  const [showCollapsedEarlier, setShowCollapsedEarlier] = useState(false);
  const [visualStyle, setVisualStyle] = useState<'blackboard' | 'notes'>('blackboard');
  const prevPageCountRef = useRef(0);
  const boardContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const filteredSections = useMemo(() => {
    const raw = (document?.sections || []).filter((s) => s.approval_status !== 'rejected');
    if (projectorMode && document?.metadata?.require_teacher_approval) {
      return raw.filter((s) => s.approval_status === 'approved');
    }
    return raw;
  }, [document?.sections, document?.metadata?.require_teacher_approval, projectorMode]);

  const budgetResult = useMemo(() => {
    return applyVisualBudget(filteredSections, document?.metadata?.visual_budget_max_cards || 3);
  }, [filteredSections, document?.metadata?.visual_budget_max_cards]);

  // Compose ALL boards deterministically so every board (#1..#N) remains addressable
  // during live board switching without losing content or creating duplicates.
  const pages = useMemo(
    () => composeBoardPages(filteredSections, viewportWidth, manualOverrides),
    [filteredSections, viewportWidth, manualOverrides],
  );

  useEffect(() => {
    onBoardsChange?.(pages);
  }, [pages, onBoardsChange]);

  // Follow newly generated boards ONLY when total board count increases and layout is not frozen.
  // Crucially, internalPageIdx is NOT in dependencies so manual Previous/Next clicks never snap back.
  useEffect(() => {
    const prevCount = prevPageCountRef.current;
    prevPageCountRef.current = pages.length;

    if (pages.length === 0) {
      setInternalPageIdx(0);
      return;
    }

    if (activeBoardIndex === undefined && !layoutFrozen && pages.length > prevCount) {
      setInternalPageIdx(pages.length - 1);
    } else {
      setInternalPageIdx((idx) => Math.min(idx, pages.length - 1));
    }
  }, [pages.length, layoutFrozen, activeBoardIndex]);

  const rawIdx = activeBoardIndex !== undefined ? activeBoardIndex : internalPageIdx;
  const safeIdx = pages.length > 0 ? Math.max(0, Math.min(rawIdx, pages.length - 1)) : 0;

  const selectBoard = (idx: number) => {
    if (pages.length === 0) return;
    const clamped = Math.max(0, Math.min(idx, pages.length - 1));
    if (onActiveBoardChange) {
      onActiveBoardChange(clamped, pages[clamped]);
    } else {
      setInternalPageIdx(clamped);
    }
    boardContainerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  const activeConceptId = useMemo(() => {
    const lastSec = filteredSections[filteredSections.length - 1];
    return lastSec?.concept_id || null;
  }, [filteredSections]);

  const budgetPillLimit = document?.metadata?.visual_budget_max_cards || 3;
  const visibleBoardIndices = useMemo(() => {
    if (!projectorMode || showCollapsedEarlier || pages.length <= budgetPillLimit) {
      return pages.map((_, idx) => idx);
    }
    const start = Math.max(0, pages.length - budgetPillLimit);
    const set = new Set<number>();
    for (let i = start; i < pages.length; i++) set.add(i);
    if (pages.length > 0) set.add(safeIdx);
    return Array.from(set).sort((a, b) => a - b);
  }, [pages, projectorMode, showCollapsedEarlier, budgetPillLimit, safeIdx]);

  if (!document || pages.length === 0) {
    return (
      <div className="space-y-5">
        <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-brand-teaRose bg-white/80 p-12 text-center">
          <div className="text-xs font-semibold uppercase tracking-widest text-brand-roseGold mb-2">
            Intelligent Dynamic Layout Engine
          </div>
          <h3 className="font-display text-2xl font-bold text-ink-primary">
            {document?.metadata?.title || 'Ready for Lecture Content'}
          </h3>
          <p className="mt-2 max-w-md text-sm text-ink-secondary">
            As verified teacher speech is analyzed and aligned against the syllabus concept graph and
            uploaded textbooks, structured visuals will compose here automatically.
          </p>
        </div>
        {document?.concept_graph && document.concept_graph.total_concepts > 0 && (
          <ConceptGraphPanel
            graph={document.concept_graph}
            activeConceptId={activeConceptId}
            projectorMode={projectorMode}
            maxVisibleNodes={projectorMode ? 6 : 8}
          />
        )}
      </div>
    );
  }

  const currentPage = pages[safeIdx];
  const boardTitle = currentPage.sections[0]?.section?.title || currentPage.topic;

  return (
    <div id="idle-active-board-capture" ref={boardContainerRef} className="flex flex-col gap-4 w-full">
      {/* Main Topic Header + Board Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-brand-teaRose/60 pb-4">
        <div className="text-center sm:text-left flex-1 min-w-[200px]">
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

        {/* Page navigation + Visual Budget Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          {projectorMode && budgetResult.collapsedEarlier.length > 0 && pages.length > budgetPillLimit && (
            <button
              type="button"
              onClick={() => setShowCollapsedEarlier((s) => !s)}
              className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2.5 py-1 text-xs font-medium text-brand-roseGold hover:bg-brand-blush"
            >
              {showCollapsedEarlier ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> Focus Budget
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> All {pages.length} Boards
                </>
              )}
            </button>
          )}
          {layoutFrozen && (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-blush px-2.5 py-1 text-xs font-medium text-brand-roseGold border border-brand-teaRose">
              <Lock className="h-3 w-3" /> Frozen
            </span>
          )}
          {!projectorMode && (
            <div className="inline-flex rounded-lg border border-brand-teaRose bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setVisualStyle('blackboard')}
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  visualStyle === 'blackboard'
                    ? 'bg-[#1B2823] text-[#FDE68A]'
                    : 'text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                Blackboard
              </button>
              <button
                type="button"
                onClick={() => setVisualStyle('notes')}
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  visualStyle === 'notes'
                    ? 'bg-brand-roseGold text-white'
                    : 'text-ink-secondary hover:bg-brand-blush'
                }`}
              >
                Clean Cards
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => selectBoard(safeIdx - 1)}
            disabled={safeIdx === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2 py-1.5 text-xs font-medium text-ink-secondary hover:bg-brand-blush disabled:opacity-40"
            aria-label="Previous board"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Prev</span>
          </button>
          <span
            data-testid="board-position-indicator"
            className="rounded-lg bg-brand-blush/70 px-2.5 py-1 text-xs font-semibold text-brand-roseGold border border-brand-teaRose/60"
          >
            Board {safeIdx + 1} / {pages.length}
          </span>
          <button
            type="button"
            onClick={() => selectBoard(safeIdx + 1)}
            disabled={safeIdx >= pages.length - 1}
            className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2 py-1.5 text-xs font-medium text-ink-secondary hover:bg-brand-blush disabled:opacity-40"
            aria-label="Next board"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Direct Board Switcher Strip */}
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lecture visualization boards">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted mr-1">
          <Layers className="h-3.5 w-3.5 text-brand-roseGold" />
          Boards:
        </span>
        {visibleBoardIndices.map((idx) => {
          const p = pages[idx];
          const isActive = idx === safeIdx;
          const pillTitle = p.sections[0]?.section?.title || p.topic;
          return (
            <button
              key={`board-pill-${idx}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => selectBoard(idx)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition-all ${
                isActive
                  ? 'border-brand-roseGold bg-brand-roseGold text-white shadow-sm'
                  : 'border-brand-teaRose/70 bg-white text-ink-secondary hover:bg-brand-blush hover:text-ink-primary'
              }`}
              title={`${p.topic} — ${pillTitle}`}
            >
              <span className="font-mono text-[11px] opacity-85">{idx + 1}.</span>
              <span className="max-w-[170px] truncate">{pillTitle}</span>
            </button>
          );
        })}
        {pages.length > 1 && safeIdx < pages.length - 1 && (
          <button
            type="button"
            onClick={() => selectBoard(pages.length - 1)}
            className="ml-auto rounded-lg border border-brand-roseGold/50 bg-brand-blush px-2.5 py-1 text-[11px] font-semibold text-brand-roseGold hover:bg-brand-teaRose/40"
          >
            Jump to Latest (Board {pages.length})
          </button>
        )}
      </div>

      {/* Teacher-Style Blackboard (default) or Structured Card Notes */}
      <div className="space-y-4" data-board-title={boardTitle}>
        {visualStyle === 'blackboard' ? (
          <BlackboardScene
            document={document}
            page={currentPage}
            projectorMode={projectorMode}
            isLiveBoard={safeIdx === pages.length - 1}
            writingSpeedCps={Number(document?.metadata?.writing_speed_cps || 16)}
            onSvgRendered={onSvgRendered}
          />
        ) : (
          currentPage.sections.map(({ section, decision }) => {
            const LayoutComp = TEMPLATE_MAP[decision.template] || ExplanationLayout;
            const newestSection = filteredSections[filteredSections.length - 1];
            const isNewest = Boolean(newestSection && newestSection.id === section.id);
            return (
              <LayoutComp
                key={section.id}
                section={section}
                decision={decision}
                projectorMode={projectorMode}
                isWritingActive={isNewest}
                writingSpeedCps={Number(document?.metadata?.writing_speed_cps || 16)}
                onSvgRendered={onSvgRendered}
              />
            );
          })
        )}
      </div>

      {/* Progressive SA-PCG Concept Graph Status Strip on Projector */}
      {projectorMode && document.concept_graph && document.concept_graph.total_concepts > 0 && (
        <ConceptGraphPanel
          graph={document.concept_graph}
          activeConceptId={activeConceptId}
          projectorMode
          maxVisibleNodes={6}
        />
      )}
    </div>
  );
};
