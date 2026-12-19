import React, { useEffect, useMemo, useState } from 'react';
import { PenTool, RotateCcw, Sparkles } from 'lucide-react';
import type { CanonicalSection } from '@/types/liveclass';

interface DrawingExplanationCanvasProps {
  section: CanonicalSection;
  active?: boolean;
  speedCps?: number;
  projectorMode?: boolean;
}

interface SketchNode {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: 'primary' | 'accent' | 'neutral';
}

interface SketchEdge {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  label?: string;
}

interface SketchPlan {
  kindLabel: string;
  nodes: SketchNode[];
  edges: SketchEdge[];
  explanations: string[];
  viewBoxW: number;
  viewBoxH: number;
}

const isVitest =
  typeof import.meta !== 'undefined' &&
  Boolean((import.meta as unknown as { env?: Record<string, unknown> }).env?.MODE === 'test');

function clampText(text: string, maxLen: number): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function buildSketchPlan(section: CanonicalSection): SketchPlan {
  const title = clampText(section.title || section.topic || 'Concept', 34);

  // 1. Formula anatomy sketch
  if (section.formula?.latex) {
    const vars = (section.formula.variables || []).slice(0, 4);
    const nodes: SketchNode[] = [
      {
        id: 'formula-root',
        label: title,
        sublabel: clampText(section.formula.latex, 36),
        x: 130,
        y: 18,
        w: 260,
        h: 62,
        tone: 'primary',
      },
    ];
    const edges: SketchEdge[] = [];
    const explanations: string[] = [
      `Core equation framed: ${clampText(section.formula.latex, 44)}`,
    ];

    if (vars.length > 0) {
      const cols = Math.min(2, vars.length);
      vars.forEach((v, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const nx = cols === 1 ? 150 : col === 0 ? 28 : 272;
        const ny = 112 + row * 72;
        nodes.push({
          id: `var-${idx}`,
          label: clampText(v.symbol || `Var ${idx + 1}`, 16),
          sublabel: clampText(v.meaning || '', 30),
          x: nx,
          y: ny,
          w: 220,
          h: 54,
          tone: 'accent',
        });
        edges.push({
          fromX: 260,
          fromY: 80,
          toX: nx + 110,
          toY: ny,
        });
        explanations.push(`${v.symbol}: ${clampText(v.meaning, 65)}`);
      });
    } else if (section.formula.explanation) {
      nodes.push({
        id: 'formula-meaning',
        label: 'Physical / Academic Meaning',
        sublabel: clampText(section.formula.explanation, 40),
        x: 100,
        y: 118,
        w: 320,
        h: 60,
        tone: 'accent',
      });
      edges.push({ fromX: 260, fromY: 80, toX: 260, toY: 118 });
      explanations.push(clampText(section.formula.explanation, 90));
    }

    return {
      kindLabel: 'Formula Sketch',
      nodes,
      edges,
      explanations,
      viewBoxW: 520,
      viewBoxH: vars.length > 2 ? 258 : 196,
    };
  }

  // 2. Side-by-side Comparison sketch
  if (section.comparison_data && section.comparison_data.columns.length >= 2) {
    const cols = section.comparison_data.columns;
    const leftTitle = clampText(cols[1] || cols[0] || 'Concept A', 24);
    const rightTitle = clampText(cols[2] || cols[1] || 'Concept B', 24);
    const firstRow = section.comparison_data.rows[0] || [];
    const secondRow = section.comparison_data.rows[1] || [];

    const nodes: SketchNode[] = [
      { id: 'cmp-top', label: title, sublabel: 'Visual Contrast', x: 150, y: 14, w: 220, h: 48, tone: 'primary' },
      {
        id: 'cmp-left',
        label: leftTitle,
        sublabel: clampText(firstRow[1] || secondRow[1] || 'Primary approach', 30),
        x: 22,
        y: 96,
        w: 210,
        h: 68,
        tone: 'accent',
      },
      {
        id: 'cmp-right',
        label: rightTitle,
        sublabel: clampText(firstRow[2] || secondRow[2] || 'Contrasting approach', 30),
        x: 288,
        y: 96,
        w: 210,
        h: 68,
        tone: 'neutral',
      },
    ];
    const edges: SketchEdge[] = [
      { fromX: 220, fromY: 62, toX: 127, toY: 96 },
      { fromX: 300, fromY: 62, toX: 393, toY: 96 },
      { fromX: 232, fromY: 130, toX: 288, toY: 130, label: 'vs' },
    ];
    const explanations = [
      `Comparing ${leftTitle} against ${rightTitle} under ${title}.`,
      ...section.comparison_data.rows.slice(0, 3).map(
        (r) => `${r[0] || 'Point'}: ${clampText(r[1] || '', 36)} vs ${clampText(r[2] || '', 36)}`,
      ),
    ];
    return {
      kindLabel: 'Comparison Sketch',
      nodes,
      edges,
      explanations,
      viewBoxW: 520,
      viewBoxH: 184,
    };
  }

  // 3. Process / Workflow / Architecture / Worked Example linear/stepped sketch
  const isFlow =
    section.content_type === 'process' ||
    section.content_type === 'workflow' ||
    section.content_type === 'architecture' ||
    section.examples.length > 0;

  if (isFlow) {
    const rawSteps: Array<{ label: string; sub?: string }> = [];
    if (section.examples.length > 0) {
      const ex = section.examples[0];
      rawSteps.push({ label: 'Problem Input', sub: clampText(ex.problem, 28) });
      (ex.steps || []).slice(0, 2).forEach((s, i) => {
        rawSteps.push({ label: `Step ${i + 1}`, sub: clampText(s, 28) });
      });
      if (ex.final_answer) {
        rawSteps.push({ label: 'Result', sub: clampText(ex.final_answer, 28) });
      }
    } else {
      rawSteps.push({ label: '1. Start / Input', sub: clampText(section.subtopic || title, 28) });
      section.bullet_points.slice(0, 3).forEach((b, i) => {
        rawSteps.push({ label: `${i + 2}. ${clampText(b, 22)}`, sub: clampText(b, 32) });
      });
    }

    if (rawSteps.length < 2 && section.explanation) {
      rawSteps.push({ label: '2. Execution', sub: clampText(section.explanation, 32) });
    }

    const capped = rawSteps.slice(0, 4);
    const stepCoords =
      capped.length <= 2
        ? [
            { x: 32, y: 66 },
            { x: 278, y: 66 },
          ]
        : [
            { x: 24, y: 24 },
            { x: 280, y: 24 },
            { x: 280, y: 122 },
            { x: 24, y: 122 },
          ];

    const nodes: SketchNode[] = capped.map((st, idx) => ({
      id: `flow-${idx}`,
      label: st.label,
      sublabel: st.sub,
      x: stepCoords[idx].x,
      y: stepCoords[idx].y,
      w: 216,
      h: 64,
      tone: idx === 0 ? 'primary' : idx === capped.length - 1 ? 'accent' : 'neutral',
    }));

    const edges: SketchEdge[] = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      edges.push({
        fromX: a.x + (b.x > a.x ? a.w : b.x < a.x ? 0 : a.w / 2),
        fromY: a.y + (b.y > a.y && b.x === a.x ? a.h : a.h / 2),
        toX: b.x + (b.x > a.x ? 0 : b.x < a.x ? b.w : b.w / 2),
        toY: b.y + (b.y > a.y && b.x === a.x ? 0 : b.h / 2),
      });
    }

    const explanations = capped.map(
      (st, i) => `Step ${i + 1} (${st.label}): ${st.sub || title}`,
    );

    return {
      kindLabel: section.examples.length > 0 ? 'Example Walkthrough Sketch' : 'Step-by-Step Flow Sketch',
      nodes,
      edges,
      explanations,
      viewBoxW: 520,
      viewBoxH: capped.length > 2 ? 208 : 160,
    };
  }

  // 4. Default Concept Anatomy / Relationship Mind-Sketch
  const branches: Array<{ label: string; sub?: string }> = [];
  for (const d of section.definitions || []) {
    branches.push({ label: clampText(d.term, 24), sub: clampText(d.definition, 34) });
  }
  for (const b of section.bullet_points || []) {
    branches.push({ label: clampText(b, 26), sub: clampText(b, 34) });
  }
  if (branches.length === 0 && section.explanation) {
    const clauses = section.explanation
      .split(/[.;]+/)
      .map((c) => c.trim())
      .filter((c) => c.length > 4);
    clauses.slice(0, 3).forEach((c, idx) => {
      branches.push({ label: `Key Idea ${idx + 1}`, sub: clampText(c, 34) });
    });
  }

  const branchSlice = branches.slice(0, 4);
  const rootW = 240;
  const rootX = (520 - rootW) / 2;
  const nodes: SketchNode[] = [
    {
      id: 'concept-root',
      label: title,
      sublabel: clampText(section.subtopic || section.topic, 30),
      x: rootX,
      y: 14,
      w: rootW,
      h: 54,
      tone: 'primary',
    },
  ];
  const edges: SketchEdge[] = [];
  const explanations: string[] = [
    `Anchor concept drawn: "${title}"${section.subtopic ? ` (${section.subtopic})` : ''}.`,
  ];

  const cols = branchSlice.length <= 1 ? 1 : 2;
  branchSlice.forEach((br, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const nx = cols === 1 ? 140 : col === 0 ? 22 : 282;
    const ny = 102 + row * 74;
    nodes.push({
      id: `branch-${idx}`,
      label: br.label,
      sublabel: br.sub,
      x: nx,
      y: ny,
      w: 216,
      h: 56,
      tone: idx % 2 === 0 ? 'accent' : 'neutral',
    });
    edges.push({
      fromX: 260,
      fromY: 68,
      toX: nx + 108,
      toY: ny,
    });
    explanations.push(`${br.label}: ${br.sub || 'Connected key concept branch.'}`);
  });

  return {
    kindLabel: 'Concept Sketch & Visual Map',
    nodes,
    edges,
    explanations,
    viewBoxW: 520,
    viewBoxH: branchSlice.length > 2 ? 250 : branchSlice.length > 0 ? 180 : 96,
  };
}

