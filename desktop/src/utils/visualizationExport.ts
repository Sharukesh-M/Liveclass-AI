import mermaid from 'mermaid';
import { instance as vizInstance } from '@viz-js/viz';
import { classifySectionForBlackboard } from '@/components/blackboard/compositionEngine';
import { svgMarkupToPngDataUrl } from '@/components/visuals/DiagramRenderer';
import type { BoardPage } from '@/layouts/idle/engine';
import type { CanonicalLectureDocument, CanonicalSection } from '@/types/liveclass';

let mermaidExportReady = false;
function ensureMermaidExportInit() {
  if (mermaidExportReady) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    flowchart: { htmlLabels: false, useMaxWidth: true },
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
  mermaidExportReady = true;
}

export async function renderSectionDiagramSvg(section: CanonicalSection): Promise<string | null> {
  const viz = section.visualization;
  if (!viz?.code?.trim()) return null;
  try {
    if (viz.engine === 'graphviz') {
      const instance = await vizInstance();
      const svgEl = instance.renderSVGElement(viz.code.trim());
      return new XMLSerializer().serializeToString(svgEl);
    }
    ensureMermaidExportInit();
    await mermaid.parse(viz.code.trim());
    const { svg } = await mermaid.render(`mmd_exp_${section.id}_${Date.now()}`, viz.code.trim());
    return svg;
  } catch {
    return null;
  }
}

export async function collectDiagramPngsForDocument(
  doc: CanonicalLectureDocument,
  cachedSvgs: Record<string, string> = {},
): Promise<Record<string, string>> {
  const pngs: Record<string, string> = {};
  for (const sec of doc.sections || []) {
    let svg = cachedSvgs[sec.id];
    if (!svg && sec.visualization?.code) {
      svg = (await renderSectionDiagramSvg(sec)) || '';
    }
    if (svg) {
      const dataUrl = await svgMarkupToPngDataUrl(svg);
      if (dataUrl) pngs[sec.id] = dataUrl;
    }
  }
  return pngs;
}

function sanitizeFileSlug(value: string): string {
  return (
    (value || 'visualization')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 72) || 'visualization'
  );
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = (text || '').split(/\r?\n/);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const words = p.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export interface RenderedBoardPng {
  boardNumber: number;
  title: string;
  topic: string;
  dataUrl: string;
  blob: Blob;
  filename: string;
}

/**
 * Renders a single visualization board to a crisp high-resolution PNG (1600px wide,
 * dynamically expanding vertically so rich diagrams, tables, formulas, and notes never clip).
 */
