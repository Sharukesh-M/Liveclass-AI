import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CanonicalSection } from '@/types/liveclass';

export const CHALK = {
  white: '#F4F7F2',
  pink: '#F6A6BC',
  yellow: '#FDE68A',
  blue: '#93C5FD',
  green: '#86EFAC',
  muted: '#C7D2CC',
} as const;

export const isVitestEnv =
  typeof import.meta !== 'undefined' &&
  Boolean((import.meta as unknown as { env?: Record<string, unknown> }).env?.MODE === 'test');

/**
 * Renders chalk text with subtle keyword highlights in yellow/blue chalk
 * without adding distracting noise.
 */
export const ChalkHighlightedText: React.FC<{
  text: string;
  keywords?: string[];
  className?: string;
}> = ({ text, keywords = [], className = '' }) => {
  const safe = text || '';
  const cleanedKeywords = useMemo(
    () =>
      Array.from(
        new Set(
          keywords
            .map((k) => k.trim())
            .filter((k) => k.length >= 3 && !/^(the|and|for|with|that|this|from|into)$/i.test(k)),
        ),
      ).slice(0, 6),
    [keywords],
  );

  if (!safe || cleanedKeywords.length === 0) {
    return <span className={className}>{safe}</span>;
  }

  const escaped = cleanedKeywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = safe.split(regex);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        const isKw = cleanedKeywords.some((k) => k.toLowerCase() === part.toLowerCase());
        if (!isKw) return <React.Fragment key={idx}>{part}</React.Fragment>;
        return (
          <span
            key={idx}
            style={{ color: idx % 2 === 0 ? CHALK.yellow : CHALK.blue }}
            className="underline decoration-[#F6A6BC]/60 decoration-wavy underline-offset-4"
          >
            {part}
          </span>
        );
      })}
    </span>
  );
};

/**
 * Main centered blackboard topic title with animated pink chalk oval/double-underline.
 */
export const ChalkTopicBanner: React.FC<{
  title: string;
  subjectLabel?: string;
  projectorMode?: boolean;
  revealed?: boolean;
  variant?: 'pill' | 'underline' | 'double-underline';
}> = ({ title, subjectLabel, projectorMode = false, revealed = true, variant = 'underline' }) => {
  return (
    <div className="flex flex-col items-center text-center mb-3">
      {subjectLabel && (
        <div className="text-[11px] uppercase tracking-[0.18em] text-[#93C5FD]/90 font-semibold mb-1">
          {subjectLabel}
        </div>
      )}
      <div className="relative inline-flex flex-col items-center px-6 py-1.5">
        {variant === 'pill' && (
          <svg
            viewBox="0 0 360 66"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <rect
              x="6"
              y="5"
              width="348"
              height="52"
              rx="26"
              fill="none"
              stroke={CHALK.pink}
              strokeWidth="2.6"
              strokeDasharray="820"
              strokeDashoffset={revealed ? 0 : 820}
              style={{ transition: 'stroke-dashoffset 0.7s ease-out' }}
            />
            <path
              d="M 28 61 Q 180 65 332 60"
              fill="none"
              stroke={CHALK.pink}
              strokeWidth="2"
              strokeDasharray="320"
              strokeDashoffset={revealed ? 0 : 320}
              style={{ transition: 'stroke-dashoffset 0.6s ease-out 0.15s' }}
            />
          </svg>
        )}
        <h2
          className={`chalk-handwriting font-bold tracking-wide ${
            projectorMode ? 'text-4xl sm:text-5xl' : 'text-3xl sm:text-4xl'
          }`}
          style={{ color: variant === 'pill' ? CHALK.pink : CHALK.white }}
        >
          {title}
        </h2>
        {(variant === 'underline' || variant === 'double-underline') && (
          <svg viewBox="0 0 320 12" className="w-full max-w-[320px] h-3 mt-0.5" aria-hidden="true">
            <path
              d="M 4 5 Q 160 9 316 4"
              fill="none"
              stroke={CHALK.pink}
              strokeWidth="2.4"
              strokeDasharray="320"
              strokeDashoffset={revealed ? 0 : 320}
              style={{ transition: 'stroke-dashoffset 0.65s ease-out' }}
            />
            {variant === 'double-underline' && (
              <path
                d="M 22 10 Q 160 12 298 9"
                fill="none"
                stroke={CHALK.yellow}
                strokeWidth="1.5"
                strokeDasharray="280"
                strokeDashoffset={revealed ? 0 : 280}
                style={{ transition: 'stroke-dashoffset 0.65s ease-out 0.15s' }}
              />
            )}
          </svg>
        )}
      </div>
    </div>
  );
};

/**
 * Pink chalk oval/pill section label ("Definition :", "Steps :", "Example :").
 */
