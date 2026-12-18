import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  GitBranch,
  HelpCircle,
  Sparkles,
  X,
} from 'lucide-react';
import type { ConceptNodeItem, SubjectConceptGraph } from '@/types/liveclass';
import { getApiBaseUrl } from '@/services/api';
import { DynamicConceptGraph, TEACHING_STATE_STYLE, type PtavoTeachingState } from './DynamicConceptGraph';

interface ConceptGraphPanelProps {
  graph: SubjectConceptGraph | null | undefined;
  activeConceptId?: string | null;
  projectorMode?: boolean;
  maxVisibleNodes?: number;
  graphZoom?: number;
  onSelectConcept?: (node: ConceptNodeItem) => void;
  onReviewRelationship?: (relId: string, status: 'approved' | 'rejected') => void;
  onChangeConceptState?: (
    conceptId: string,
    state: 'pending' | 'partial' | 'covered',
    teachingState?: PtavoTeachingState,
  ) => void;
}

const STATE_BADGE: Record<ConceptNodeItem['coverage_state'], { label: string; cls: string; dot: string }> = {
  covered: {
    label: 'Covered',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-800',
    dot: 'bg-emerald-500',
  },
  partial: {
    label: 'Partial',
    cls: 'border-brand-beige bg-amber-50/90 text-amber-900',
    dot: 'bg-amber-500',
  },
  pending: {
    label: 'Pending',
    cls: 'border-brand-teaRose bg-white text-ink-secondary',
    dot: 'bg-gray-300',
  },
};