export async function renderBoardToPng(
  doc: CanonicalLectureDocument,
  board: BoardPage,
  totalBoards: number,
  diagramPngs: Record<string, string> = {},
): Promise<RenderedBoardPng> {
  const width = 1600;
  const padX = 64;
  const contentW = width - padX * 2;

  const tempCanvas = document.createElement('canvas');
  const mctx = tempCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('2D canvas context unavailable for PNG export.');
  }

  // Preload diagram bitmap images for every section on this board
  const loadedDiagrams = new Map<string, HTMLImageElement>();
  for (const { section } of board.sections) {
    const pngUrl = diagramPngs[section.id];
    if (pngUrl) {
      const img = await loadImage(pngUrl);
      if (img) loadedDiagrams.set(section.id, img);
    }
  }

  // Pass 1: Compute required vertical height accurately so zero content is clipped
  let yCursor = 164;
  for (const { section, decision } of board.sections) {
    const plan = classifySectionForBlackboard(section);
    yCursor += 56;
    const diagImg = loadedDiagrams.get(section.id);
    const hasSideDiag = Boolean(diagImg && decision.splitDirection === 'side-by-side');
    const textColW = hasSideDiag ? Math.floor(contentW * 0.56) - 44 : contentW - 48;

    let textH = 0;
    if (plan.kind === 'process_horizontal' && !diagImg) {
      textH += 170;
    } else if (plan.kind === 'process_vertical_stack' && !diagImg) {
      textH += Math.max(120, (plan.structuralLayers?.length || 3) * 58 + 30);
    } else if (plan.kind === 'diagram_structural_nesting' && !diagImg) {
      textH += Math.max(120, (plan.nestingTree?.length || 3) * 54 + 40);
    }

    if (section.definitions?.length) {
      mctx.font = '400 20px Inter, system-ui, sans-serif';
      for (const d of section.definitions) {
        const lines = wrapTextLines(mctx, `${d.term}: ${d.definition}`, textColW - 24);
        textH += 24 + lines.length * 28 + 16;
      }
    }
    if (section.explanation) {
      mctx.font = '400 21px Inter, system-ui, sans-serif';
      const lines = wrapTextLines(mctx, section.explanation, textColW);
      textH += lines.length * 30 + 16;
    }
    if (section.bullet_points?.length && plan.kind !== 'process_vertical_stack') {
      mctx.font = '400 20px Inter, system-ui, sans-serif';
      for (const pt of section.bullet_points) {
        const lines = wrapTextLines(mctx, pt, textColW - 26);
        textH += lines.length * 28 + 8;
      }
      textH += 8;
    }
    if (section.formula?.latex) {
      textH += 80 + (section.formula.explanation ? 34 : 0) + (section.formula.variables?.length || 0) * 28;
    }
    if (section.examples?.length) {
      mctx.font = '400 19px Inter, system-ui, sans-serif';
      for (const ex of section.examples) {
        const probLines = wrapTextLines(mctx, ex.problem, textColW - 28);
        textH += 44 + probLines.length * 26 + (ex.steps?.length || 0) * 26 + (ex.final_answer ? 36 : 0);
      }
    }
    if (section.comparison_data?.columns?.length) {
      textH += 56 + (section.comparison_data.rows?.length || 0) * 44;
    }

    let diagH = 0;
    if (diagImg) {
      const targetDiagW = hasSideDiag ? Math.floor(contentW * 0.42) : Math.min(contentW - 48, 1180);
      const scale = targetDiagW / Math.max(1, diagImg.naturalWidth || 800);
      diagH = Math.min(540, Math.round((diagImg.naturalHeight || 450) * scale)) + 44;
    }

    const bodyH = hasSideDiag ? Math.max(textH, diagH) : textH + diagH;
    yCursor += Math.max(140, bodyH) + 56;
  }

  const height = Math.max(900, yCursor + 64);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable.');

  // Dark slate-green classroom blackboard backdrop
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#1D2C27');
  grad.addColorStop(1, '#15201C');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle metallic frame inset
  ctx.strokeStyle = '#757D79';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(3, 3, width - 6, height - 6, 4);
  ctx.stroke();

  // Top pink-chalk masthead bar
  const subj = doc.metadata.subject_code
    ? `${doc.metadata.subject_code} · ${doc.metadata.subject_name}`
    : doc.metadata.subject_name || 'LIVECLASS AI';
  ctx.font = '700 18px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#93C5FD';
  ctx.fillText(subj.toUpperCase(), padX, 52);

  ctx.font = '700 34px Manrope, Inter, system-ui, sans-serif';
  ctx.fillStyle = '#F6A6BC';
  ctx.fillText(board.topic, padX, 96);

  // Right board indicator badge
  const badgeText = `Board ${board.pageNumber} of ${totalBoards}`;
  ctx.font = '600 18px Inter, system-ui, sans-serif';
  const bw = ctx.measureText(badgeText).width + 36;
  drawRoundedRect(ctx, width - padX - bw, 44, bw, 42, 12, '#141F1B', '#F6A6BC');
  ctx.fillStyle = '#FDE68A';
  ctx.fillText(badgeText, width - padX - bw + 18, 71);

  ctx.strokeStyle = '#F6A6BC';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, 122);
  ctx.lineTo(width - padX, 122);
  ctx.stroke();

  // Pass 2: Draw each section adaptively matching the live Teacher Blackboard
  let y = 148;
  for (const { section, decision } of board.sections) {
    const plan = classifySectionForBlackboard(section);
    const diagImg = loadedDiagrams.get(section.id);
    const hasSideDiag = Boolean(diagImg && decision.splitDirection === 'side-by-side');
    const innerPad = 24;
    const textColW = hasSideDiag ? Math.floor(contentW * 0.56) - innerPad * 2 : contentW - innerPad * 2;
    const tx = padX + innerPad;

    // Pre-calculate this section height cleanly
    let cardContentH = 56;
    if (plan.kind === 'process_horizontal' && !diagImg) cardContentH += 170;
    if (plan.kind === 'process_vertical_stack' && !diagImg) cardContentH += Math.max(120, (plan.structuralLayers?.length || 3) * 58 + 30);
    if (plan.kind === 'diagram_structural_nesting' && !diagImg) cardContentH += Math.max(120, (plan.nestingTree?.length || 3) * 54 + 40);
    if (section.definitions?.length) {
      ctx.font = '400 20px Inter, system-ui, sans-serif';
      for (const d of section.definitions) {
        cardContentH += 26 + wrapTextLines(ctx, `${d.term}: ${d.definition}`, textColW - 24).length * 28 + 14;
      }
    }
    if (section.explanation) {
      ctx.font = '400 21px Inter, system-ui, sans-serif';
      cardContentH += wrapTextLines(ctx, section.explanation, textColW).length * 30 + 14;
    }
    if (section.bullet_points?.length && plan.kind !== 'process_vertical_stack') {
      ctx.font = '400 20px Inter, system-ui, sans-serif';
      for (const pt of section.bullet_points) {
        cardContentH += wrapTextLines(ctx, pt, textColW - 26).length * 28 + 8;
      }
      cardContentH += 8;
    }
    if (section.formula?.latex) {
      cardContentH += 80 + (section.formula.explanation ? 30 : 0) + (section.formula.variables?.length || 0) * 26;
    }
    if (section.examples?.length) {
      ctx.font = '400 19px Inter, system-ui, sans-serif';
      for (const ex of section.examples) {
        cardContentH +=
          44 +
          wrapTextLines(ctx, ex.problem, textColW - 28).length * 26 +
          (ex.steps?.length || 0) * 26 +
          (ex.final_answer ? 34 : 0);
      }
    }
    if (section.comparison_data?.columns?.length) {
      cardContentH += 56 + (section.comparison_data.rows?.length || 0) * 44;
    }

    let diagDrawW = 0;
    let diagDrawH = 0;
    if (diagImg) {
      diagDrawW = hasSideDiag ? Math.floor(contentW * 0.42) - 24 : Math.min(contentW - innerPad * 2, 1180);
      const scale = diagDrawW / Math.max(1, diagImg.naturalWidth || 800);
      diagDrawH = Math.min(540, Math.round((diagImg.naturalHeight || 450) * scale));
      diagDrawW = Math.round((diagImg.naturalWidth || 800) * (diagDrawH / Math.max(1, diagImg.naturalHeight || 450)));
    }

    const totalBodyH = hasSideDiag ? Math.max(cardContentH - 56, diagDrawH + 40) : cardContentH - 56 + (diagImg ? diagDrawH + 48 : 0);
    const cardH = Math.max(160, 68 + totalBodyH + innerPad);

    // Draw natural underlined chalk section title (no repetitive rounded boxes around every board)
    ctx.font = '700 26px Caveat, Manrope, Inter, sans-serif';
    ctx.fillStyle = '#93C5FD';
    ctx.fillText(section.title || board.topic, tx, y + 36);
    const titleW = Math.min(textColW, ctx.measureText(section.title || board.topic).width + 14);
    ctx.strokeStyle = '#F6A6BC';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx, y + 46);
    ctx.lineTo(tx + titleW, y + 46);
    ctx.stroke();

    let cy = y + 72;

    // Adaptive fallback chalk vector diagrams when DOM SVG snapshot wasn't cached
    if (!diagImg && plan.kind === 'process_horizontal' && (plan.processStages?.length || 0) > 0) {
      const stages = (plan.processStages || []).slice(0, 5);
      const stepW = Math.floor(textColW / stages.length);
      const bw = Math.max(120, stepW - 36);
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      const stageLayouts = stages.map((st, idx) => {
        const titleLines = wrapTextLines(ctx, `${idx + 1}. ${st.title}`, bw - 18).slice(0, 3);
        ctx.font = '400 14px Inter, system-ui, sans-serif';
        const detailLines = st.detail ? wrapTextLines(ctx, st.detail, bw).slice(0, 3) : [];
        ctx.font = '700 16px Inter, system-ui, sans-serif';
        return { st, titleLines, detailLines };
      });
      const maxTitleLines = Math.max(1, ...stageLayouts.map((s) => s.titleLines.length));
      const maxDetailLines = Math.max(0, ...stageLayouts.map((s) => s.detailLines.length));
      const boxH = Math.max(58, 20 + maxTitleLines * 20);

      stageLayouts.forEach(({ titleLines, detailLines }, idx) => {
        const sx = tx + idx * stepW;
        drawRoundedRect(ctx, sx, cy + 12, bw, boxH, 10, '#182420', idx === 0 ? '#FDE68A' : '#F4F7F2');
        ctx.font = '700 16px Inter, system-ui, sans-serif';
        ctx.fillStyle = idx === 0 ? '#FDE68A' : '#F4F7F2';
        titleLines.forEach((line, lIdx) => {
          ctx.fillText(line, sx + 10, cy + 36 + lIdx * 20);
        });
        if (detailLines.length > 0) {
          ctx.font = '400 14px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#93C5FD';
          detailLines.forEach((line, dIdx) => {
            ctx.fillText(line, sx + 4, cy + boxH + 34 + dIdx * 18);
          });
        }
        if (idx < stages.length - 1) {
          const arrowY = cy + 12 + boxH / 2;
          ctx.strokeStyle = '#F6A6BC';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(sx + bw + 4, arrowY);
          ctx.lineTo(sx + stepW - 6, arrowY);
          ctx.stroke();
        }
      });
      cy += boxH + 38 + maxDetailLines * 18;
    } else if (!diagImg && plan.kind === 'process_vertical_stack' && (plan.structuralLayers?.length || 0) > 0) {
      const layers = (plan.structuralLayers || []).slice(0, 7);
      layers.forEach((raw, idx) => {
        const parts = raw.split(/[:\-–]/);
        const lname = (parts[0] || raw).trim().slice(0, 28);
        const lrole = parts.length > 1 ? parts.slice(1).join(':').trim().slice(0, 48) : '';
        drawRoundedRect(ctx, tx, cy, 320, 38, 8, '#182420', idx === 0 ? '#F6A6BC' : '#93C5FD');
        ctx.font = '700 17px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#F4F7F2';
        ctx.fillText(lname, tx + 14, cy + 25);
        if (lrole) {
          ctx.strokeStyle = '#FDE68A';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(tx + 328, cy + 19);
          ctx.lineTo(tx + 360, cy + 19);
          ctx.stroke();
          ctx.font = '400 16px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#FDE68A';
          ctx.fillText(lrole, tx + 368, cy + 25);
        }
        cy += 52;
      });
      cy += 12;
    } else if (!diagImg && plan.kind === 'diagram_structural_nesting' && (plan.nestingTree?.length || 0) > 0) {
      const items = (plan.nestingTree || []).slice(0, 7);
      items.forEach((it) => {
        const nx = tx + it.depth * 36;
        drawRoundedRect(ctx, nx, cy, 190, 36, 16, '#182420', it.depth === 0 ? '#F6A6BC' : '#FDE68A');
        ctx.font = '700 17px monospace';
        ctx.fillStyle = it.depth === 0 ? '#F6A6BC' : '#FDE68A';
        ctx.fillText(it.tag, nx + 16, cy + 23);
        ctx.strokeStyle = '#F6A6BC';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(nx + 196, cy + 18);
        ctx.lineTo(tx + 310, cy + 18);
        ctx.stroke();
        ctx.font = '400 17px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#F4F7F2';
        ctx.fillText(it.role, tx + 320, cy + 23);
        cy += 50;
      });
      cy += 12;
    }

    // Definitions (circled term pill + natural chalk text for definition_natural; highlight frame for traces)
    if (section.definitions?.length) {
      for (const d of section.definitions) {
        ctx.font = '400 20px Inter, system-ui, sans-serif';
        const dLines = wrapTextLines(ctx, `${d.term}: ${d.definition}`, textColW - 24);
        if (plan.kind === 'definition_natural') {
          ctx.font = '700 19px Inter, system-ui, sans-serif';
          const tw = Math.min(textColW - 20, ctx.measureText(d.term).width + 26);
          drawRoundedRect(ctx, tx, cy, tw, 34, 16, '#141F1B', '#FDE68A');
          ctx.fillStyle = '#FDE68A';
          ctx.fillText(d.term, tx + 13, cy + 23);
          ctx.font = '400 21px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#F4F7F2';
          let dy = cy + 44;
          for (const ln of wrapTextLines(ctx, d.definition, textColW - 10)) {
            ctx.fillText(ln, tx + 6, dy);
            dy += 28;
          }
          cy = dy + 10;
        } else {
          const boxH = 26 + dLines.length * 28;
          drawRoundedRect(ctx, tx, cy, textColW, boxH, 12, '#141F1B', '#FDE68A');
          ctx.font = '700 18px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#FDE68A';
          ctx.fillText(d.term, tx + 14, cy + 24);
          ctx.font = '400 19px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#F4F7F2';
          dLines.forEach((ln, li) => {
            ctx.fillText(ln, tx + 14, cy + 48 + li * 26);
          });
          cy += boxH + 12;
        }
      }
    }

    // Explanation
    if (section.explanation) {
      ctx.font = '400 21px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#F4F7F2';
      const lines = wrapTextLines(ctx, section.explanation, textColW);
      lines.forEach((ln) => {
        ctx.fillText(ln, tx, cy + 20);
        cy += 30;
      });
      cy += 8;
    }

    // Bullet Points
    if (section.bullet_points?.length && plan.kind !== 'process_vertical_stack') {
      ctx.font = '400 20px Inter, system-ui, sans-serif';
      for (const pt of section.bullet_points) {
        const lines = wrapTextLines(ctx, pt, textColW - 26);
        ctx.fillStyle = '#F6A6BC';
        ctx.beginPath();
        ctx.arc(tx + 8, cy + 13, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#F4F7F2';
        lines.forEach((ln) => {
          ctx.fillText(ln, tx + 24, cy + 19);
          cy += 28;
        });
        cy += 6;
      }
    }

    // Formula Block (centered spotlight when formula_centered)
    if (section.formula?.latex) {
      const fh = 68 + (section.formula.explanation ? 30 : 0) + (section.formula.variables?.length || 0) * 24;
      drawRoundedRect(ctx, tx, cy, textColW, fh, 12, '#141F1B', '#FDE68A');
      ctx.font = '700 24px monospace';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(section.formula.latex, tx + 18, cy + 38);
      let fy = cy + 64;
      if (section.formula.explanation) {
        ctx.font = '400 17px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#C7D2CC';
        ctx.fillText(section.formula.explanation.slice(0, 110), tx + 18, fy);
        fy += 28;
      }
      for (const v of section.formula.variables || []) {
        ctx.font = '600 16px monospace';
        ctx.fillStyle = '#93C5FD';
        ctx.fillText(`${v.symbol} -> ${v.meaning}`, tx + 18, fy);
        fy += 24;
      }
      cy += fh + 12;
    }

    // Comparison Columns (clean chalk dividers, zero boxed cards)
    if (section.comparison_data?.columns?.length) {
      const cols = section.comparison_data.columns;
      const rows = section.comparison_data.rows || [];
      const colW = Math.floor(textColW / cols.length);
      ctx.font = '700 19px Inter, system-ui, sans-serif';
      cols.forEach((col, ci) => {
        ctx.fillStyle = ci === 0 ? '#F6A6BC' : ci === 1 ? '#FDE68A' : '#93C5FD';
        ctx.fillText(String(col).slice(0, 28), tx + ci * colW + 12, cy + 26);
      });
      ctx.strokeStyle = '#F6A6BC';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx, cy + 38);
      ctx.lineTo(tx + textColW, cy + 38);
      ctx.stroke();
      cy += 44;
      rows.forEach((row) => {
        ctx.font = '400 17px Inter, system-ui, sans-serif';
        row.forEach((cell, ci) => {
          ctx.fillStyle = ci === 0 ? '#F6A6BC' : '#F4F7F2';
          ctx.fillText(String(cell).slice(0, 34), tx + ci * colW + 12, cy + 24);
          if (ci < cols.length - 1) {
            ctx.strokeStyle = '#5E6D67';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(tx + (ci + 1) * colW, cy - 2);
            ctx.lineTo(tx + (ci + 1) * colW, cy + 36);
            ctx.stroke();
          }
        });
        cy += 38;
      });
      cy += 12;
    }

    // Worked Examples
    if (section.examples?.length) {
      for (const ex of section.examples) {
        const probLines = wrapTextLines(ctx, ex.problem, textColW - 28);
        const exH = 38 + probLines.length * 26 + (ex.steps?.length || 0) * 26 + (ex.final_answer ? 34 : 0);
        ctx.font = '700 16px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#F6A6BC';
        ctx.fillText('Example:', tx + 4, cy + 22);
        ctx.font = '600 18px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#F4F7F2';
        let ey = cy + 48;
        probLines.forEach((ln) => {
          ctx.fillText(ln, tx + 10, ey);
          ey += 26;
        });
        ctx.font = '400 17px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#C7D2CC';
        (ex.steps || []).forEach((st, si) => {
          ctx.fillText(`${si + 1}. ${st.slice(0, 95)}`, tx + 14, ey);
          ey += 25;
        });
        if (ex.final_answer) {
          ctx.font = '700 18px Inter, system-ui, sans-serif';
          ctx.fillStyle = '#FDE68A';
          ctx.fillText(`Result: ${ex.final_answer}`, tx + 10, ey + 6);
        }
        cy += exH + 12;
      }
    }

    // Embedded Live Chalk SVG Diagram Bitmap (preserving exact blackboard drawing)
    if (diagImg) {
      const dx = hasSideDiag ? padX + Math.floor(contentW * 0.56) : padX + innerPad;
      const dy = hasSideDiag ? y + 66 : cy + 4;
      const boxW = hasSideDiag ? Math.floor(contentW * 0.42) : contentW - innerPad * 2;
      ctx.drawImage(diagImg, dx + Math.max(8, (boxW - diagDrawW) / 2), dy + 12, diagDrawW, diagDrawH);
    }

    y += cardH + 20;
  }

  // Footer
  ctx.font = '400 15px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#C7D2CC';
  ctx.fillText(`${doc.metadata.title} · LIVECLASS AI Teacher Blackboard`, padX, height - 24);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png');
  });

  const boardTitle = board.sections[0]?.section?.title || board.topic;
  const filename = `${sanitizeFileSlug(doc.metadata.title)}_Board_${board.pageNumber}_${sanitizeFileSlug(boardTitle)}.png`;

  return {
    boardNumber: board.pageNumber,
    title: boardTitle,
    topic: board.topic,
    dataUrl,
    blob,
    filename,
  };
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadUrlFile(url: string, filename: string): Promise<void> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    downloadBlobFile(blob, filename);
  } catch {
    window.open(url, '_blank');
  }
}
