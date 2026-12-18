import React, { useEffect, useId, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { instance as vizInstance } from '@viz-js/viz';
import type { VisualizationBlock } from '@/types/liveclass';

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
}

export const DiagramRenderer: React.FC<DiagramRendererProps> = ({
  visualization,
  contentId,
  onSvgRendered,
  className = '',
}) => {
  const rawId = useId().replace(/:/g, '_');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [renderError, setRenderError] = useState<string>('');
  const containerRef = useRef<HTMLDivElement>(null);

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
      className={`rounded-xl border border-brand-teaRose/70 bg-white p-4 flex flex-col items-center justify-center overflow-auto ${className}`}
    >
      {visualization.title && (
        <div className="w-full text-xs font-semibold uppercase tracking-wider text-brand-roseGold mb-2">
          {visualization.title}
        </div>
      )}
      {svgMarkup ? (
        <div
          ref={containerRef}
          className="w-full flex justify-center [&>svg]:max-w-full [&>svg]:h-auto"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
      ) : (
        <div className="py-8 text-xs text-ink-muted">Rendering diagram...</div>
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
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
