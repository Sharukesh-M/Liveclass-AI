import type { BoardPage } from '@/layouts/idle/engine';
import type { CanonicalSection } from '@/types/liveclass';

export type BlackboardCompositionKind =
  | 'definition_natural'
  | 'comparison_columns'
  | 'process_horizontal'
  | 'process_vertical_stack'
  | 'formula_centered'
  | 'diagram_structural_nesting'
  | 'diagram_algorithm_trace'
  | 'diagram_visual_first'
  | 'concept_mindmap'
  | 'example_walkthrough';

export interface SectionBlackboardPlan {
  section: CanonicalSection;
  kind: BlackboardCompositionKind;
  headingVariant: 'underline' | 'double-underline' | 'pill';
  keywordsToEmphasize: string[];
  structuralLayers?: string[];
  nestingTree?: Array<{ tag: string; role: string; depth: number }>;
  processStages?: Array<{ title: string; detail: string }>;
  arrayTrace?: { cells: string[]; focusIdx: number; focusLabel: string };
}

export interface BoardCompositionPlan {
  primaryKind: BlackboardCompositionKind;
  topicHeadingVariant: 'underline' | 'double-underline' | 'pill';
  sectionPlans: SectionBlackboardPlan[];
}

function extractKeywords(section: CanonicalSection): string[] {
  const candidates = new Set<string>();
  for (const d of section.definitions || []) {
    if (d.term) candidates.add(d.term.trim());
  }
  for (const v of section.formula?.variables || []) {
    if (v.symbol) candidates.add(v.symbol.trim());
  }
  if (section.subtopic) candidates.add(section.subtopic.trim());

  // Pick a couple of capitalized multi-char domain words from title/explanation
  const domainMatches = `${section.title} ${section.explanation}`.match(/\b[A-Z]{2,6}\b/g) || [];
  for (const m of domainMatches.slice(0, 3)) {
    candidates.add(m);
  }
  return Array.from(candidates).filter((k) => k.length >= 2).slice(0, 5);
}

function detectHtmlOrTreeNesting(section: CanonicalSection): Array<{ tag: string; role: string; depth: number }> | undefined {
  const combined = `${section.title} ${section.explanation} ${(section.bullet_points || []).join(' ')} ${section.visualization?.code || ''}`;
  const hasTags = /<\/?[a-zA-Z!][a-zA-Z0-9-]*>/.test(combined) || /\b(html|document structure|doctype|head|body|nesting|dom tree)\b/i.test(combined);
  if (!hasTags) return undefined;

  const explicitTags = combined.match(/<!?[a-zA-Z][a-zA-Z0-9-]*>/g) || [];
  const lower = combined.toLowerCase();
  if (lower.includes('html') && (lower.includes('head') || lower.includes('body') || explicitTags.length >= 2)) {
    const items: Array<{ tag: string; role: string; depth: number }> = [];
    if (lower.includes('doctype')) items.push({ tag: '<!DOCTYPE html>', role: 'Document type declaration', depth: 0 });
    items.push({ tag: '<html>', role: 'Root container element', depth: 0 });
    if (lower.includes('head')) {
      items.push({ tag: '<head>', role: 'Metadata, title & styles', depth: 1 });
    }
    if (lower.includes('title')) {
      items.push({ tag: '<title>', role: 'Browser tab title', depth: 2 });
    }
    if (lower.includes('body')) {
      items.push({ tag: '<body>', role: 'Visible webpage content', depth: 1 });
    }
    for (const rawTag of explicitTags) {
      const norm = rawTag.toLowerCase();
      if (!items.some((x) => x.tag.toLowerCase() === norm) && items.length < 7) {
        items.push({ tag: rawTag, role: 'Nested HTML element', depth: 2 });
      }
    }
    if (items.length >= 3) return items;
  }
  return undefined;
}

function detectVerticalLayerStack(section: CanonicalSection): string[] | undefined {
  const text = `${section.title} ${section.topic} ${section.explanation} ${(section.bullet_points || []).join(' ')}`;
  const isLayered = /\b(osi|layers?|stack|hierarchy|levels?|tiers?|tcp\/ip)\b/i.test(text);
  if (!isLayered) return undefined;

  const bullets = (section.bullet_points || []).filter(Boolean);
  if (bullets.length >= 3) {
    return bullets.slice(0, 7);
  }
  const vizLines = (section.visualization?.code || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(flowchart|graph|digraph)/i.test(l));
  const nodeMatches = (section.visualization?.code || '').match(/\[([^\]]+)\]/g) || [];
  const extracted = nodeMatches.map((m) => m.slice(1, -1).trim()).filter(Boolean);
  if (extracted.length >= 3) return extracted.slice(0, 7);
  if (vizLines.length >= 3) return vizLines.slice(0, 7);
  return undefined;
}

function detectArrayTrace(section: CanonicalSection): { cells: string[]; focusIdx: number; focusLabel: string } | undefined {
  const ex = section.examples?.[0];
  const combined = `${ex?.problem || ''} ${(ex?.steps || []).join(' ')} ${section.explanation || ''}`;
  const m = combined.match(/\[\s*([A-Za-z0-9_.-]+(?:\s*,\s*[A-Za-z0-9_.-]+){2,7})\s*\]/);
  if (!m) return undefined;
  const cells = m[1].split(',').map((c) => c.trim()).filter(Boolean).slice(0, 7);
  if (cells.length < 3) return undefined;
  return {
    cells,
    focusIdx: Math.floor(cells.length / 2),
    focusLabel: combined.toLowerCase().includes('mid') ? 'mid' : 'pivot',
  };
}

