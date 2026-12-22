import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Sidebar } from '@/components/layout/Sidebar';
import { LivePenWriter } from '@/components/visuals/LivePenWriter';
import { DrawingExplanationCanvas } from '@/components/visuals/DrawingExplanationCanvas';
import { BlackboardScene } from '@/components/blackboard/BlackboardScene';
import { DynamicConceptGraph } from '@/components/visuals/DynamicConceptGraph';
import { composeBoardPages } from '@/layouts/idle/engine';
import type { CanonicalLectureDocument, CanonicalSection, SubjectConceptGraph } from '@/types/liveclass';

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

    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('My Classes')).toBeTruthy();
    expect(screen.getByText('Syllabus Progress')).toBeTruthy();
    expect(screen.getByText('Lecture History')).toBeTruthy();
    expect(screen.getByText('Question Bank')).toBeTruthy();
    expect(screen.getByText('Documents')).toBeTruthy();
    expect(screen.getByText('Settings')).toBeTruthy();

    fireEvent.click(screen.getByText('Live Classroom'));
    expect(onNavigate).toHaveBeenCalledWith('live-classroom');
  });

  it('packs small related concepts onto one board and renders LivePenWriter handwritten strokes', () => {
    const mkSec = (id: string, topic: string, title: string): CanonicalSection => ({
      id,
      order_index: 0,
      topic,
      subtopic: '',
      title,
      content_type: 'explanation',
      priority: 7,
      explanation: 'Short concise chalkboard note.',
      definitions: [],
      bullet_points: ['Key point A'],
      examples: [],
      formula: null,
      visualization: null,
      comparison_data: null,
      references: [],
      source_type: 'teacher_explanation',
      confidence: 0.9,
      timestamp: 10,
      layout_hint: 'auto',
    });

    const pages = composeBoardPages(
      [mkSec('s1', 'Web Technology', 'HTML Basics'), mkSec('s2', 'Web Technology', 'Static vs Dynamic')],
      1280,
    );
    expect(pages.length).toBe(1);
    expect(pages[0].sections.length).toBe(2);

    render(<LivePenWriter text="HTTP is a web protocol." active speedCps={18} handwritten />);
    expect(screen.getByText(/HTTP is a web protocol\./)).toBeTruthy();

    // Verify DrawingExplanationCanvas renders sketch + explanation when visualization is absent
    const htmlSec = mkSec('s3', 'Web Technology', 'URL Structure');
    htmlSec.explanation = 'A URL specifies protocol, domain host, and resource path.';
    htmlSec.bullet_points = ['HTTP protocol scheme', 'Domain hostname', 'Resource path'];
    render(<DrawingExplanationCanvas section={htmlSec} active speedCps={18} />);
    expect(screen.getByTestId('drawing-explanation-canvas')).toBeTruthy();
    expect(screen.getByText('Drawing Explanation')).toBeTruthy();
    expect(screen.getByText(/Anchor concept drawn: "URL Structure"/i)).toBeTruthy();
  });

  it('renders Teacher-Style Blackboard with pink headings, yellow clouds, numbered steps, and chalk diagram', () => {
    const bsSec: CanonicalSection = {
      id: 'bs-1',
      order_index: 0,
      topic: 'Binary Search',
      subtopic: 'Divide and Conquer',
      title: 'Binary Search',
      content_type: 'process',
      priority: 9,
      explanation: 'Works on a sorted array by dividing the search range in half.',
      definitions: [{ term: 'Binary Search', definition: 'Searching algorithm on a sorted array.' }],
      bullet_points: [
        'Compare the middle element',
        'If target is smaller search left half',
        'If target is larger search right half',
      ],
      examples: [
        {
          problem: 'Array: [1, 3, 5, 7, 9], Target = 7 (mid = 5)',
          steps: ['Target (7) > 5 -> Search Right Half'],
          final_answer: 'Found !',
        },
      ],
      formula: {
        latex: 'O(\\log n)',
        explanation: 'Time complexity halves the search interval per comparison.',
        variables: [{ symbol: 'n', meaning: 'Number of elements' }],
        derivation_steps: [],
      },
      visualization: null,
      comparison_data: null,
      references: [],
      source_type: 'teacher_explanation',
      confidence: 0.94,
      timestamp: 40,
      layout_hint: 'auto',
    };

    const doc: CanonicalLectureDocument = {
      session_id: 'bs-sess',
      metadata: {
        title: 'Algorithms Lecture',
        institution_name: 'Inst',
        department: 'CSE',
        class_year: 'Year 2',
        subject_name: 'Data Structures',
        subject_code: 'CS202',
        unit_title: 'Unit 3',
        chapter: 'Searching',
        teacher_name: 'Prof. Kumar',
        lecture_date: '2026-12-19',
        start_time: '09:00',
        end_time: '',
        actual_duration_sec: 120,
        language: 'en',
        status: 'live',
      },
      topics_covered: ['Binary Search'],
      references: [],
      sections: [bsSec],
    };

    const pages = composeBoardPages([bsSec], 1280);
    const onSvg = vi.fn();
    render(<BlackboardScene document={doc} page={pages[0]} isLiveBoard onSvgRendered={onSvg} />);

    expect(screen.getByTestId('teacher-blackboard-scene')).toBeTruthy();
    expect(screen.getByText('Definition :')).toBeTruthy();
    expect(screen.getByText('Steps :')).toBeTruthy();
    expect(screen.getByText('Example :')).toBeTruthy();
    expect(screen.getByText('Found !')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Chalk visual diagram for Binary Search/i })).toBeTruthy();
    expect(onSvg).toHaveBeenCalled();
  });
});
