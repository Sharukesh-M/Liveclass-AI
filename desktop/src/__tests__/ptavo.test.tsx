import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Sidebar } from '@/components/layout/Sidebar';
import { DynamicConceptGraph } from '@/components/visuals/DynamicConceptGraph';
import type { SubjectConceptGraph } from '@/types/liveclass';

describe('PTAVO Frontend Components', () => {
  it('renders 6-state DynamicConceptGraph nodes cleanly and allows focus selection', () => {
    const graph: SubjectConceptGraph = {
      subject_id: 'sub-1',
      total_concepts: 3,
      counts: { pending: 1, partial: 1, covered: 1 },
      coverage_pct: 50,
      nodes: [
        {
          id: 'n1',
          subject_id: 'sub-1',
          title: 'NLP Foundations',
          subtopic: '',
          description: 'Core NLP introduction',
          keywords: ['nlp'],
          textbook_source: 'Jurafsky',
          textbook_page: 12,
          coverage_state: 'covered',
          teaching_state: 'COMPLETED',
          confidence_score: 0.91,
          is_teacher_confirmed: true,
          evidence_count: 3,
          evidence_timestamps: [],
          previous_year_questions: [],
          ai_practice_questions: [],
          order_index: 0,
          x: 90,
          y: 70,
        },
        {
          id: 'n2',
          subject_id: 'sub-1',
          title: 'Tokenization',
          subtopic: '',
          description: 'Text segmentation',
          keywords: ['tokens'],
          textbook_source: 'Jurafsky',
          textbook_page: 18,
          coverage_state: 'partial',
          teaching_state: 'IN_PROGRESS',
          confidence_score: 0.82,
          is_teacher_confirmed: true,
          evidence_count: 1,
          evidence_timestamps: [],
          previous_year_questions: [],
          ai_practice_questions: [],
          order_index: 1,
          x: 330,
          y: 70,
        },
        {
          id: 'n3',
          subject_id: 'sub-1',
          title: 'Stemming',
          subtopic: '',
          description: '',
          keywords: [],
          textbook_source: '',
          coverage_state: 'pending',
          teaching_state: 'PENDING',
          confidence_score: 0,
          is_teacher_confirmed: false,
          evidence_count: 0,
          evidence_timestamps: [],
          previous_year_questions: [],
          ai_practice_questions: [],
          order_index: 2,
          x: 330,
          y: 182,
        },
      ],
      edges: [
        {
          id: 'e1',
          source_concept_id: 'n1',
          target_concept_id: 'n2',
          relationship_label: 'includes',
          source_kind: 'lecture',
          confidence: 0.88,
          approval_status: 'approved',
        },
      ],
    };

    const onSelect = vi.fn();
    render(<DynamicConceptGraph graph={graph} activeConceptId="n2" onSelectConcept={onSelect} />);

    expect(screen.getByText('NLP Foundations')).toBeTruthy();
    expect(screen.getByText('Tokenization')).toBeTruthy();
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('In Progress')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();

    fireEvent.click(screen.getByText('Tokenization'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe('n2');
  });

  it('renders streamlined 3-section teacher navigation sidebar', () => {
    const onNavigate = vi.fn();
    render(
      <Sidebar
        activePage="dashboard"
        onNavigate={onNavigate}
        collapsed={false}
        onToggleCollapse={() => {}}
        hasLiveSession={false}
      />,
    );

    expect(screen.getByText('1. Classroom')).toBeTruthy();
    expect(screen.getByText('2. Teaching Materials')).toBeTruthy();
    expect(screen.getByText('3. Lecture History')).toBeTruthy();

    fireEvent.click(screen.getByText('Live Classroom'));
    expect(onNavigate).toHaveBeenCalledWith('live-classroom');
  });
});
