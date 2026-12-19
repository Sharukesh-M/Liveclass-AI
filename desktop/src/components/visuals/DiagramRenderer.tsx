import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PenTool, RotateCcw, Sparkles } from 'lucide-react';
import mermaid from 'mermaid';
import { instance as vizInstance } from '@viz-js/viz';
import type { VisualizationBlock } from '@/types/liveclass';

const isVitest =
  typeof import.meta !== 'undefined' &&
  Boolean((import.meta as unknown as { env?: Record<string, unknown> }).env?.MODE === 'test');

let mermaidInitialized = false;
function ensureMermaidInit() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    flowchart: {
      htmlLabels: false,
      useMaxWidth: true,
    },
    themeVariables: {
      primaryColor: '#FFF0F5',
      primaryBorderColor: '#B76E79',
      primaryTextColor: '#1E232F',
      lineColor: '#B76E79',
      secondaryColor: '#F4C2C2',
      tertiaryColor: '#FDFBFC',
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '14px',
    },
  });
  mermaidInitialized = true;
}

interface DiagramRendererProps {
  visualization: VisualizationBlock;
  contentId?: string;
  onSvgRendered?: (contentId: string, svgString: string) => void;
  className?: string;
  animateDrawing?: boolean;
  explanationHint?: string;
}

