import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BlackboardScene } from '@/components/blackboard/BlackboardScene';
import { classifySectionForBlackboard } from '@/components/blackboard/compositionEngine';
import { composeBoardPages } from '@/layouts/idle/engine';
import type { CanonicalLectureDocument, CanonicalSection } from '@/types/liveclass';

const baseMeta: CanonicalLectureDocument['metadata'] = {
  title: 'Adaptive Blackboard Test Lecture',
  institution_name: 'National Institute',
  department: 'CSE',
  class_year: 'Year 2',
  subject_name: 'Computer Science',
  subject_code: 'CS201',
  unit_title: 'Unit 1',
  chapter: 'Ch 1',
  teacher_name: 'Prof. Nair',
  lecture_date: '2026-12-19',
  start_time: '09:00',
  end_time: '',
  actual_duration_sec: 300,
  language: 'en',
  status: 'live',
};

const mkSection = (overrides: Partial<CanonicalSection>): CanonicalSection => ({
  id: 'sec-x',
  order_index: 0,
  topic: 'Topic',
  subtopic: '',
  title: 'Title',
  content_type: 'explanation',
  priority: 7,
  explanation: '',
  definitions: [],
  bullet_points: [],
  examples: [],
  formula: null,
  visualization: null,
  comparison_data: null,
  references: [],
  source_type: 'teacher_explanation',
  confidence: 0.92,
  timestamp: 10,
  layout_hint: 'auto',
  ...overrides,
});

function renderTopicBoard(sec: CanonicalSection) {
  const doc: CanonicalLectureDocument = {
    session_id: 's-adaptive',
    metadata: baseMeta,
    topics_covered: [sec.topic],
    references: [],
    sections: [sec],
  };
  const pages = composeBoardPages([sec], 1280);
  const onSvg = vi.fn();
  return render(<BlackboardScene document={doc} page={pages[0]} isLiveBoard onSvgRendered={onSvg} />);
}