function extractProcessStages(section: CanonicalSection): Array<{ title: string; detail: string }> {
  const stages: Array<{ title: string; detail: string }> = [];
  if (section.visualization?.code) {
    const matches = section.visualization.code.match(/\[([^\]]+)\]/g) || [];
    for (const m of matches.slice(0, 6)) {
      const label = m.slice(1, -1).replace(/["`]/g, '').trim();
      if (label && !stages.some((s) => s.title === label)) {
        stages.push({ title: label, detail: '' });
      }
    }
  }
  const bullets = section.bullet_points || [];
  if (stages.length === 0) {
    for (const b of bullets.slice(0, 5)) {
      const parts = b.split(/[:\-–]/);
      if (parts.length >= 2) {
        stages.push({ title: parts[0].trim(), detail: parts.slice(1).join(':').trim() });
      } else {
        stages.push({ title: b.trim(), detail: '' });
      }
    }
  } else {
    bullets.slice(0, stages.length).forEach((b, i) => {
      if (!stages[i].detail && b.trim() !== stages[i].title) {
        stages[i].detail = b.trim();
      }
    });
  }
  return stages;
}

/**
 * Classifies an individual lecture section's teaching style and chooses the
 * natural blackboard arrangement (no fixed cloud+flowchart boilerplate).
 */
export function classifySectionForBlackboard(section: CanonicalSection): SectionBlackboardPlan {
  const keywords = extractKeywords(section);
  const titleLower = (section.title || '').toLowerCase();
  const bodyLower = `${section.explanation || ''} ${(section.bullet_points || []).join(' ')}`.toLowerCase();

  const hasComparison = Boolean(section.comparison_data?.columns?.length && section.comparison_data?.rows?.length);
  const hasFormula = Boolean(section.formula?.latex);
  const hasExamples = (section.examples?.length || 0) > 0;
  const hasViz = Boolean(section.visualization?.code && section.visualization.is_valid !== false);
  const arrayTrace = detectArrayTrace(section);
  const nestingTree = detectHtmlOrTreeNesting(section);
  const verticalLayers = detectVerticalLayerStack(section);

  // 1. Comparison-based explanation -> Clean two-column chalk split
  if (hasComparison || section.content_type === 'comparison' || /\bvs\.?\b|\bcompare\b|\bdifference between\b/i.test(titleLower)) {
    return {
      section,
      kind: 'comparison_columns',
      headingVariant: 'double-underline',
      keywordsToEmphasize: keywords,
    };
  }

  // 2. Formula-based explanation -> Formula-centered spotlight with radiating variable notes
  if (hasFormula && (section.content_type === 'formula' || !hasExamples || (section.formula?.variables?.length || 0) > 0) && !arrayTrace) {
    return {
      section,
      kind: 'formula_centered',
      headingVariant: 'pill',
      keywordsToEmphasize: keywords,
    };
  }

  // 3. Structural nesting diagram (e.g. HTML document structure)
  if (nestingTree) {
    return {
      section,
      kind: 'diagram_structural_nesting',
      headingVariant: 'underline',
      keywordsToEmphasize: keywords,
      nestingTree,
    };
  }

  // 4. Algorithm / array trace (e.g. Binary Search)
  if (arrayTrace) {
    return {
      section,
      kind: 'diagram_algorithm_trace',
      headingVariant: 'pill',
      keywordsToEmphasize: keywords,
      arrayTrace,
    };
  }

  // 5. Vertical layered architecture / stack (e.g. OSI networking layers)
  if (verticalLayers) {
    return {
      section,
      kind: 'process_vertical_stack',
      headingVariant: 'double-underline',
      keywordsToEmphasize: keywords,
      structuralLayers: verticalLayers,
    };
  }

  // 6. Horizontal process / CPU cycle / workflow
  if (
    section.content_type === 'process' ||
    section.content_type === 'workflow' ||
    /\b(working of|pipeline|steps|cycle|fetch|decode|execute|stages)\b/i.test(`${titleLower} ${bodyLower}`)
  ) {
    return {
      section,
      kind: 'process_horizontal',
      headingVariant: 'underline',
      keywordsToEmphasize: keywords,
      processStages: extractProcessStages(section),
    };
  }

  // 7. Worked example walkthrough
  if (section.content_type === 'example' || section.content_type === 'question_answer' || (hasExamples && !hasViz)) {
    return {
      section,
      kind: 'example_walkthrough',
      headingVariant: 'underline',
      keywordsToEmphasize: keywords,
    };
  }

  // 8. Concept relationship mind-map (only when genuinely relational / multiple branches)
  if (section.content_type === 'concept_map' || (section.content_type === 'classification' && (section.bullet_points?.length || 0) >= 3)) {
    return {
      section,
      kind: 'concept_mindmap',
      headingVariant: 'pill',
      keywordsToEmphasize: keywords,
    };
  }

  // 9. Explicit architectural / structural diagram
  if (section.content_type === 'architecture' || hasViz) {
    return {
      section,
      kind: 'diagram_visual_first',
      headingVariant: 'double-underline',
      keywordsToEmphasize: keywords,
    };
  }

  // 10. Natural definition / conceptual explanation (full-width handwriting, underline + circled keywords, NO forced cloud or flowchart)
  return {
    section,
    kind: 'definition_natural',
    headingVariant: 'underline',
    keywordsToEmphasize: keywords,
  };
}

export function classifyAndComposeBlackboard(page: BoardPage): BoardCompositionPlan {
  const sectionPlans = page.sections.map(({ section }) => classifySectionForBlackboard(section));
  const primary = sectionPlans[0];
  return {
    primaryKind: primary?.kind || 'definition_natural',
    topicHeadingVariant: primary?.headingVariant || 'underline',
    sectionPlans,
  };
}
