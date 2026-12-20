import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { applyVisualBudget, composeBoardPages, decideSectionLayout } from '@/layouts/idle/engine';
import { IDLEBoardComposer } from '@/layouts/idle/IDLEBoardComposer';
import { FormulaRenderer } from '@/components/visuals/FormulaRenderer';
import { ProjectorView } from '@/projector/ProjectorView';
import type { CanonicalLectureDocument, CanonicalSection } from '@/types/liveclass';

const baseSection = (overrides: Partial<CanonicalSection>): CanonicalSection => ({
  id: 'sec-1',
  order_index: 0,
  topic: 'Operating Systems',
  subtopic: 'Deadlocks',
  title: 'Sample Title',
  content_type: 'explanation',
  priority: 7,
  explanation: 'Core academic explanation.',
  definitions: [],
  bullet_points: ['Point A', 'Point B'],
  examples: [],
  formula: null,
  visualization: null,
  comparison_data: null,
  references: [],
  source_type: 'hybrid',
  confidence: 0.9,
  timestamp: 10,
  layout_hint: 'auto',
  ...overrides,
});

describe('Intelligent Dynamic Layout Engine (IDLE)', () => {
  it('selects DefinitionLayout and side-by-side split on wide displays when example exists', () => {
    const sec = baseSection({
      content_type: 'definition',
      definitions: [{ term: 'Deadlock', definition: 'Circular waiting for resources.' }],
      examples: [{ problem: 'Two processes holding each other locks', steps: [], final_answer: 'Deadlock' }],
    });
    const wide = decideSectionLayout(sec, 1366);
    expect(wide.template).toBe('DefinitionLayout');
    expect(wide.splitDirection).toBe('side-by-side');

    const narrow = decideSectionLayout(sec, 720);
    expect(narrow.splitDirection).toBe('stacked');
  });

  it('paginates dense content across boards without overlapping', () => {
    const sections = [1, 2, 3, 4].map((i) =>
      baseSection({
        id: `s-${i}`,
        title: `Process Step ${i}`,
        content_type: 'process',
        visualization: {
          engine: 'mermaid',
          diagram_type: 'flowchart',
          title: 'Flow',
          code: 'flowchart LR\nA-->B',
          is_valid: true,
        },
      }),
    );
    const pages = composeBoardPages(sections, 1280);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0].sections.length).toBeGreaterThanOrEqual(1);
  });

  it('renders KaTeX formula and comparison tables inside IDLEBoardComposer', () => {
    const doc: CanonicalLectureDocument = {
      session_id: 'sess-1',
      metadata: {
        title: 'Synchronization Lecture',
        institution_name: 'National Institute',
        department: 'CSE',
        class_year: 'Year 3',
        subject_name: 'Operating Systems',
        subject_code: 'CS301',
        unit_title: 'Unit 2',
        chapter: 'Ch 6',
        teacher_name: 'Dr. Rao',
        lecture_date: '2026-12-06',
        start_time: '09:00',
        end_time: '',
        actual_duration_sec: 600,
        language: 'en',
        status: 'live',
      },
      topics_covered: ['Mutual Exclusion'],
      references: [],
      sections: [
        baseSection({
          id: 'cmp-1',
          topic: 'Mutual Exclusion',
          title: 'Mutex vs Semaphore',
          content_type: 'comparison',
          comparison_data: {
            columns: ['Property', 'Mutex', 'Semaphore'],
            rows: [['Ownership', 'Single thread', 'Signaling counter']],
          },
        }),
      ],
    };

    render(<IDLEBoardComposer document={doc} />);
    expect(screen.getByRole('heading', { name: 'Mutex vs Semaphore' })).toBeInTheDocument();
    expect(screen.getByText('Single thread')).toBeInTheDocument();

    render(
      <FormulaRenderer
        formula={{
          latex: 'E = mc^2',
          explanation: 'Mass-energy equivalence',
          variables: [{ symbol: 'c', meaning: 'Speed of light' }],
          derivation_steps: [],
        }}
      />,
    );
    expect(screen.getByText('Mass-energy equivalence')).toBeInTheDocument();
    expect(screen.getByText('Speed of light')).toBeInTheDocument();
  });

  it('keeps ProjectorView isolated from API keys, settings, and debug controls', () => {
    render(<ProjectorView />);
    expect(screen.getByText(/Smart Digital Board/i)).toBeInTheDocument();
    expect(screen.getByTestId('clean-projector-view')).toBeInTheDocument();
    expect(screen.queryByText(/API Key/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Settings/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Node ID/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pending/i)).not.toBeInTheDocument();
  });

  it('enforces Visual Budget and teacher approval filtering on Projector mode', () => {
    const sections = [1, 2, 3, 4].map((i) =>
      baseSection({
        id: `b-${i}`,
        title: `Concept Card ${i}`,
        approval_status: i === 4 ? 'pending_review' : 'approved',
      }),
    );

    const budget = applyVisualBudget(sections, 2);
    expect(budget.visible).toHaveLength(2);
    expect(budget.collapsedEarlier).toHaveLength(2);
    expect(budget.visible[1].title).toBe('Concept Card 4');

    const doc: CanonicalLectureDocument = {
      session_id: 'sess-proj',
      metadata: {
        title: 'NLP Lecture',
        institution_name: 'Institute',
        department: 'CSE',
        class_year: 'Year 4',
        subject_name: 'NLP',
        subject_code: 'CS410',
        unit_title: 'Unit 1',
        chapter: 'Ch 1',
        teacher_name: 'Dr. Sen',
        lecture_date: '2026-12-17',
        start_time: '10:00',
        end_time: '',
        actual_duration_sec: 300,
        language: 'en',
        status: 'live',
        require_teacher_approval: true,
        visual_budget_max_cards: 2,
      },
      topics_covered: ['Tokenization'],
      references: [],
      sections,
      concept_graph: {
        subject_id: 'sub-1',
        total_concepts: 2,
        counts: { pending: 1, partial: 0, covered: 1 },
        coverage_pct: 50,
        nodes: [
          {
            id: 'c-1',
            subject_id: 'sub-1',
            title: 'Tokenization',
            subtopic: 'Unit 1',
            description: 'Splits text into tokens',
            keywords: ['token'],
            textbook_source: 'Jurafsky',
            textbook_page: 12,
            coverage_state: 'covered',
            confidence_score: 0.9,
            is_teacher_confirmed: true,
            evidence_count: 2,
            evidence_timestamps: [],
            previous_year_questions: [],
            ai_practice_questions: [],
            order_index: 0,
          },
          {
            id: 'c-2',
            subject_id: 'sub-1',
            title: 'Lemmatization',
            subtopic: 'Unit 1',
            description: 'Morphological base form',
            keywords: ['lemma'],
            textbook_source: 'Jurafsky',
            textbook_page: 18,
            coverage_state: 'pending',
            confidence_score: 0.0,
            is_teacher_confirmed: false,
            evidence_count: 0,
            evidence_timestamps: [],
            previous_year_questions: [],
            ai_practice_questions: [],
            order_index: 1,
          },
        ],
        edges: [
          {
            id: 'e-1',
            source_concept_id: 'c-1',
            target_concept_id: 'c-2',
            relationship_label: 'precedes',
            source_kind: 'textbook',
            confidence: 0.85,
            approval_status: 'approved',
          },
        ],
      },
    };

    render(<IDLEBoardComposer document={doc} projectorMode />);
    // Pending-review card 4 must be withheld when require_teacher_approval is true
    expect(screen.queryByText('Concept Card 4')).not.toBeInTheDocument();
    // Internal concept graph nodes and node metadata must remain hidden in Clean Projector Mode
    expect(screen.queryByText(/50% Covered/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Lemmatization')).not.toBeInTheDocument();
    expect(screen.getByTestId('teacher-blackboard-scene')).toBeInTheDocument();
  });

  it('switches across multiple boards via Prev, Next, and direct tabs without snapping back', () => {
    const nlpDoc: CanonicalLectureDocument = {
      session_id: 'sess-nlp',
      metadata: {
        title: 'NLP Masterclass',
        institution_name: 'National Institute',
        department: 'CSE',
        class_year: 'Year 4',
        subject_name: 'NLP',
        subject_code: 'CS410',
        unit_title: 'Unit 1',
        chapter: 'Ch 1',
        teacher_name: 'Dr. Sen',
        lecture_date: '2026-12-17',
        start_time: '09:00',
        end_time: '',
        actual_duration_sec: 420,
        language: 'en',
        status: 'live',
      },
      topics_covered: ['Definition of NLP', 'NLP Architecture', 'NLP Applications', 'NLP Techniques'],
      references: [],
      sections: [
        baseSection({
          id: 'nlp-1',
          topic: 'Definition of NLP',
          title: 'What is NLP?',
          content_type: 'definition',
          definitions: [{ term: 'NLP', definition: 'Computational analysis of human language.' }],
        }),
        baseSection({
          id: 'nlp-2',
          topic: 'NLP Architecture',
          title: 'Transformer Pipeline',
          content_type: 'architecture',
          explanation: 'Self-attention encoder decoder stack.',
        }),
        baseSection({
          id: 'nlp-3',
          topic: 'NLP Applications',
          title: 'Real-World Uses',
          content_type: 'explanation',
          explanation: 'Machine translation, summarization, and QA systems.',
        }),
        baseSection({
          id: 'nlp-4',
          topic: 'NLP Techniques',
          title: 'Tokenization & Stemming',
          content_type: 'process',
          explanation: 'Breaking text into normalized subwords.',
        }),
      ],
    };

    const { rerender } = render(<IDLEBoardComposer document={nlpDoc} />);

    // Defaults cleanly to latest Board 4
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 4 / 4');
    expect(screen.getByRole('heading', { name: 'Tokenization & Stemming' })).toBeInTheDocument();

    // Clicking Previous moves to Board 3 and stays there (does not snap back!)
    fireEvent.click(screen.getByRole('button', { name: /previous board/i }));
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 3 / 4');
    expect(screen.getByRole('heading', { name: 'Real-World Uses' })).toBeInTheDocument();

    // Direct tab jump to Board 1
    fireEvent.click(screen.getByRole('tab', { name: /1\.\s*What is NLP\?/i }));
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 1 / 4');
    expect(screen.getByRole('heading', { name: 'What is NLP?' })).toBeInTheDocument();

    // Next moves to Board 2
    fireEvent.click(screen.getByRole('button', { name: /next board/i }));
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 2 / 4');
    expect(screen.getByRole('heading', { name: 'Transformer Pipeline' })).toBeInTheDocument();

    // Single board case disables Previous & Next without duplicating boards
    const singleDoc = { ...nlpDoc, sections: [nlpDoc.sections[0]] };
    rerender(<IDLEBoardComposer document={singleDoc} />);
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 1 / 1');
    expect(screen.getByRole('button', { name: /previous board/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /next board/i })).toBeDisabled();
  });

  it('synchronizes controlled board switches cleanly for Teacher + Projector views', () => {
    const onBoardChange = vi.fn();
    const doc: CanonicalLectureDocument = {
      session_id: 'sess-sync',
      metadata: {
        title: 'Sync Lecture',
        institution_name: 'Inst',
        department: 'CSE',
        class_year: 'Year 3',
        subject_name: 'AI',
        subject_code: 'CS305',
        unit_title: 'Unit 1',
        chapter: 'Ch 1',
        teacher_name: 'Dr. Rao',
        lecture_date: '2026-12-17',
        start_time: '10:00',
        end_time: '',
        actual_duration_sec: 200,
        language: 'en',
        status: 'live',
      },
      topics_covered: ['Topic One', 'Topic Two'],
      references: [],
      sections: [
        baseSection({ id: 's1', topic: 'Topic One', title: 'First Concept' }),
        baseSection({ id: 's2', topic: 'Topic Two', title: 'Second Concept' }),
      ],
    };

    render(
      <IDLEBoardComposer
        document={doc}
        projectorMode
        activeBoardIndex={0}
        onActiveBoardChange={onBoardChange}
      />,
    );
    expect(screen.getByTestId('board-position-indicator')).toHaveTextContent('Board 1 / 2');
    expect(screen.getByRole('heading', { name: 'First Concept' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /next board/i }));
    expect(onBoardChange).toHaveBeenCalledWith(1, expect.objectContaining({ pageNumber: 2, topic: 'Topic Two' }));
  });
});