export const ChalkHeadingPill: React.FC<{
  label: string;
  color?: string;
  revealed?: boolean;
  projectorMode?: boolean;
}> = ({ label, color = CHALK.pink, revealed = true, projectorMode = false }) => (
  <div className="relative inline-flex items-center px-3.5 py-0.5 mb-2">
    <svg
      viewBox="0 0 220 44"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <rect
        x="3"
        y="3"
        width="214"
        height="38"
        rx="19"
        fill="none"
        stroke={color}
        strokeWidth="2.3"
        strokeDasharray="520"
        strokeDashoffset={revealed ? 0 : 520}
        style={{ transition: 'stroke-dashoffset 0.55s ease-out' }}
      />
    </svg>
    <span
      className={`chalk-handwriting font-bold tracking-wide ${
        projectorMode ? 'text-2xl' : 'text-xl'
      }`}
      style={{ color }}
    >
      {label}
    </span>
  </div>
);

/**
 * Scalloped hand-drawn chalk cloud around key definitions or highlights ("Found !").
 */
export const ChalkCloud: React.FC<{
  children: React.ReactNode;
  strokeColor?: string;
  revealed?: boolean;
  className?: string;
}> = ({ children, strokeColor = CHALK.yellow, revealed = true, className = '' }) => {
  // Smooth continuous scalloped cloud perimeter inside 400x160 viewBox
  const cloudPath =
    'M 34 32 ' +
    'Q 54 10 82 22 Q 112 6 144 20 Q 178 4 214 20 Q 248 6 284 22 Q 320 8 352 24 ' +
    'Q 388 30 384 62 Q 398 92 380 118 Q 384 146 346 144 ' +
    'Q 312 158 276 144 Q 240 158 202 144 Q 164 158 128 144 Q 90 158 56 144 ' +
    'Q 16 146 20 114 Q 4 86 20 58 Q 14 34 34 32 Z';

  return (
    <div className={`relative px-6 py-4 ${className}`}>
      <svg
        viewBox="0 0 400 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        <path
          d={cloudPath}
          fill="rgba(253, 230, 138, 0.04)"
          stroke={strokeColor}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="1250"
          strokeDashoffset={revealed ? 0 : 1250}
          style={{ transition: 'stroke-dashoffset 0.85s ease-out' }}
        />
      </svg>
      <div className="relative z-10">{children}</div>
    </div>
  );
};

/**
 * Hand-drawn rectangular chalk frame drawn sequentially around formulas or key rules.
 */
export const ChalkBox: React.FC<{
  children: React.ReactNode;
  strokeColor?: string;
  revealed?: boolean;
  className?: string;
}> = ({ children, strokeColor = CHALK.yellow, revealed = true, className = '' }) => (
  <div className={`relative px-5 py-3 ${className}`}>
    <svg
      viewBox="0 0 360 110"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <rect
        x="4"
        y="4"
        width="352"
        height="102"
        rx="4"
        fill="rgba(255,255,255,0.03)"
        stroke={strokeColor}
        strokeWidth="2.4"
        strokeDasharray="960"
        strokeDashoffset={revealed ? 0 : 960}
        style={{ transition: 'stroke-dashoffset 0.7s ease-out' }}
      />
    </svg>
    <div className="relative z-10">{children}</div>
  </div>
);

/**
 * Hand-drawn numbered pink chalk circle + handwritten step explanation.
 */
export const ChalkNumberedStep: React.FC<{
  num: number;
  text: string;
  keywords?: string[];
  revealed?: boolean;
  projectorMode?: boolean;
}> = ({ num, text, keywords = [], revealed = true, projectorMode = false }) => (
  <li
    className="flex items-start gap-2.5 transition-opacity duration-300"
    style={{ opacity: revealed ? 1 : 0.12 }}
  >
    <span className="relative mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center">
      <svg viewBox="0 0 30 30" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <circle
          cx="15"
          cy="15"
          r="12"
          fill="none"
          stroke={CHALK.pink}
          strokeWidth="2"
          strokeDasharray="82"
          strokeDashoffset={revealed ? 0 : 82}
          style={{ transition: 'stroke-dashoffset 0.45s ease-out' }}
        />
      </svg>
      <span className="chalk-handwriting text-sm font-bold" style={{ color: CHALK.pink }}>
        {num}
      </span>
    </span>
    <ChalkHighlightedText
      text={text}
      keywords={keywords}
      className={`chalk-handwriting leading-snug text-[#F4F7F2] ${
        projectorMode ? 'text-2xl' : 'text-lg'
      }`}
    />
  </li>
);

interface ParsedGraph {
  nodes: Array<{ id: string; label: string; highlight?: boolean }>;
  edges: Array<{ from: string; to: string; label?: string }>;
  arrayCells?: string[];
  arrayFocusIdx?: number;
  arrayFocusLabel?: string;
}