export const ConceptGraphPanel: React.FC<ConceptGraphPanelProps> = ({
  graph,
  activeConceptId,
  projectorMode = false,
  maxVisibleNodes = 6,
  graphZoom,
  onSelectConcept,
  onReviewRelationship,
  onChangeConceptState,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'graph' | 'cards'>('graph');

  const visibleNodes = useMemo(() => {
    const nodes = graph?.nodes || [];
    if (expanded || nodes.length <= maxVisibleNodes) return nodes;

    // Visual budget: prioritize active concept, then partial/covered, then upcoming pending
    const prioritized: ConceptNodeItem[] = [];
    const pushUnique = (n: ConceptNodeItem | undefined) => {
      if (n && !prioritized.some((x) => x.id === n.id)) prioritized.push(n);
    };

    if (activeConceptId) {
      pushUnique(nodes.find((n) => n.id === activeConceptId));
    }
    nodes.filter((n) => n.coverage_state === 'partial').forEach(pushUnique);
    nodes.filter((n) => n.coverage_state === 'covered').slice(-2).forEach(pushUnique);
    nodes.filter((n) => n.coverage_state === 'pending').forEach(pushUnique);

    return prioritized.slice(0, maxVisibleNodes);
  }, [graph?.nodes, activeConceptId, expanded, maxVisibleNodes]);

  if (!graph || graph.total_concepts === 0) {
    return (
      <div className="rounded-xl border border-dashed border-brand-teaRose bg-brand-blush/30 p-4 text-xs text-ink-secondary">
        No syllabus concept graph built for this subject yet. Upload a Syllabus or Textbook PDF in
        Subjects to generate the Syllabus-Anchored Progressive Concept Graph (SA-PCG).
      </div>
    );
  }

  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const nodeTitleMap = new Map(graph.nodes.map((n) => [n.id, n.title]));

  const textbookEdges = graph.edges.filter(
    (e) => e.source_kind === 'textbook' && visibleIds.has(e.source_concept_id) && visibleIds.has(e.target_concept_id),
  );
  const lectureEdges = graph.edges.filter(
    (e) => e.source_kind === 'lecture' && (!projectorMode || e.approval_status === 'approved'),
  );

  const selectedNode = graph.nodes.find((n) => n.id === (selectedId || activeConceptId)) || null;

  return (
    <div className="rounded-2xl border border-brand-teaRose/70 bg-white p-4 shadow-card space-y-4">
      {/* Header + Coverage Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-teaRose/40 pb-3">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-brand-roseGold" />
          <span className="font-display text-sm font-bold text-ink-primary">
            Syllabus-Anchored Progressive Concept Graph
          </span>
          <span className="rounded-full bg-brand-blush px-2.5 py-0.5 text-[11px] font-semibold text-brand-roseGold border border-brand-teaRose/60">
            {graph.coverage_pct}% Covered
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800 border border-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {graph.counts.covered} Covered
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-amber-900 border border-amber-200">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            {graph.counts.partial} Partial
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-gray-50 px-2 py-0.5 text-ink-secondary border border-gray-200">
            <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
            {graph.counts.pending} Pending
          </span>

          {graph.nodes.length > maxVisibleNodes && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose px-2 py-0.5 text-brand-roseGold hover:bg-brand-blush font-medium"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3 w-3" /> Compact ({maxVisibleNodes})
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" /> Show All ({graph.nodes.length})
                </>
              )}
            </button>
          )}
          <div className="inline-flex rounded-lg border border-brand-teaRose/70 bg-brand-blush/30 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setViewMode('graph')}
              className={`rounded-md px-2 py-0.5 font-semibold ${viewMode === 'graph' ? 'bg-white text-brand-roseGold shadow-sm' : 'text-ink-muted'}`}
            >
              Graph
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`rounded-md px-2 py-0.5 font-semibold ${viewMode === 'cards' ? 'bg-white text-brand-roseGold shadow-sm' : 'text-ink-muted'}`}
            >
              Cards
            </button>
          </div>
        </div>
      </div>

      {/* Interactive NetworkX Progressive Concept Graph Canvas or Cards */}
      {viewMode === 'graph' ? (
        <DynamicConceptGraph
          graph={graph}
          activeConceptId={activeConceptId}
          selectedConceptId={selectedId}
          externalZoom={graphZoom}
          collapsePending={!expanded}
          projectorMode={projectorMode}
          onSelectConcept={(node) => {
            setSelectedId(node.id);
            onSelectConcept?.(node);
          }}
        />
      ) : (
        <div className={`grid gap-2.5 ${projectorMode ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
        {visibleNodes.map((node) => {
          const isCurrent = node.id === activeConceptId;
          const badge = STATE_BADGE[node.coverage_state] || STATE_BADGE.pending;
          return (
            <div
              key={node.id}
              onClick={() => {
                setSelectedId(node.id);
                onSelectConcept?.(node);
              }}
              className={`cursor-pointer rounded-xl border p-3 transition-all ${
                isCurrent
                  ? 'border-brand-radicalRed bg-brand-blush/50 ring-1 ring-brand-radicalRed/30'
                  : 'border-brand-teaRose/60 bg-surface-warm hover:border-brand-roseGold'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isCurrent && (
                      <span className="inline-block h-2 w-2 rounded-full bg-brand-radicalRed animate-pulse" />
                    )}
                    <span className="font-display text-xs font-bold text-ink-primary line-clamp-1">
                      {node.title}
                    </span>
                  </div>
                  {node.subtopic && (
                    <div className="text-[11px] text-ink-muted line-clamp-1 mt-0.5">{node.subtopic}</div>
                  )}
                </div>

                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${badge.cls}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                  {badge.label}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-ink-muted">
                <span>
                  {node.textbook_source
                    ? `${node.textbook_source}${node.textbook_page ? ` · p.${node.textbook_page}` : ''}`
                    : 'Syllabus Topic'}
                </span>
                {node.previous_year_questions.length > 0 && (
                  <span className="rounded bg-brand-blush px-1.5 py-0.5 font-semibold text-brand-roseGold">
                    {node.previous_year_questions.length} PYQ
                  </span>
                )}
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Relationships: Textbook vs Lecture-Established */}
      {(textbookEdges.length > 0 || lectureEdges.length > 0) && (
        <div className="grid grid-cols-1 gap-3 border-t border-brand-teaRose/40 pt-3 md:grid-cols-2 text-[11px]">
          {textbookEdges.length > 0 && (
            <div className="space-y-1">
              <div className="font-semibold uppercase tracking-wider text-ink-muted">
                Textbook / Syllabus Links
              </div>
              {textbookEdges.slice(0, 4).map((e) => (
                <div key={e.id} className="flex items-center gap-1.5 text-ink-secondary">
                  <span className="truncate font-medium text-ink-primary">
                    {nodeTitleMap.get(e.source_concept_id) || 'Concept'}
                  </span>
                  <span className="rounded bg-brand-blush px-1.5 py-0.5 text-[10px] text-brand-roseGold">
                    {e.relationship_label.replace(/_/g, ' ')}
                  </span>
                  <span className="truncate font-medium text-ink-primary">
                    {nodeTitleMap.get(e.target_concept_id) || 'Concept'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {lectureEdges.length > 0 && (
            <div className="space-y-1">
              <div className="font-semibold uppercase tracking-wider text-brand-roseGold">
                Lecture-Established Links
              </div>
              {lectureEdges.slice(0, 4).map((e) => (
                <div
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-brand-blush/40 px-2 py-1"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate font-medium text-ink-primary">
                      {nodeTitleMap.get(e.source_concept_id) || 'Concept'}
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-brand-roseGold border border-brand-teaRose/60">
                      {e.relationship_label.replace(/_/g, ' ')}
                    </span>
                    <span className="truncate font-medium text-ink-primary">
                      {nodeTitleMap.get(e.target_concept_id) || 'Concept'}
                    </span>
                    {typeof e.timestamp_sec === 'number' && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-ink-muted">
                        <Clock className="h-2.5 w-2.5" />
                        {Math.round(e.timestamp_sec)}s
                      </span>
                    )}
                  </div>
                  {!projectorMode && e.approval_status === 'proposed' && onReviewRelationship && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onReviewRelationship(e.id, 'approved')}
                        className="rounded bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"
                        title="Confirm lecture relationship"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onReviewRelationship(e.id, 'rejected')}
                        className="rounded bg-rose-50 p-1 text-brand-radicalRed hover:bg-rose-100"
                        title="Reject lecture relationship"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Teacher Inspector Drawer for Selected Concept (hidden in projectorMode) */}
      {!projectorMode && selectedNode && (
        <div className="rounded-xl border border-brand-teaRose/70 bg-brand-blush/25 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-display font-bold text-ink-primary">{selectedNode.title}</div>
            {onChangeConceptState && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-ink-muted">Teaching State:</span>
                <select
                  value={
                    selectedNode.teaching_state ||
                    (selectedNode.coverage_state === 'covered'
                      ? 'COMPLETED'
                      : selectedNode.coverage_state === 'partial'
                        ? 'PARTIALLY_COVERED'
                        : 'PENDING')
                  }
                  onChange={(e) => {
                    const tState = e.target.value as PtavoTeachingState;
                    const cState: 'pending' | 'partial' | 'covered' =
                      tState === 'COMPLETED'
                        ? 'covered'
                        : tState === 'PENDING' || tState === 'NEEDS_REVIEW'
                          ? 'pending'
                          : 'partial';
                    onChangeConceptState(selectedNode.id, cState, tState);
                  }}
                  className="rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-[11px]"
                >
                  {(Object.keys(TEACHING_STATE_STYLE) as PtavoTeachingState[]).map((st) => (
                    <option key={st} value={st}>
                      {TEACHING_STATE_STYLE[st].label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {selectedNode.description && (
            <p className="text-ink-secondary leading-relaxed">{selectedNode.description}</p>
          )}
          {selectedNode.teacher_explanation && (
            <div className="rounded-lg border border-brand-teaRose/50 bg-white px-2.5 py-2 text-[11px]">
              <div className="font-semibold text-brand-roseGold mb-0.5">Teacher Explanation Captured</div>
              <p className="text-ink-primary whitespace-pre-line">{selectedNode.teacher_explanation}</p>
            </div>
          )}
          {selectedNode.textbook_source && (
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-brand-roseGold">
              <BookOpen className="h-3.5 w-3.5" />
              {selectedNode.textbook_source}
              {selectedNode.textbook_page ? ` · Page ${selectedNode.textbook_page}` : ''}
            </div>
          )}
          {(selectedNode.textbook_figures?.length || 0) > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {selectedNode.textbook_figures!.slice(0, 2).map((fig) => (
                <div key={fig.id} className="rounded-lg border border-brand-teaRose/60 bg-white p-2 space-y-1">
                  <div className="text-[10px] font-semibold text-brand-roseGold">
                    Original Textbook Figure · p.{fig.page_number}
                  </div>
                  <img
                    src={`${getApiBaseUrl()}${fig.image_url}`}
                    alt={fig.caption || fig.figure_label || 'Textbook diagram'}
                    className="max-h-36 w-full object-contain rounded border border-brand-teaRose/30 bg-white"
                  />
                  {fig.caption && <div className="text-[10px] text-ink-muted line-clamp-2">{fig.caption}</div>}
                </div>
              ))}
            </div>
          )}
          {selectedNode.previous_year_questions.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center gap-1 font-semibold text-ink-primary">
                <HelpCircle className="h-3.5 w-3.5 text-brand-roseGold" />
                Actual Previous-Year Questions ({selectedNode.previous_year_questions.length})
              </div>
              {selectedNode.previous_year_questions.slice(0, 3).map((q) => (
                <div key={q.id} className="rounded-lg bg-white px-2.5 py-1.5 border border-brand-teaRose/50">
                  <span className="font-semibold text-brand-roseGold">
                    [{q.exam_year || 'PYQ'}
                    {q.marks ? ` · ${q.marks}m` : ''}]
                  </span>{' '}
                  {q.question_text}
                </div>
              ))}
            </div>
          )}
          {selectedNode.ai_practice_questions.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center gap-1 font-semibold text-ink-secondary">
                <Sparkles className="h-3.5 w-3.5 text-brand-beige" />
                AI-Generated Practice Questions ({selectedNode.ai_practice_questions.length})
              </div>
              {selectedNode.ai_practice_questions.slice(0, 2).map((q) => (
                <div key={q.id} className="rounded-lg bg-white/80 px-2.5 py-1.5 border border-brand-beige/60">
                  {q.question_text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
