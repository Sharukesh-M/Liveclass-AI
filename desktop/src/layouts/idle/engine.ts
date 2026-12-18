import type { CanonicalSection, ContentType } from '@/types/liveclass';

export type LayoutTemplateKind =
  | 'DefinitionLayout'
  | 'ExplanationLayout'
  | 'ProcessLayout'
  | 'ArchitectureLayout'
  | 'FormulaLayout'
  | 'ComparisonLayout'
  | 'ClassificationLayout'
  | 'ExampleLayout'
  | 'ConceptMapLayout'
  | 'SummaryLayout';

export interface LayoutDecision {
  template: LayoutTemplateKind;
  splitDirection: 'side-by-side' | 'stacked';
  primarySpan: 'full' | 'left-60' | 'right-60' | 'top-center';
  complexityWeight: number;
}

export interface BoardPage {
  pageNumber: number;
  topic: string;
  sections: Array<{
    section: CanonicalSection;
    decision: LayoutDecision;
  }>;
}

const TYPE_TO_TEMPLATE: Record<ContentType, LayoutTemplateKind> = {
  definition: 'DefinitionLayout',
  explanation: 'ExplanationLayout',
  process: 'ProcessLayout',
  workflow: 'ProcessLayout',
  architecture: 'ArchitectureLayout',
  formula: 'FormulaLayout',
  comparison: 'ComparisonLayout',
  classification: 'ClassificationLayout',
  example: 'ExampleLayout',
  concept_map: 'ConceptMapLayout',
  summary: 'SummaryLayout',
  question_answer: 'ExampleLayout',
};

/**
 * Deterministic Intelligent Dynamic Layout Engine (IDLE).
 * LLM hints may inform layout_hint, but exact template, orientation,
 * sizing weights, and page breaks are strictly deterministic.
 */
export function decideSectionLayout(
  section: CanonicalSection,
  viewportWidth: number,
  manualOverride?: LayoutTemplateKind,
): LayoutDecision {
  const isWide = viewportWidth >= 1024;
  const template: LayoutTemplateKind =
    manualOverride ||
    (section.layout_hint && section.layout_hint !== 'auto' && isValidTemplate(section.layout_hint)
      ? (section.layout_hint as LayoutTemplateKind)
      : TYPE_TO_TEMPLATE[section.content_type] || 'ExplanationLayout');

  const hasDiagram = Boolean(section.visualization?.code && section.visualization.is_valid !== false);
  const hasFormula = Boolean(section.formula?.latex);
  const hasTable = Boolean(section.comparison_data?.columns?.length);

  let splitDirection: 'side-by-side' | 'stacked' = isWide && hasDiagram ? 'side-by-side' : 'stacked';
  let primarySpan: LayoutDecision['primarySpan'] = 'full';

  if (template === 'DefinitionLayout') {
    primarySpan = 'top-center';
    splitDirection = isWide && (hasDiagram || section.examples.length > 0) ? 'side-by-side' : 'stacked';
  } else if (template === 'ProcessLayout' && isWide && hasDiagram) {
    splitDirection = 'side-by-side';
    primarySpan = 'left-60';
  } else if (template === 'ArchitectureLayout') {
    splitDirection = isWide ? 'side-by-side' : 'stacked';
    primarySpan = 'right-60';
  } else if (template === 'FormulaLayout') {
    primarySpan = 'top-center';
    splitDirection = 'stacked';
  } else if (template === 'ComparisonLayout' || hasTable) {
    primarySpan = 'full';
    splitDirection = 'stacked';
  }

  // Deterministic screen-space weight (1-4) to drive non-overlapping pagination
  let weight = 1;
  if ((section.explanation?.length || 0) > 260 || section.bullet_points.length > 4) weight += 1;
  if (hasDiagram || hasTable) weight += 2;
  if (hasFormula) weight += 1;
  if (section.examples.length > 0) weight += 1;
  const complexityWeight = Math.min(4, weight);

  return {
    template,
    splitDirection,
    primarySpan,
    complexityWeight,
  };
}

function isValidTemplate(name: string): boolean {
  return Object.values(TYPE_TO_TEMPLATE).includes(name as LayoutTemplateKind);
}

/**
 * Module E Visual Budget:
 * Prevents the projector display from becoming overcrowded by prioritizing
 * the currently discussed / highest-priority sections up to `maxCards`
 * while returning collapsed earlier sections for optional teacher expansion.
 */
export function applyVisualBudget(
  sections: CanonicalSection[],
  maxCards = 3,
): { visible: CanonicalSection[]; collapsedEarlier: CanonicalSection[] } {
  if (!sections || sections.length <= maxCards) {
    return { visible: sections || [], collapsedEarlier: [] };
  }
  const splitIdx = Math.max(0, sections.length - maxCards);
  return {
    visible: sections.slice(splitIdx),
    collapsedEarlier: sections.slice(0, splitIdx),
  };
}

/**
 * Paginates sections cleanly without shrinking text or overlapping content.
 * Each page has a maximum weight capacity of 4 units.
 */
export function composeBoardPages(
  sections: CanonicalSection[],
  viewportWidth: number,
  manualOverrides: Record<string, LayoutTemplateKind> = {},
): BoardPage[] {
  if (!sections || sections.length === 0) return [];

  const pages: BoardPage[] = [];
  let currentWeight = 0;
  let currentItems: BoardPage['sections'] = [];
  let currentTopic = sections[0].topic;

  for (const sec of sections) {
    const decision = decideSectionLayout(sec, viewportWidth, manualOverrides[sec.id]);
    const topicChanged = sec.topic && currentTopic && sec.topic !== currentTopic && currentItems.length > 0;
    const pageFull = currentWeight + decision.complexityWeight > 4 && currentItems.length > 0;

    if (topicChanged || pageFull) {
      pages.push({
        pageNumber: pages.length + 1,
        topic: currentTopic,
        sections: currentItems,
      });
      currentItems = [];
      currentWeight = 0;
      currentTopic = sec.topic || currentTopic;
    }

    currentItems.push({ section: sec, decision });
    currentWeight += decision.complexityWeight;
  }

  if (currentItems.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      topic: currentTopic,
      sections: currentItems,
    });
  }

  return pages;
}