describe('Adaptive Teacher-Style Blackboard Visualization Engine', () => {
  it('produces genuinely distinct blackboard compositions across all 7 required teaching scenarios', () => {
    const aiDef = mkSection({
      id: '1-ai',
      topic: 'Artificial Intelligence',
      title: 'Definition of Artificial Intelligence',
      content_type: 'definition',
      definitions: [
        {
          term: 'Artificial Intelligence',
          definition: 'Simulation of human intelligence processes by machines and computer systems.',
        },
      ],
      explanation: 'AI enables perception, reasoning, and learning from experience.',
    });

    const htmlCssCmp = mkSection({
      id: '2-cmp',
      topic: 'Web Basics',
      title: 'HTML vs CSS',
      content_type: 'comparison',
      comparison_data: {
        columns: ['Aspect', 'HTML', 'CSS'],
        rows: [
          ['Purpose', 'Defines webpage structure', 'Controls visual styling & layout'],
          ['Syntax', 'Markup tags', 'Selectors and declarations'],
        ],
      },
    });

    const cpuWorking = mkSection({
      id: '3-cpu',
      topic: 'Computer Architecture',
      title: 'Working of a CPU',
      content_type: 'process',
      explanation: 'The processor continuously executes the instruction cycle.',
      visualization: {
        engine: 'mermaid',
        diagram_type: 'flowchart',
        title: 'Instruction Cycle',
        code: 'flowchart LR\n  F[Fetch] --> D[Decode] --> E[Execute]',
        is_valid: true,
      },
      bullet_points: ['Fetch: Read instruction from memory', 'Decode: Interpret opcode', 'Execute: Perform ALU operation'],
    });

    const binarySearch = mkSection({
      id: '4-bs',
      topic: 'Binary Search',
      title: 'Binary Search Algorithm',
      content_type: 'process',
      definitions: [{ term: 'Binary Search', definition: 'Halves a sorted search space each step.' }],
      bullet_points: ['Compare middle element', 'Search left or right half'],
      examples: [
        {
          problem: 'Array: [1, 3, 5, 7, 9], Target = 7 (mid = 5)',
          steps: ['5 < 7 -> Search Right Half'],
          final_answer: 'Found !',
        },
      ],
      formula: { latex: 'O(\\log n)', explanation: 'Logarithmic time complexity', variables: [], derivation_steps: [] },
    });

    const ohmsLaw = mkSection({
      id: '5-ohm',
      topic: "Ohm's Law",
      title: "Ohm's Law and Formula",
      content_type: 'formula',
      formula: {
        latex: 'V = I \\cdot R',
        explanation: 'Voltage across a conductor is proportional to current.',
        variables: [
          { symbol: 'V', meaning: 'Voltage (Volts)' },
          { symbol: 'I', meaning: 'Current (Amperes)' },
          { symbol: 'R', meaning: 'Resistance (Ohms)' },
        ],
        derivation_steps: [],
      },
      examples: [{ problem: 'Find V if I = 2A and R = 5Ω', steps: ['V = 2 × 5'], final_answer: '10 V' }],
    });

    const htmlStructure = mkSection({
      id: '6-html',
      topic: 'HTML Document Structure',
      title: 'Structure of an HTML Document',
      content_type: 'explanation',
      explanation: 'Every HTML page nests <!DOCTYPE html>, <html>, <head>, <title>, and <body>.',
    });

    const osiLayers = mkSection({
      id: '7-osi',
      topic: 'Networking Models',
      title: 'OSI Networking Layers',
      content_type: 'architecture',
      bullet_points: [
        '7. Application: End-user protocols (HTTP, DNS)',
        '6. Presentation: Encryption & encoding',
        '5. Session: Connection state management',
        '4. Transport: Reliable segments (TCP/UDP)',
        '3. Network: IP routing & packets',
        '2. Data Link: MAC framing & switching',
        '1. Physical: Bits on wire or wireless medium',
      ],
    });

    const plans = [aiDef, htmlCssCmp, cpuWorking, binarySearch, ohmsLaw, htmlStructure, osiLayers].map((s) =>
      classifySectionForBlackboard(s),
    );
    const kinds = plans.map((p) => p.kind);

    expect(kinds).toEqual([
      'definition_natural',
      'comparison_columns',
      'process_horizontal',
      'diagram_algorithm_trace',
      'formula_centered',
      'diagram_structural_nesting',
      'process_vertical_stack',
    ]);
    // Verify 7 completely distinct composition layouts were chosen (no template repetition)
    expect(new Set(kinds).size).toBe(7);

    // 1. Definition renders naturally with circled keyword and NO flowchart
    const r1 = renderTopicBoard(aiDef);
    expect(r1.getByTestId('teacher-blackboard-scene')).toHaveAttribute('data-blackboard-layout', 'definition_natural');
    expect(r1.queryByRole('img', { name: /flowchart/i })).not.toBeInTheDocument();
    r1.unmount();

    // 2. Comparison renders clean two-column table
    const r2 = renderTopicBoard(htmlCssCmp);
    expect(r2.getByTestId('teacher-blackboard-scene')).toHaveAttribute('data-blackboard-layout', 'comparison_columns');
    expect(r2.getByText('Controls visual styling & layout')).toBeInTheDocument();
    r2.unmount();

    // 3. CPU Working renders left-to-right horizontal sequence
    const r3 = renderTopicBoard(cpuWorking);
    expect(r3.getByRole('img', { name: /Horizontal process sequence for Working of a CPU/i })).toBeInTheDocument();
    r3.unmount();

    // 4. Binary Search renders array visual trace + Found !
    const r4 = renderTopicBoard(binarySearch);
    expect(r4.getByRole('img', { name: /Chalk visual diagram for Binary Search/i })).toBeInTheDocument();
    expect(r4.getByText('Found !')).toBeInTheDocument();
    r4.unmount();

    // 5. Ohm's Law renders formula-centered layout with variable explanations
    const r5 = renderTopicBoard(ohmsLaw);
    expect(r5.getByTestId('teacher-blackboard-scene')).toHaveAttribute('data-blackboard-layout', 'formula_centered');
    expect(r5.getByText('Voltage (Volts)')).toBeInTheDocument();
    expect(r5.getByText('Result: 10 V')).toBeInTheDocument();
    r5.unmount();

    // 6. HTML structure renders nested tag tree diagram
    const r6 = renderTopicBoard(htmlStructure);
    expect(r6.getByRole('img', { name: /Nested structure diagram for Structure of an HTML Document/i })).toBeInTheDocument();
    expect(r6.getByText('<html>')).toBeInTheDocument();
    expect(r6.getByText('<body>')).toBeInTheDocument();
    r6.unmount();

    // 7. OSI Layers renders vertical stacked layers
    const r7 = renderTopicBoard(osiLayers);
    expect(r7.getByRole('img', { name: /Layered stack diagram for OSI Networking Layers/i })).toBeInTheDocument();
    expect(r7.getByText('7. Application')).toBeInTheDocument();
    expect(r7.getByText('1. Physical')).toBeInTheDocument();
    r7.unmount();
  });
});