function cleanLabel(raw: string): string {
  return (raw || '').replace(/["`]/g, '').replace(/\s+/g, ' ').trim();
}

function clampLabel(raw: string, maxLen = 28): string {
  const clean = cleanLabel(raw);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trim()}…`;
}

function wrapNodeLines(raw: string, maxCharsPerLine = 20): string[] {
  const clean = cleanLabel(raw);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

/**
 * Extracts structured visual elements (array diagram, flowchart boxes + arrows,
 * or branch nodes) cleanly from section content & optional Mermaid code.
 */
function parseChalkDiagramData(section: CanonicalSection): ParsedGraph {
  // 1. Check if example contains an inline array like [1, 3, 5, 7, 9]
  const ex = section.examples?.[0];
  const combinedEx = `${ex?.problem || ''} ${(ex?.steps || []).join(' ')} ${section.explanation || ''}`;
  const arrayMatch = combinedEx.match(/\[\s*([A-Za-z0-9_.-]+(?:\s*,\s*[A-Za-z0-9_.-]+){2,7})\s*\]/);
  if (arrayMatch) {
    const cells = arrayMatch[1].split(',').map((c) => c.trim()).filter(Boolean).slice(0, 7);
    if (cells.length >= 3) {
      const midIdx = Math.floor(cells.length / 2);
      return {
        nodes: [],
        edges: [],
        arrayCells: cells,
        arrayFocusIdx: midIdx,
        arrayFocusLabel: combinedEx.toLowerCase().includes('mid') ? 'mid' : 'pivot',
      };
    }
  }

  // 2. Parse Mermaid / Graphviz code cleanly into chalk boxes & arrows
  const vizCode = section.visualization?.code || '';
  if (vizCode.trim()) {
    const nodesMap = new Map<string, string>();
    const edges: Array<{ from: string; to: string; label?: string }> = [];
    const lines = vizCode.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const nodeDefRe = /([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})/g;
    const edgeRe = /([A-Za-z0-9_]+)(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?\s*(?:-->|->|---|==>)\s*(?:\|([^|]+)\|)?\s*([A-Za-z0-9_]+)(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?/g;

    for (const ln of lines) {
      if (/^(flowchart|graph|digraph|subgraph|end|%%)/i.test(ln)) continue;
      let nm: RegExpExecArray | null;
      while ((nm = nodeDefRe.exec(ln)) !== null) {
        const lbl = cleanLabel(nm[2] || nm[3] || nm[4] || nm[1]);
        if (lbl && lbl !== 'Output') {
          nodesMap.set(nm[1], lbl);
        } else if (!nodesMap.has(nm[1])) {
          nodesMap.set(nm[1], nm[1]);
        }
      }
      let em: RegExpExecArray | null;
      while ((em = edgeRe.exec(ln)) !== null) {
        const u = em[1];
        const v = em[3];
        if (!nodesMap.has(u)) nodesMap.set(u, cleanLabel(u));
        if (!nodesMap.has(v)) nodesMap.set(v, cleanLabel(v));
        edges.push({ from: u, to: v, label: em[2] ? cleanLabel(em[2]) : undefined });
      }
    }

    const nodeList = Array.from(nodesMap.entries())
      .slice(0, 6)
      .map(([id, label], idx) => ({ id, label, highlight: idx === 1 || idx === nodesMap.size - 1 }));
    const validIds = new Set(nodeList.map((n) => n.id));
    const filteredEdges = edges.filter((e) => validIds.has(e.from) && validIds.has(e.to)).slice(0, 6);
    if (nodeList.length >= 2) {
      return { nodes: nodeList, edges: filteredEdges };
    }
  }

  // 3. Deterministic fallback diagram directly from section's actual concepts/steps/variables
  const items: string[] = [];
  if (section.formula?.variables?.length) {
    items.push(cleanLabel(section.title));
    section.formula.variables.slice(0, 3).forEach((v) => items.push(cleanLabel(`${v.symbol}: ${v.meaning}`)));
  } else if (section.examples?.length) {
    items.push(cleanLabel(section.examples[0].problem));
    (section.examples[0].steps || []).slice(0, 2).forEach((st) => items.push(cleanLabel(st)));
    if (section.examples[0].final_answer) items.push(cleanLabel(section.examples[0].final_answer));
  } else if (section.bullet_points?.length) {
    items.push(cleanLabel(section.title));
    section.bullet_points.slice(0, 3).forEach((b) => items.push(cleanLabel(b)));
  } else if (section.definitions?.length) {
    section.definitions.slice(0, 3).forEach((d) => items.push(cleanLabel(d.term)));
  }

  const deduped = items.filter(Boolean).slice(0, 4);
  if (deduped.length < 2) {
    deduped.push(cleanLabel(section.subtopic || section.topic || 'Core Idea'));
  }

  const nodes = deduped.map((label, idx) => ({
    id: `n${idx}`,
    label,
    highlight: idx === deduped.length - 1,
  }));
  const edges = nodes.slice(0, -1).map((n, idx) => ({
    from: n.id,
    to: nodes[idx + 1].id,
  }));
  return { nodes, edges };
}

/**
 * Hand-drawn SVG Chalk Diagram rendered directly on the dark blackboard.
 * Draws connected chalk boxes, curved pink directional arrows, or array traces,
 * and emits its serialized SVG for PNG / PDF export.
 */
export const ChalkDiagramCanvas: React.FC<{
  section: CanonicalSection;
  revealStage: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ section, revealStage, onSvgRendered }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rawId = useId().replace(/:/g, '_');
  const graph = useMemo(() => parseChalkDiagramData(section), [section]);

  useEffect(() => {
    if (!svgRef.current || !onSvgRendered) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    onSvgRendered(section.id, serialized);
  }, [section.id, graph, onSvgRendered]);

  // Array visual sketch (like [1 | 3 | 5 | 7 | 9] with mid arrow + curved split arrows)
  if (graph.arrayCells && graph.arrayCells.length > 0) {
    const cells = graph.arrayCells;
    const focus = graph.arrayFocusIdx ?? Math.floor(cells.length / 2);
    const cellW = 58;
    const startX = Math.max(24, (440 - cells.length * cellW) / 2);
    const boxY = 58;
    const focusX = startX + focus * cellW + cellW / 2;

    return (
      <div className="my-2">
        <svg
          ref={svgRef}
          viewBox="0 0 440 164"
          className="w-full h-auto max-h-[185px]"
          role="img"
          aria-label={`Chalk visual diagram for ${section.title}`}
        >
          {/* Focus pointer label + arrow */}
          <text
            x={focusX}
            y="22"
            textAnchor="middle"
            fill={CHALK.yellow}
            fontSize="16"
            className="chalk-handwriting font-bold"
          >
            {graph.arrayFocusLabel || 'focus'}
          </text>
          <path
            d={`M ${focusX} 27 L ${focusX} 52`}
            stroke={CHALK.yellow}
            strokeWidth="2.2"
            fill="none"
            strokeDasharray="30"
            strokeDashoffset={revealStage >= 2 ? 0 : 30}
            style={{ transition: 'stroke-dashoffset 0.4s ease-out' }}
          />
          <path d={`M ${focusX - 5} 45 L ${focusX} 53 L ${focusX + 5} 45`} fill="none" stroke={CHALK.yellow} strokeWidth="2" />

          {/* Chalk Array Cells */}
          {cells.map((val, idx) => {
            const x = startX + idx * cellW;
            const isFocus = idx === focus;
            return (
              <g key={idx}>
                <rect
                  x={x}
                  y={boxY}
                  width={cellW}
                  height="42"
                  fill={isFocus ? 'rgba(253, 230, 138, 0.14)' : 'rgba(255,255,255,0.02)'}
                  stroke={isFocus ? CHALK.yellow : CHALK.white}
                  strokeWidth={isFocus ? '2.6' : '1.8'}
                  strokeDasharray="210"
                  strokeDashoffset={revealStage >= 1 ? 0 : 210}
                  style={{ transition: 'stroke-dashoffset 0.55s ease-out' }}
                />
                <text
                  x={x + cellW / 2}
                  y={boxY + 27}
                  textAnchor="middle"
                  fill={isFocus ? CHALK.yellow : CHALK.white}
                  fontSize="18"
                  className="chalk-handwriting font-bold"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* Curved pink branch arrows beneath */}
          {cells.length >= 3 && (
            <>
              <path
                d={`M ${focusX - 18} 106 Q ${(startX + focusX) / 2} 128 ${startX + 12} 112`}
                fill="none"
                stroke={CHALK.pink}
                strokeWidth="2.2"
                strokeDasharray="200"
                strokeDashoffset={revealStage >= 3 ? 0 : 200}
                style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
              />
              <path
                d={`M ${focusX + 18} 106 Q ${(startX + cells.length * cellW + focusX) / 2} 128 ${startX + cells.length * cellW - 12} 112`}
                fill="none"
                stroke={CHALK.pink}
                strokeWidth="2.2"
                strokeDasharray="200"
                strokeDashoffset={revealStage >= 3 ? 0 : 200}
                style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
              />
              <text
                x={(startX + focusX) / 2 - 10}
                y="144"
                textAnchor="middle"
                fill={CHALK.pink}
                fontSize="14"
                className="chalk-handwriting"
              >
                Left Part
              </text>
              <text
                x={(startX + cells.length * cellW + focusX) / 2 + 10}
                y="144"
                textAnchor="middle"
                fill={CHALK.pink}
                fontSize="14"
                className="chalk-handwriting"
              >
                Right Part
              </text>
            </>
          )}
        </svg>
      </div>
    );
  }

  // Flowchart / Relationship Diagram (up to 6 nodes cleanly placed in 2x3 or 2x2 grid)
  const nodes = graph.nodes;
  const cols = nodes.length <= 2 ? nodes.length : 2;
  const boxW = cols === 1 ? 280 : 198;
  const nodeLines = nodes.map((n) => wrapNodeLines(n.label, cols === 1 ? 28 : 20));
  const maxLines = Math.max(1, ...nodeLines.map((ls) => ls.length));
  const boxH = Math.max(52, 20 + maxLines * 17);
  const rowStep = boxH + 30;
  const posMap = new Map<string, { x: number; y: number }>();

  nodes.forEach((n, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    // Snake left-to-right then right-to-left on row 2 for clean natural flow
    const visualCol = row % 2 === 1 && cols === 2 ? 1 - col : col;
    const x = cols === 1 ? 88 : visualCol === 0 ? 16 : 242;
    const y = 16 + row * rowStep;
    posMap.set(n.id, { x, y });
  });

  const rowsCount = Math.max(1, Math.ceil(nodes.length / cols));
  const svgH = Math.max(100, rowsCount * rowStep + 14);

  return (
    <div className="my-1">
      <svg
        ref={svgRef}
        viewBox={`0 0 456 ${svgH}`}
        className="w-full h-auto max-h-[250px]"
        role="img"
        aria-label={`Chalk flowchart for ${section.title}`}
      >
        <defs>
          <marker
            id={`chalk-arr-${rawId}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill={CHALK.pink} />
          </marker>
        </defs>

        {/* Curved chalk connecting arrows */}
        {graph.edges.map((e, idx) => {
          const p1 = posMap.get(e.from);
          const p2 = posMap.get(e.to);
          if (!p1 || !p2) return null;
          const sameRow = Math.abs(p1.y - p2.y) < 10;
          let x1 = p1.x + boxW / 2;
          let y1 = p1.y + boxH;
          let x2 = p2.x + boxW / 2;
          let y2 = p2.y;
          if (sameRow && p2.x > p1.x) {
            x1 = p1.x + boxW;
            y1 = p1.y + boxH / 2;
            x2 = p2.x;
            y2 = p2.y + boxH / 2;
          } else if (sameRow && p2.x < p1.x) {
            x1 = p1.x;
            y1 = p1.y + boxH / 2;
            x2 = p2.x + boxW;
            y2 = p2.y + boxH / 2;
          }
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2 - (sameRow ? 10 : 0);
          const revealed = revealStage >= idx + 2;
          const len = Math.hypot(x2 - x1, y2 - y1) + 40;
          return (
            <g key={`ce-${idx}`}>
              <path
                d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
                fill="none"
                stroke={CHALK.pink}
                strokeWidth="2.2"
                strokeDasharray={len}
                strokeDashoffset={revealed ? 0 : len}
                markerEnd={revealed ? `url(#chalk-arr-${rawId})` : undefined}
                style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
              />
              {revealed && e.label && (
                <text
                  x={midX}
                  y={midY - 3}
                  textAnchor="middle"
                  fill={CHALK.blue}
                  fontSize="12.5"
                  className="chalk-handwriting font-semibold"
                >
                  {e.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Hand-drawn chalk nodes */}
        {nodes.map((n, idx) => {
          const p = posMap.get(n.id);
          if (!p) return null;
          const revealed = revealStage >= idx + 1;
          const stroke = n.highlight ? CHALK.yellow : idx === 0 ? CHALK.pink : CHALK.white;
          const perim = 2 * (boxW + boxH);
          return (
            <g key={n.id} style={{ opacity: revealed ? 1 : 0.1, transition: 'opacity 0.3s' }}>
              <rect
                x={p.x}
                y={p.y}
                width={boxW}
                height={boxH}
                rx="9"
                fill={n.highlight ? 'rgba(253, 230, 138, 0.08)' : 'rgba(255,255,255,0.03)'}
                stroke={stroke}
                strokeWidth={n.highlight ? '2.4' : '1.9'}
                strokeDasharray={perim}
                strokeDashoffset={revealed ? 0 : perim}
                style={{ transition: 'stroke-dashoffset 0.55s ease-out' }}
              />
              <text
                x={p.x + boxW / 2}
                y={p.y + boxH / 2 - ((nodeLines[idx]?.length || 1) - 1) * 8 + 4}
                textAnchor="middle"
                fill={n.highlight ? CHALK.yellow : CHALK.white}
                fontSize="14.5"
                className="chalk-handwriting font-bold"
              >
                {(nodeLines[idx] || [n.label]).map((line, lIdx) => (
                  <tspan key={lIdx} x={p.x + boxW / 2} dy={lIdx === 0 ? 0 : 17}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * Simple hand-drawn underlined subheading (natural teacher writing without heavy pill frames).
 */
export const ChalkUnderlinedLabel: React.FC<{
  label: string;
  color?: string;
  underlineColor?: string;
  revealed?: boolean;
  projectorMode?: boolean;
}> = ({
  label,
  color = CHALK.pink,
  underlineColor = CHALK.pink,
  revealed = true,
  projectorMode = false,
}) => (
  <div className="inline-flex flex-col mb-1.5">
    <span
      className={`chalk-handwriting font-bold tracking-wide ${
        projectorMode ? 'text-2xl' : 'text-xl'
      }`}
      style={{ color }}
    >
      {label}
    </span>
    <svg viewBox="0 0 180 8" className="w-full h-2" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M 2 4 Q 90 7 178 3"
        fill="none"
        stroke={underlineColor}
        strokeWidth="2"
        strokeDasharray="185"
        strokeDashoffset={revealed ? 0 : 185}
        style={{ transition: 'stroke-dashoffset 0.45s ease-out' }}
      />
    </svg>
  </div>
);

/**
 * Circled keyword chalk highlight used selectively on key terms/values.
 */
export const ChalkCircledTerm: React.FC<{
  children: React.ReactNode;
  color?: string;
  revealed?: boolean;
}> = ({ children, color = CHALK.yellow, revealed = true }) => (
  <span className="relative inline-block px-2.5 py-0.5 mx-0.5">
    <svg
      viewBox="0 0 140 44"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <ellipse
        cx="70"
        cy="22"
        rx="66"
        ry="18"
        fill="none"
        stroke={color}
        strokeWidth="2.1"
        strokeDasharray="320"
        strokeDashoffset={revealed ? 0 : 320}
        style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
      />
    </svg>
    <span className="relative z-10 font-bold" style={{ color }}>
      {children}
    </span>
  </span>
);

/**
 * Horizontal left-to-right chalk sequence (e.g., CPU: Fetch -> Decode -> Execute).
 */
export const ChalkHorizontalSequence: React.FC<{
  sectionId: string;
  title: string;
  stages: Array<{ title: string; detail: string }>;
  revealStage: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ sectionId, title, stages, revealStage, onSvgRendered }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rawId = useId().replace(/:/g, '_');
  const capped = stages.slice(0, 5);

  useEffect(() => {
    if (!svgRef.current || !onSvgRendered) return;
    onSvgRendered(sectionId, new XMLSerializer().serializeToString(svgRef.current));
  }, [sectionId, capped, onSvgRendered]);

  if (capped.length === 0) return null;
  const colW = Math.max(120, Math.floor(660 / capped.length));
  const totalW = capped.length * colW + 20;

  return (
    <div className="my-2">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${totalW} 150`}
        className="w-full h-auto max-h-[190px]"
        role="img"
        aria-label={`Horizontal process sequence for ${title}`}
      >
        <defs>
          <marker id={`hseq-arr-${rawId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={CHALK.pink} />
          </marker>
        </defs>
        {capped.map((st, idx) => {
          const x = 16 + idx * colW;
          const bw = colW - 34;
          const revealed = revealStage >= idx + 1;
          const titleLines = wrapNodeLines(st.title, 16);
          const detailLines = st.detail ? wrapNodeLines(st.detail, 20).slice(0, 2) : [];
          const boxH = Math.max(48, 16 + titleLines.length * 16);
          return (
            <g key={idx} style={{ opacity: revealed ? 1 : 0.12, transition: 'opacity 0.35s' }}>
              <circle cx={x + 14} cy="20" r="12" fill="none" stroke={CHALK.pink} strokeWidth="2" />
              <text x={x + 14} y="25" textAnchor="middle" fill={CHALK.pink} fontSize="13" className="chalk-handwriting font-bold">
                {idx + 1}
              </text>
              <rect
                x={x}
                y="40"
                width={bw}
                height={boxH}
                rx="8"
                fill="rgba(255,255,255,0.03)"
                stroke={idx === 0 ? CHALK.yellow : CHALK.white}
                strokeWidth="2"
                strokeDasharray={2 * (bw + boxH)}
                strokeDashoffset={revealed ? 0 : 2 * (bw + boxH)}
                style={{ transition: 'stroke-dashoffset 0.45s ease-out' }}
              />
              <text
                x={x + bw / 2}
                y={40 + boxH / 2 - (titleLines.length - 1) * 8 + 4}
                textAnchor="middle"
                fill={idx === 0 ? CHALK.yellow : CHALK.white}
                fontSize="14.5"
                className="chalk-handwriting font-bold"
              >
                {titleLines.map((line, lIdx) => (
                  <tspan key={lIdx} x={x + bw / 2} dy={lIdx === 0 ? 0 : 16}>
                    {line}
                  </tspan>
                ))}
              </text>
              {detailLines.length > 0 && (
                <text x={x + bw / 2} y={40 + boxH + 18} textAnchor="middle" fill={CHALK.blue} fontSize="12.5" className="chalk-handwriting">
                  {detailLines.map((line, dIdx) => (
                    <tspan key={dIdx} x={x + bw / 2} dy={dIdx === 0 ? 0 : 14}>
                      {line}
                    </tspan>
                  ))}
                </text>
              )}
              {idx < capped.length - 1 && (
                <path
                  d={`M ${x + bw + 4} ${40 + boxH / 2} L ${x + colW - 4} ${40 + boxH / 2}`}
                  stroke={CHALK.pink}
                  strokeWidth="2.2"
                  markerEnd={revealed ? `url(#hseq-arr-${rawId})` : undefined}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * Vertical layered stack diagram (e.g., OSI 7 networking layers).
 */
export const ChalkVerticalLayerStack: React.FC<{
  sectionId: string;
  title: string;
  layers: string[];
  revealStage: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ sectionId, title, layers, revealStage, onSvgRendered }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rawId = useId().replace(/:/g, '_');
  const capped = layers.slice(0, 7);

  useEffect(() => {
    if (!svgRef.current || !onSvgRendered) return;
    onSvgRendered(sectionId, new XMLSerializer().serializeToString(svgRef.current));
  }, [sectionId, capped, onSvgRendered]);

  if (capped.length === 0) return null;
  const rowH = 44;
  const svgH = capped.length * rowH + 20;

  return (
    <div className="my-1">
      <svg
        ref={svgRef}
        viewBox={`0 0 600 ${svgH}`}
        className="w-full h-auto max-h-[340px]"
        role="img"
        aria-label={`Layered stack diagram for ${title}`}
      >
        <defs>
          <marker id={`vstack-arr-${rawId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={CHALK.pink} />
          </marker>
        </defs>
        {capped.map((raw, idx) => {
          const y = 10 + idx * rowH;
          const parts = raw.split(/[:\-–]/);
          const layerName = clampLabel(parts[0] || raw, 26);
          const role = parts.length > 1 ? clampLabel(parts.slice(1).join(':'), 42) : '';
          const revealed = revealStage >= Math.min(6, 1 + Math.floor(idx / 2));
          const stroke = idx === 0 ? CHALK.pink : idx === capped.length - 1 ? CHALK.yellow : CHALK.blue;
          return (
            <g key={idx} style={{ opacity: revealed ? 1 : 0.14, transition: 'opacity 0.35s' }}>
              <rect
                x="24"
                y={y}
                width="240"
                height="32"
                rx="6"
                fill="rgba(255,255,255,0.03)"
                stroke={stroke}
                strokeWidth="1.9"
              />
              <text x="144" y={y + 21} textAnchor="middle" fill={CHALK.white} fontSize="15" className="chalk-handwriting font-bold">
                {layerName}
              </text>
              {role && (
                <>
                  <path d={`M 268 ${y + 16} L 298 ${y + 16}`} stroke={CHALK.yellow} strokeWidth="1.6" />
                  <text x="306" y={y + 21} fill={CHALK.yellow} fontSize="14" className="chalk-handwriting">
                    {role}
                  </text>
                </>
              )}
              {idx < capped.length - 1 && (
                <path
                  d={`M 144 ${y + 32} L 144 ${y + rowH}`}
                  stroke={CHALK.pink}
                  strokeWidth="1.8"
                  markerEnd={`url(#vstack-arr-${rawId})`}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * Nested structural diagram (e.g., HTML document tags nesting with side annotations).
 */
export const ChalkHtmlNestingDiagram: React.FC<{
  sectionId: string;
  title: string;
  items: Array<{ tag: string; role: string; depth: number }>;
  revealStage: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ sectionId, title, items, revealStage, onSvgRendered }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rawId = useId().replace(/:/g, '_');
  const capped = items.slice(0, 7);

  useEffect(() => {
    if (!svgRef.current || !onSvgRendered) return;
    onSvgRendered(sectionId, new XMLSerializer().serializeToString(svgRef.current));
  }, [sectionId, capped, onSvgRendered]);

  if (capped.length === 0) return null;
  const rowH = 42;
  const svgH = capped.length * rowH + 22;

  return (
    <div className="my-1">
      <svg
        ref={svgRef}
        viewBox={`0 0 600 ${svgH}`}
        className="w-full h-auto max-h-[320px]"
        role="img"
        aria-label={`Nested structure diagram for ${title}`}
      >
        <defs>
          <marker id={`nest-arr-${rawId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={CHALK.pink} />
          </marker>
        </defs>
        {capped.map((item, idx) => {
          const x = 22 + item.depth * 32;
          const y = 12 + idx * rowH;
          const w = 156;
          const revealed = revealStage >= Math.min(6, idx + 1);
          const stroke = item.depth === 0 ? CHALK.pink : item.depth === 1 ? CHALK.yellow : CHALK.blue;
          return (
            <g key={idx} style={{ opacity: revealed ? 1 : 0.14, transition: 'opacity 0.35s' }}>
              {item.depth > 0 && (
                <path
                  d={`M ${x - 18} ${y - 12} L ${x - 18} ${y + 15} L ${x} ${y + 15}`}
                  fill="none"
                  stroke={CHALK.muted}
                  strokeWidth="1.5"
                />
              )}
              <rect
                x={x}
                y={y}
                width={w}
                height="30"
                rx="14"
                fill="rgba(255,255,255,0.03)"
                stroke={stroke}
                strokeWidth="2"
              />
              <text x={x + w / 2} y={y + 20} textAnchor="middle" fill={stroke} fontSize="15" className="chalk-handwriting font-bold">
                {item.tag}
              </text>
              <path
                d={`M ${x + w + 8} ${y + 15} Q ${x + w + 32} ${y + 10} ${Math.max(x + w + 54, 290)} ${y + 15}`}
                fill="none"
                stroke={CHALK.pink}
                strokeWidth="1.7"
                markerEnd={`url(#nest-arr-${rawId})`}
              />
              <text
                x={Math.max(x + w + 62, 298)}
                y={y + 20}
                fill={CHALK.white}
                fontSize="15"
                className="chalk-handwriting"
              >
                {clampLabel(item.role, 36)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * Radial mind-map diagram used ONLY for genuine multi-relationship concept explanations.
 */
export const ChalkMindMapDiagram: React.FC<{
  section: CanonicalSection;
  revealStage: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({ section, revealStage, onSvgRendered }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rawId = useId().replace(/:/g, '_');
  const branches = useMemo(() => {
    const raw = [
      ...(section.definitions || []).map((d) => d.term),
      ...(section.bullet_points || []),
    ].filter(Boolean);
    return raw.slice(0, 6).map((b) => cleanLabel(b));
  }, [section]);

  useEffect(() => {
    if (!svgRef.current || !onSvgRendered) return;
    onSvgRendered(section.id, new XMLSerializer().serializeToString(svgRef.current));
  }, [section.id, branches, onSvgRendered]);

  const cx = 300;
  const cy = 125;
  const coords = [
    { x: 92, y: 42 },
    { x: 508, y: 42 },
    { x: 80, y: 125 },
    { x: 520, y: 125 },
    { x: 108, y: 208 },
    { x: 492, y: 208 },
  ];

  return (
    <div className="my-1">
      <svg
        ref={svgRef}
        viewBox="0 0 600 250"
        className="w-full h-auto max-h-[280px]"
        role="img"
        aria-label={`Concept relationship mind map for ${section.title}`}
      >
        <defs>
          <marker id={`mm-arr-${rawId}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill={CHALK.pink} />
          </marker>
        </defs>
        {branches.map((lbl, idx) => {
          const p = coords[idx];
          const revealed = revealStage >= idx + 2;
          const bLines = wrapNodeLines(lbl, 18).slice(0, 2);
          const bHeight = bLines.length > 1 ? 46 : 36;
          return (
            <g key={idx} style={{ opacity: revealed ? 1 : 0.14, transition: 'opacity 0.35s' }}>
              <path
                d={`M ${cx} ${cy} Q ${(cx + p.x) / 2} ${(cy + p.y) / 2 - 14} ${p.x} ${p.y}`}
                fill="none"
                stroke={CHALK.pink}
                strokeWidth="1.9"
                markerEnd={`url(#mm-arr-${rawId})`}
              />
              <rect x={p.x - 84} y={p.y - bHeight / 2} width="168" height={bHeight} rx="12" fill="#182420" stroke={CHALK.blue} strokeWidth="1.8" />
              <text x={p.x} y={p.y + (bLines.length > 1 ? -4 : 5)} textAnchor="middle" fill={CHALK.white} fontSize="13.5" className="chalk-handwriting font-bold">
                {bLines.map((line, lIdx) => (
                  <tspan key={lIdx} x={p.x} dy={lIdx === 0 ? 0 : 16}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
        <ellipse cx={cx} cy={cy} rx="98" ry="32" fill="#141F1B" stroke={CHALK.yellow} strokeWidth="2.6" />
        <text x={cx} y={cy + (wrapNodeLines(section.title, 18).length > 1 ? -2 : 6)} textAnchor="middle" fill={CHALK.yellow} fontSize="16" className="chalk-handwriting font-bold">
          {wrapNodeLines(section.title, 18).slice(0, 2).map((line, lIdx) => (
            <tspan key={lIdx} x={cx} dy={lIdx === 0 ? 0 : 18}>
              {line}
            </tspan>
          ))}
        </text>
      </svg>
    </div>
  );
};