function deriveDiagramExplanation(code: string, title?: string, hint?: string): string[] {
  const lines = (code || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const steps: string[] = [];
  if (title) steps.push(`Visual Overview: ${title}`);

  // Extract concise node/edge transitions from Mermaid or Graphviz lines
  const edgePattern = /([A-Za-z0-9_]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?\s*(?:-->|->|---|==>)\s*(?:\|([^|]+)\|)?\s*([A-Za-z0-9_]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/;
  const labels = new Map<string, string>();
  const defPattern = /([A-Za-z0-9_]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})/g;
  for (const l of lines) {
    let m: RegExpExecArray | null;
    while ((m = defPattern.exec(l)) !== null) {
      const id = m[1];
      const lbl = (m[2] || m[3] || m[4] || id).replace(/["']/g, '').trim();
      if (lbl) labels.set(id, lbl);
    }
  }
  for (const l of lines) {
    const em = edgePattern.exec(l);
    if (em && steps.length < 5) {
      const fromLbl = (em[2] || em[3] || em[4] || labels.get(em[1]) || em[1]).replace(/["']/g, '').trim();
      const via = em[5] ? ` (${em[5].trim()})` : '';
      const toLbl = (em[7] || em[8] || em[9] || labels.get(em[6]) || em[6]).replace(/["']/g, '').trim();
      steps.push(`${fromLbl}${via} → ${toLbl}`);
    }
  }
  if (steps.length <= 1 && hint) {
    steps.push(hint.length > 140 ? `${hint.slice(0, 137).trim()}…` : hint);
  }
  return steps;
}

export const DiagramRenderer: React.FC<DiagramRendererProps> = ({
  visualization,
  contentId,
  onSvgRendered,
  className = '',
  animateDrawing = false,
  explanationHint,
}) => {
  const rawId = useId().replace(/:/g, '_');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [renderError, setRenderError] = useState<string>('');
  const [drawingInProgress, setDrawingInProgress] = useState<boolean>(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const explanationSteps = useMemo(
    () => deriveDiagramExplanation(visualization.code, visualization.title, explanationHint),
    [visualization.code, visualization.title, explanationHint],
  );

  useEffect(() => {
    let cancelled = false;

    async function renderDiagram() {
      setRenderError('');
      const code = (visualization.code || '').trim();
      if (!code) {
        setSvgMarkup('');
        return;
      }

      try {
        if (visualization.engine === 'graphviz') {
          const viz = await vizInstance();
          const svgEl = viz.renderSVGElement(code);
          svgEl.style.maxWidth = '100%';
          svgEl.style.height = 'auto';
          const serialized = new XMLSerializer().serializeToString(svgEl);
          if (!cancelled) {
            setSvgMarkup(serialized);
            if (contentId && onSvgRendered) onSvgRendered(contentId, serialized);
          }
        } else {
          ensureMermaidInit();
          await mermaid.parse(code);
          const { svg } = await mermaid.render(`mmd_${rawId}_${Date.now()}`, code);
          if (!cancelled) {
            setSvgMarkup(svg);
            if (contentId && onSvgRendered) onSvgRendered(contentId, svg);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Diagram syntax validation failed.');
          setSvgMarkup('');
        }
      }
    }

    renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [visualization.code, visualization.engine, rawId, contentId, onSvgRendered]);

  useEffect(() => {
    if (!svgMarkup || (!animateDrawing && replayNonce === 0) || isVitest) {
      setDrawingInProgress(false);
      return;
    }
    const host = containerRef.current;
    if (!host) return;
    const svg = host.querySelector('svg');
    if (!svg) return;

    const elements = Array.from(
      svg.querySelectorAll('g.node, g.edgePath, g.edgeLabel, g.cluster, path, rect, circle, polygon'),
    ) as SVGElement[];
    if (elements.length === 0) return;

    setDrawingInProgress(true);
    elements.forEach((el, idx) => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.35s ease-out';
      el.style.transitionDelay = `${Math.min(1800, idx * 45)}ms`;
    });

    const raf = window.requestAnimationFrame(() => {
      elements.forEach((el) => {
        el.style.opacity = '1';
      });
    });
    const doneTimer = window.setTimeout(
      () => setDrawingInProgress(false),
      Math.min(2200, elements.length * 45 + 400),
    );

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(doneTimer);
    };
  }, [svgMarkup, animateDrawing, replayNonce]);

  if (renderError) {
    return (
      <div className="rounded-xl border border-brand-teaRose bg-brand-blush/50 p-4 text-xs text-ink-secondary">
        <div className="font-semibold text-brand-roseGold mb-1">
          Diagram Preview Unavailable ({visualization.engine})
        </div>
        <p className="text-ink-muted">{renderError}</p>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border border-brand-teaRose/70 bg-white p-4 flex flex-col items-center justify-center overflow-auto gap-3 ${className}`}
    >
      <div className="w-full flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-roseGold">
          <PenTool className={`h-3.5 w-3.5 ${drawingInProgress ? 'animate-pen-write' : ''}`} />
          <span>{visualization.title || 'Visual Diagram'}</span>
          {drawingInProgress && (
            <span className="rounded-full bg-brand-blush px-2 py-0.5 text-[10px] font-semibold normal-case border border-brand-teaRose/60">
              Drawing diagram…
            </span>
          )}
        </div>
        {svgMarkup && !isVitest && (
          <button
            type="button"
            onClick={() => setReplayNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-brand-teaRose/70 bg-white px-2 py-0.5 text-[10px] font-medium text-ink-secondary hover:bg-brand-blush"
          >
            <RotateCcw className="h-3 w-3" />
            Replay
          </button>
        )}
      </div>
      {svgMarkup ? (
        <div
          ref={containerRef}
          className="w-full flex justify-center [&>svg]:max-w-full [&>svg]:h-auto"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
      ) : (
        <div className="py-8 text-xs text-ink-muted">Rendering diagram...</div>
      )}
      {explanationSteps.length > 0 && (
        <div className="w-full rounded-lg border border-brand-teaRose/50 bg-brand-blush/35 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-brand-roseGold mb-1">
            <Sparkles className="h-3 w-3" />
            Drawing Explanation
          </div>
          <ul className="space-y-0.5 text-ink-secondary leading-snug">
            {explanationSteps.map((step, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-roseGold" />
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export async function svgMarkupToPngDataUrl(svgMarkup: string): Promise<string | null> {
  if (!svgMarkup) return null;
  try {
    const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    await Promise.race([
      new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Failed to load SVG into Image'));
        img.src = url;
      }),
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('SVG conversion timeout')), 1500),
      ),
    ]);
    const w = Math.max(400, img.naturalWidth || 800);
    const h = Math.max(240, img.naturalHeight || 450);
    const canvas = document.createElement('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      return null;
    }
    const isChalkSvg = svgMarkup.includes('chalk-handwriting') || svgMarkup.includes('#F4F7F2');
    ctx.fillStyle = isChalkSvg ? '#1B2823' : '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