export const DrawingExplanationCanvas: React.FC<DrawingExplanationCanvasProps> = ({
  section,
  active = false,
  speedCps = 16,
  projectorMode = false,
}) => {
  const plan = useMemo(() => buildSketchPlan(section), [section]);
  const totalSteps = plan.nodes.length + plan.edges.length;
  const shouldAnimate = active && !isVitest && totalSteps > 1;
  const [visibleStep, setVisibleStep] = useState<number>(shouldAnimate ? 1 : totalSteps);
  const [replayNonce, setReplayNonce] = useState(0);

  useEffect(() => {
    if (!shouldAnimate && replayNonce === 0) {
      setVisibleStep(totalSteps);
      return;
    }
    setVisibleStep(1);
  }, [section.id, totalSteps, shouldAnimate, replayNonce]);

  useEffect(() => {
    if ((!shouldAnimate && replayNonce === 0) || visibleStep >= totalSteps) return;
    const clampedCps = Math.max(10, Math.min(30, Number(speedCps || 16)));
    const delay = Math.max(180, Math.min(520, Math.round(6200 / clampedCps)));
    const timer = window.setTimeout(() => {
      setVisibleStep((s) => Math.min(totalSteps, s + 1));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [visibleStep, totalSteps, shouldAnimate, replayNonce, speedCps]);

  const isSketching = visibleStep < totalSteps;
  const activeNode = plan.nodes[Math.min(Math.max(0, visibleStep - 1), plan.nodes.length - 1)];

  return (
    <div
      data-testid="drawing-explanation-canvas"
      className="rounded-xl border border-brand-teaRose/70 bg-gradient-to-br from-white via-[#FFFDFD] to-brand-blush/35 p-3.5 flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-brand-roseGold">
          <PenTool className={`h-3.5 w-3.5 ${isSketching ? 'animate-pen-write' : ''}`} />
          <span>{plan.kindLabel}</span>
          {isSketching && (
            <span className="rounded-full bg-brand-blush px-2 py-0.5 text-[10px] font-semibold normal-case border border-brand-teaRose/60">
              Drawing step {visibleStep}/{totalSteps}…
            </span>
          )}
        </div>
        {!projectorMode && (
          <button
            type="button"
            onClick={() => {
              setReplayNonce((n) => n + 1);
              setVisibleStep(1);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose/70 bg-white px-2 py-0.5 text-[10px] font-medium text-ink-secondary hover:bg-brand-blush"
            title="Replay animated board sketch"
          >
            <RotateCcw className="h-3 w-3" />
            Replay Sketch
          </button>
        )}
      </div>

      {/* Animated Hand-Sketched SVG Board */}
      <div className="rounded-xl border border-brand-teaRose/50 bg-white p-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${plan.viewBoxW} ${plan.viewBoxH}`}
          className="w-full h-auto max-h-[260px]"
          role="img"
          aria-label={`Animated drawing explanation for ${section.title}`}
        >
          <defs>
            <marker
              id={`sketch-arrow-${section.id}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#B76E79" />
            </marker>
          </defs>

          {/* Animated connecting arrows */}
          {plan.edges.map((e, idx) => {
            const stepTrigger = idx + 2;
            const revealed = visibleStep >= stepTrigger;
            const len = Math.hypot(e.toX - e.fromX, e.toY - e.fromY) + 40;
            const midX = (e.fromX + e.toX) / 2;
            const midY = (e.fromY + e.toY) / 2 - 8;
            return (
              <g key={`edge-${idx}`}>
                <path
                  d={`M ${e.fromX} ${e.fromY} Q ${midX} ${midY} ${e.toX} ${e.toY}`}
                  fill="none"
                  stroke="#B76E79"
                  strokeWidth="2"
                  strokeDasharray={len}
                  strokeDashoffset={revealed ? 0 : len}
                  markerEnd={revealed ? `url(#sketch-arrow-${section.id})` : undefined}
                  style={{ transition: 'stroke-dashoffset 0.45s ease-out' }}
                />
                {revealed && e.label && (
                  <text
                    x={midX}
                    y={midY}
                    textAnchor="middle"
                    className="fill-brand-roseGold text-[10px] font-bold"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Animated concept nodes */}
          {plan.nodes.map((n, idx) => {
            const revealed = visibleStep >= idx + 1;
            const perimeter = 2 * (n.w + n.h);
            const fill =
              n.tone === 'primary' ? '#FFF0F5' : n.tone === 'accent' ? '#FDFBFC' : '#FFFFFF';
            const stroke = n.tone === 'primary' ? '#B76E79' : '#D9A7B0';
            return (
              <g
                key={n.id}
                style={{
                  opacity: revealed ? 1 : 0.08,
                  transition: 'opacity 0.3s ease-in-out',
                }}
              >
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx="11"
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={n.tone === 'primary' ? '2.2' : '1.6'}
                  strokeDasharray={perimeter}
                  strokeDashoffset={revealed ? 0 : perimeter}
                  style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
                />
                <text
                  x={n.x + n.w / 2}
                  y={n.y + (n.sublabel ? 23 : n.h / 2 + 4)}
                  textAnchor="middle"
                  className="fill-ink-primary text-[12px] font-bold"
                >
                  {n.label}
                </text>
                {n.sublabel && (
                  <text
                    x={n.x + n.w / 2}
                    y={n.y + 42}
                    textAnchor="middle"
                    className="fill-ink-secondary text-[10.5px]"
                  >
                    {n.sublabel}
                  </text>
                )}
              </g>
            );
          })}

          {/* Moving Pen Tip indicator during live drawing */}
          {isSketching && activeNode && (
            <g transform={`translate(${activeNode.x + activeNode.w - 14}, ${activeNode.y + 8})`}>
              <circle r="7" fill="#B76E79" opacity="0.18" />
              <path d="M 0 0 L 8 -8 L 10 -6 L 2 2 Z" fill="#B76E79" />
            </g>
          )}
        </svg>
      </div>

      {/* Explicit Drawing Explanation Strip */}
      <div className="rounded-lg border border-brand-teaRose/50 bg-brand-blush/35 px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-roseGold mb-1">
          <Sparkles className="h-3 w-3" />
          Drawing Explanation
        </div>
        <ul className="space-y-1 text-ink-secondary leading-snug">
          {plan.explanations.slice(0, Math.max(1, visibleStep)).map((line, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-roseGold" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
