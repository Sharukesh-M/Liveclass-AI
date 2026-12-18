import React, { useMemo, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { ConceptNodeItem, SubjectConceptGraph } from '@/types/liveclass';

export type PtavoTeachingState =
  | 'PENDING'
  | 'INTRODUCED'
  | 'IN_PROGRESS'
  | 'PARTIALLY_COVERED'
  | 'COMPLETED'
  | 'NEEDS_REVIEW';

export const TEACHING_STATE_STYLE: Record<
  PtavoTeachingState,
  { label: string; border: string; bg: string; text: string; dot: string }
> = {
  COMPLETED: {
    label: 'Completed',
    border: 'border-emerald-400',
    bg: 'bg-emerald-50/95',
    text: 'text-emerald-900',
    dot: 'bg-emerald-500',
  },
  PARTIALLY_COVERED: {
    label: 'Partially Covered',
    border: 'border-amber-300',
    bg: 'bg-amber-50/95',
    text: 'text-amber-900',
    dot: 'bg-amber-500',
  },
  IN_PROGRESS: {
    label: 'In Progress',
    border: 'border-brand-roseGold',
    bg: 'bg-brand-blush',
    text: 'text-brand-roseGold',
    dot: 'bg-brand-radicalRed',
  },
  INTRODUCED: {
    label: 'Introduced',
    border: 'border-sky-300',
    bg: 'bg-sky-50/90',
    text: 'text-sky-900',
    dot: 'bg-sky-500',
  },
  NEEDS_REVIEW: {
    label: 'Needs Review',
    border: 'border-orange-300 border-dashed',
    bg: 'bg-orange-50/90',
    text: 'text-orange-900',
    dot: 'bg-orange-500',
  },
  PENDING: {
    label: 'Pending',
    border: 'border-brand-teaRose/70',
    bg: 'bg-white',
    text: 'text-ink-muted',
    dot: 'bg-slate-300',
  },
};

interface DynamicConceptGraphProps {
  graph: SubjectConceptGraph;
  activeConceptId?: string | null;
  selectedConceptId?: string | null;
  externalZoom?: number;
  collapsePending?: boolean;
  projectorMode?: boolean;
  onSelectConcept?: (node: ConceptNodeItem) => void;
}

export const DynamicConceptGraph: React.FC<DynamicConceptGraphProps> = ({
  graph,
  activeConceptId,
  selectedConceptId,
  externalZoom,
  collapsePending = false,
  projectorMode = false,
  onSelectConcept,
}) => {
  const [localZoom, setLocalZoom] = useState(1);
  const [showAllBranches, setShowAllBranches] = useState(!collapsePending);
  const zoom = externalZoom ?? localZoom;

  const focusId = selectedConceptId || activeConceptId || null;

  const visibleNodes = useMemo(() => {
    const all = graph.nodes || [];
    if (showAllBranches || all.length <= 8) return all;
    const neighborIds = new Set<string>();
    if (focusId) neighborIds.add(focusId);
    for (const e of graph.edges || []) {
      if (e.approval_status === 'rejected') continue;
      if (e.source_concept_id === focusId) neighborIds.add(e.target_concept_id);
      if (e.target_concept_id === focusId) neighborIds.add(e.source_concept_id);
    }
    return all.filter(
      (n) =>
        neighborIds.has(n.id) ||
        (n.teaching_state && n.teaching_state !== 'PENDING') ||
        n.coverage_state !== 'pending',
    );
  }, [graph.nodes, graph.edges, focusId, showAllBranches]);

  const { positionedNodes, width, height } = useMemo(() => {
    const nodes = visibleNodes.map((n, idx) => ({
      ...n,
      px: typeof n.x === 'number' ? n.x : 90 + (idx % 3) * 230,
      py: typeof n.y === 'number' ? n.y : 65 + Math.floor(idx / 3) * 112,
    }));
    const w = Math.max(
      graph.layout_meta?.width || 680,
      nodes.reduce((m, n) => Math.max(m, n.px + 220), 680),
    );
    const h = Math.max(
      graph.layout_meta?.height || 320,
      nodes.reduce((m, n) => Math.max(m, n.py + 96), 320),
    );
    return { positionedNodes: nodes, width: w, height: h };
  }, [visibleNodes, graph.layout_meta]);

  const posMap = useMemo(() => {
    const m = new Map<string, { px: number; py: number }>();
    positionedNodes.forEach((n) => m.set(n.id, { px: n.px, py: n.py }));
    return m;
  }, [positionedNodes]);

  const edges = useMemo(
    () =>
      (graph.edges || []).filter(
        (e) =>
          e.approval_status !== 'rejected' &&
          (!projectorMode || e.source_kind === 'textbook' || e.approval_status === 'approved') &&
          posMap.has(e.source_concept_id) &&
          posMap.has(e.target_concept_id),
      ),
    [graph.edges, posMap, projectorMode],
  );

  return (
    <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/15 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-teaRose/40 bg-white/90 px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 text-ink-secondary">
          <span className="font-semibold text-ink-primary">
            Progressive Concept Graph ({positionedNodes.length}/{graph.total_concepts} nodes)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-4 inline-block border-t-2 border-slate-500" /> Textbook
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-4 inline-block border-t-2 border-dashed border-brand-roseGold" /> Lecture
          </span>
        </div>

        <div className="flex items-center gap-1">
          {graph.total_concepts > 8 && (
            <button
              type="button"
              onClick={() => setShowAllBranches((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose bg-white px-2 py-1 text-[10px] font-semibold text-ink-secondary hover:bg-brand-blush"
            >
              {showAllBranches ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
              {showAllBranches ? 'Focus Active' : 'Show Full Graph'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setLocalZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
            className="rounded-lg border border-brand-teaRose bg-white p-1 text-ink-secondary hover:bg-brand-blush"
            title="Zoom out graph"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="px-1 font-mono text-[10px] text-ink-muted">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setLocalZoom((z) => Math.min(1.55, +(z + 0.15).toFixed(2)))}
            className="rounded-lg border border-brand-teaRose bg-white p-1 text-ink-secondary hover:bg-brand-blush"
            title="Zoom in graph"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setLocalZoom(1)}
            className="rounded-lg border border-brand-teaRose bg-white p-1 text-ink-secondary hover:bg-brand-blush"
            title="Reset zoom"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="overflow-auto max-h-[380px] p-3">
        <div
          className="relative transition-transform duration-200 origin-top-left"
          style={{
            width,
            height,
            transform: `scale(${zoom})`,
          }}
        >
          <svg
            width={width}
            height={height}
            className="absolute inset-0 pointer-events-none"
          >
            <defs>
              <marker
                id="ptavo-arrow-tb"
                markerWidth="8"
                markerHeight="6"
                refX="7"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#64748B" />
              </marker>
              <marker
                id="ptavo-arrow-lec"
                markerWidth="8"
                markerHeight="6"
                refX="7"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#B76E79" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const s = posMap.get(edge.source_concept_id);
              const t = posMap.get(edge.target_concept_id);
              if (!s || !t) return null;
              const x1 = s.px + 92;
              const y1 = s.py + 34;
              const x2 = t.px + 92;
              const y2 = t.py + 34;
              const dx = Math.abs(x2 - x1) * 0.45;
              const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
              const isLecture = edge.source_kind === 'lecture';
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;
              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isLecture ? '#B76E79' : '#64748B'}
                    strokeWidth={isLecture ? 2 : 1.5}
                    strokeDasharray={isLecture ? '5 4' : undefined}
                    markerEnd={isLecture ? 'url(#ptavo-arrow-lec)' : 'url(#ptavo-arrow-tb)'}
                  />
                  <text
                    x={midX}
                    y={midY - 5}
                    textAnchor="middle"
                    className="fill-slate-600 text-[9px] font-medium"
                  >
                    {edge.relationship_label.replace(/_/g, ' ')}
                  </text>
                </g>
              );
            })}
          </svg>

          {positionedNodes.map((node) => {
            const tState: PtavoTeachingState =
              (node.teaching_state as PtavoTeachingState) ||
              (node.coverage_state === 'covered'
                ? 'COMPLETED'
                : node.coverage_state === 'partial'
                  ? 'PARTIALLY_COVERED'
                  : 'PENDING');
            const st = TEACHING_STATE_STYLE[tState] || TEACHING_STATE_STYLE.PENDING;
            const isActive = activeConceptId === node.id || selectedConceptId === node.id;
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => onSelectConcept?.(node)}
                style={{ left: node.px - 90, top: node.py }}
                className={`absolute w-[184px] rounded-xl border p-2.5 text-left shadow-sm transition-all ${st.border} ${st.bg} ${
                  isActive ? 'ring-2 ring-brand-roseGold shadow-md scale-[1.03] z-10' : 'hover:shadow'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase ${st.text}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                    {st.label}
                  </span>
                  {node.textbook_page ? (
                    <span className="text-[9px] text-ink-muted">p.{node.textbook_page}</span>
                  ) : null}
                </div>
                <div className="mt-1 font-display text-[11px] font-bold text-ink-primary line-clamp-2 leading-tight">
                  {node.title}
                </div>
                {(node.textbook_figures?.length || 0) > 0 && (
                  <div className="mt-1 text-[9px] font-semibold text-brand-roseGold">
                    {node.textbook_figures!.length} textbook figure{node.textbook_figures!.length > 1 ? 's' : ''}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
