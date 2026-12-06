import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { composeBoardPages, decideSectionLayout } from '@/layouts/idle/engine';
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
    expect(screen.getByText('Mutex vs Semaphore')).toBeInTheDocument();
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
    expect(screen.queryByText(/API Key/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Settings/i)).not.toBeInTheDocument();
  });
});
