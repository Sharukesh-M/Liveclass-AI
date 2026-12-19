import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpen, PenTool, RotateCcw, Sparkles } from 'lucide-react';
import type { BoardPage } from '@/layouts/idle/engine';
import type { CanonicalLectureDocument, CanonicalSection } from '@/types/liveclass';
import { FormulaRenderer } from '@/components/visuals/FormulaRenderer';
import { LivePenWriter } from '@/components/visuals/LivePenWriter';
import {
  classifyAndComposeBlackboard,
  type SectionBlackboardPlan,
} from '@/components/blackboard/compositionEngine';
import {
  CHALK,
  ChalkBox,
  ChalkCircledTerm,
  ChalkCloud,
  ChalkDiagramCanvas,
  ChalkHeadingPill,
  ChalkHighlightedText,
  ChalkHorizontalSequence,
  ChalkHtmlNestingDiagram,
  ChalkMindMapDiagram,
  ChalkNumberedStep,
  ChalkTopicBanner,
  ChalkUnderlinedLabel,
  ChalkVerticalLayerStack,
  isVitestEnv,
} from '@/components/blackboard/ChalkPrimitives';

interface BlackboardSceneProps {
  document: CanonicalLectureDocument;
  page: BoardPage;
  projectorMode?: boolean;
  isLiveBoard?: boolean;
  writingSpeedCps?: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}

const ChalkSourceFooter: React.FC<{ section: CanonicalSection }> = ({ section }) => {
  const refs = section.references || [];
  if (refs.length === 0 && section.source_type !== 'unverified_general') return null;
  return (
    <div className="mt-3 pt-2 border-t border-white/10 flex flex-wrap items-center justify-end gap-2 text-xs">
      {refs.length > 0 ? (
        refs.map((r, ri) => (
          <span
            key={ri}
            className="inline-flex items-center gap-1 text-[11px] chalk-handwriting"
            style={{ color: CHALK.blue }}
          >
            <BookOpen className="h-3 w-3" />
            {r.document_title}
            {r.page_number ? ` · p. ${r.page_number}` : ''}
          </span>
        ))
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] text-[#FDE68A]/90">
          <Sparkles className="h-3 w-3" />
          General Academic Context (No uploaded textbook citation)
        </span>
      )}
    </div>
  );
};

const AdaptiveChalkSection: React.FC<{
  plan: SectionBlackboardPlan;
  topicHeading: string;
  projectorMode: boolean;
  isNewestSection: boolean;
  revealStage: number;
  writingSpeedCps: number;
  onSvgRendered?: (contentId: string, svg: string) => void;
}> = ({
  plan,
  topicHeading,
  projectorMode,
  isNewestSection,
  revealStage,
  writingSpeedCps,
  onSvgRendered,
}) => {
  const { section, kind, keywordsToEmphasize } = plan;
  const showTitleHeading =
    section.title && section.title.trim().toLowerCase() !== topicHeading.trim().toLowerCase();

  const textSize = projectorMode ? 'text-2xl' : 'text-xl';

  const headingEl = showTitleHeading ? (
    <div className="flex flex-wrap items-baseline gap-2.5 mb-2">
      <h3
        className={`chalk-handwriting font-bold tracking-wide underline decoration-[#F6A6BC]/70 underline-offset-4 ${
          projectorMode ? 'text-3xl' : 'text-2xl'
        }`}
        style={{ color: CHALK.blue }}
      >
        {section.title}
      </h3>
      {section.subtopic && (
        <span className="chalk-handwriting text-base" style={{ color: CHALK.green }}>
          — {section.subtopic}
        </span>
      )}
    </div>
  ) : (
    <h3 className="sr-only">{section.title}</h3>
  );

  // 1. A: Definition-based explanation (Full-width natural handwriting, underlined term, circled keyword, NO cloud or diagram box)
  if (kind === 'definition_natural') {
    return (
      <div data-section-layout="definition_natural" className="space-y-3 max-w-4xl mx-auto">
        {headingEl}
        {(section.definitions || []).map((d, di) => (
          <p
            key={di}
            className={`chalk-handwriting leading-relaxed text-[#F4F7F2] ${
              projectorMode ? 'text-3xl' : 'text-2xl'
            }`}
          >
            <ChalkCircledTerm color={CHALK.yellow} revealed={revealStage >= 1}>
              {d.term}
            </ChalkCircledTerm>
            <span className="mx-1.5 text-[#F6A6BC]">:</span>
            <LivePenWriter
              text={d.definition}
              active={Boolean(isNewestSection && di === section.definitions.length - 1)}
              speedCps={writingSpeedCps}
              handwritten
              className="text-[#F4F7F2]"
            />
          </p>
        ))}

        {section.explanation && (
          <div className="pl-2 border-l-2 border-[#93C5FD]/50">
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isNewestSection && (section.definitions?.length || 0) === 0)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-relaxed text-[#F4F7F2] ${textSize}`}
            />
          </div>
        )}

        {(section.bullet_points?.length || 0) > 0 && (
          <div className="pt-1 space-y-1.5 pl-4">
            <ChalkUnderlinedLabel label="Key Points:" color={CHALK.blue} underlineColor={CHALK.blue} revealed={revealStage >= 2} />
            <ul className="space-y-1.5">
              {section.bullet_points.map((pt, bi) => (
                <li key={bi} className={`chalk-handwriting flex items-start gap-2 ${textSize} text-[#F4F7F2]`}>
                  <span style={{ color: CHALK.yellow }}>↳</span>
                  <ChalkHighlightedText text={pt} keywords={keywordsToEmphasize} />
                </li>
              ))}
            </ul>
          </div>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 2. B: Comparison-based explanation (Two chalk columns split by vertical chalk divider, NO boxes/cards)
  if (kind === 'comparison_columns') {
    const cols = section.comparison_data?.columns || ['Aspect', 'Concept A', 'Concept B'];
    const rows = section.comparison_data?.rows || [];
    return (
      <div data-section-layout="comparison_columns" className="space-y-3">
        {headingEl}
        {section.explanation && (
          <p className={`chalk-handwriting text-[#C7D2CC] ${textSize}`}>
            <ChalkHighlightedText text={section.explanation} keywords={keywordsToEmphasize} />
          </p>
        )}
        {rows.length > 0 ? (
          <div className="overflow-x-auto pt-1">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-[#F6A6BC]">
                  {cols.map((col, ci) => (
                    <th
                      key={ci}
                      className={`chalk-handwriting px-4 py-2 font-bold ${
                        ci < cols.length - 1 ? 'border-r border-[#F4F7F2]/30' : ''
                      } ${projectorMode ? 'text-2xl' : 'text-xl'}`}
                      style={{
                        color: ci === 0 ? CHALK.pink : ci === 1 ? CHALK.yellow : CHALK.blue,
                      }}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri} className="border-b border-white/10 last:border-b-0">
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        className={`chalk-handwriting px-4 py-2.5 align-top ${
                          ci < row.length - 1 ? 'border-r border-[#F4F7F2]/30' : ''
                        } ${projectorMode ? 'text-xl' : 'text-lg'}`}
                        style={{
                          color: ci === 0 ? CHALK.pink : ci === 1 ? CHALK.white : '#E2F0FF',
                        }}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t-2 border-[#F6A6BC]/60 pt-3">
            {section.bullet_points.map((pt, bi) => (
              <div
                key={bi}
                className={`chalk-handwriting ${textSize} ${
                  bi % 2 === 0 ? 'md:border-r md:border-white/25 md:pr-4 text-[#FDE68A]' : 'text-[#93C5FD]'
                }`}
              >
                • {pt}
              </div>
            ))}
          </div>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 3. C1: Horizontal Process Sequence (e.g. Working of a CPU: Fetch -> Decode -> Execute)
  if (kind === 'process_horizontal') {
    const stages = plan.processStages || [];
    return (
      <div data-section-layout="process_horizontal" className="space-y-3">
        {headingEl}
        {section.explanation && (
          <LivePenWriter
            as="p"
            text={section.explanation}
            active={Boolean(isNewestSection)}
            speedCps={writingSpeedCps}
            handwritten
            className={`leading-snug text-[#F4F7F2] ${textSize}`}
          />
        )}
        <ChalkHorizontalSequence
          sectionId={section.id}
          title={section.title}
          stages={stages}
          revealStage={revealStage}
          onSvgRendered={onSvgRendered}
        />
        {(section.bullet_points?.length || 0) > stages.length && (
          <ol className="space-y-1.5 pl-1 pt-1">
            {section.bullet_points.map((pt, bi) => (
              <ChalkNumberedStep
                key={bi}
                num={bi + 1}
                text={pt}
                keywords={keywordsToEmphasize}
                revealed={revealStage >= Math.min(5, 2 + bi)}
                projectorMode={projectorMode}
              />
            ))}
          </ol>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 4. C2: Vertical Layered Stack (e.g. OSI Networking Layers)
  if (kind === 'process_vertical_stack') {
    return (
      <div data-section-layout="process_vertical_stack" className="space-y-3">
        {headingEl}
        {section.explanation && (
          <p className={`chalk-handwriting text-[#C7D2CC] ${textSize}`}>
            <ChalkHighlightedText text={section.explanation} keywords={keywordsToEmphasize} />
          </p>
        )}
        <ChalkVerticalLayerStack
          sectionId={section.id}
          title={section.title}
          layers={plan.structuralLayers || section.bullet_points || []}
          revealStage={revealStage}
          onSvgRendered={onSvgRendered}
        />
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 5. D: Formula-Centered Board (e.g. Ohm's Law V = I * R with variables explained around it)
  if (kind === 'formula_centered' && section.formula) {
    const vars = section.formula.variables || [];
    return (
      <div data-section-layout="formula_centered" className="space-y-4">
        {headingEl}
        <div className="flex flex-col items-center">
          <ChalkBox strokeColor={CHALK.yellow} revealed={revealStage >= 1} className="bg-black/25 px-8 py-4">
            <FormulaRenderer
              formula={{ ...section.formula, variables: [], explanation: '' }}
              large={true}
            />
          </ChalkBox>
        </div>

        {vars.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-4 pt-1">
            {vars.map((v, vi) => (
              <div key={vi} className="flex items-center gap-2 chalk-handwriting text-xl">
                <ChalkCircledTerm color={vi % 2 === 0 ? CHALK.pink : CHALK.blue} revealed={revealStage >= 2}>
                  {v.symbol}
                </ChalkCircledTerm>
                <ArrowRight className="h-4 w-4 text-[#F6A6BC]" />
                <span className="text-[#F4F7F2]">{v.meaning}</span>
              </div>
            ))}
          </div>
        )}

        {(section.formula.explanation || section.explanation) && (
          <p className={`chalk-handwriting text-center max-w-3xl mx-auto text-[#F4F7F2] ${textSize}`}>
            {section.formula.explanation || section.explanation}
          </p>
        )}

        {(section.examples?.length || 0) > 0 && (
          <div className="pt-2 border-t border-white/15 max-w-3xl mx-auto space-y-1.5">
            <ChalkUnderlinedLabel label="Example Calculation:" color={CHALK.yellow} underlineColor={CHALK.yellow} revealed={revealStage >= 3} />
            {section.examples.slice(0, 1).map((ex, ei) => (
              <div key={ei} className={`chalk-handwriting space-y-1 ${textSize}`}>
                <div className="text-[#F4F7F2]">{ex.problem}</div>
                {(ex.steps || []).map((st, si) => (
                  <div key={si} className="pl-3 text-[#C7D2CC]">
                    → {st}
                  </div>
                ))}
                {ex.final_answer && (
                  <div className="font-bold" style={{ color: CHALK.yellow }}>
                    Result: {ex.final_answer}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 6. E1: Structural Nesting Diagram (e.g. Structure of an HTML document)
  if (kind === 'diagram_structural_nesting' && plan.nestingTree) {
    return (
      <div data-section-layout="diagram_structural_nesting" className="space-y-3">
        {headingEl}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8">
            <ChalkHtmlNestingDiagram
              sectionId={section.id}
              title={section.title}
              items={plan.nestingTree}
              revealStage={revealStage}
              onSvgRendered={onSvgRendered}
            />
          </div>
          <div className="lg:col-span-4 space-y-2.5 pt-2">
            {section.explanation && (
              <p className={`chalk-handwriting leading-snug text-[#F4F7F2] ${textSize}`}>
                <ChalkHighlightedText text={section.explanation} keywords={keywordsToEmphasize} />
              </p>
            )}
            {(section.examples?.length || 0) > 0 && (
              <div className="border-l-2 border-[#FDE68A]/70 pl-3 chalk-handwriting text-lg text-[#FDE68A]">
                {section.examples[0].problem}
              </div>
            )}
          </div>
        </div>
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 7. E2: Algorithm / Array Trace (e.g. Binary Search with Definition + Steps + Array Diagram + Complexity)
  if (kind === 'diagram_algorithm_trace') {
    return (
      <div data-section-layout="diagram_algorithm_trace" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 space-y-4">
          {headingEl}
          {((section.definitions?.length || 0) > 0 || section.explanation) && (
            <div>
              <ChalkHeadingPill label="Definition :" color={CHALK.pink} revealed={revealStage >= 1} projectorMode={projectorMode} />
              <ChalkCloud strokeColor={CHALK.yellow} revealed={revealStage >= 2} className="mt-1">
                {(section.definitions || []).map((d, di) => (
                  <p key={di} className={`chalk-handwriting text-[#F4F7F2] ${textSize}`}>
                    <span style={{ color: CHALK.yellow }} className="font-bold mr-1.5">{d.term}:</span>
                    {d.definition}
                  </p>
                ))}
                {section.explanation && (
                  <p className={`chalk-handwriting text-[#F4F7F2] ${textSize}`}>{section.explanation}</p>
                )}
              </ChalkCloud>
            </div>
          )}
          {(section.bullet_points?.length || 0) > 0 && (
            <div>
              <ChalkHeadingPill label="Steps :" color={CHALK.pink} revealed={revealStage >= 2} projectorMode={projectorMode} />
              <ol className="mt-1.5 space-y-2 pl-1">
                {section.bullet_points.map((pt, bi) => (
                  <ChalkNumberedStep
                    key={bi}
                    num={bi + 1}
                    text={pt}
                    keywords={keywordsToEmphasize}
                    revealed={revealStage >= Math.min(5, 2 + bi)}
                    projectorMode={projectorMode}
                  />
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 space-y-3">
          <ChalkHeadingPill label="Example :" color={CHALK.pink} revealed={revealStage >= 2} projectorMode={projectorMode} />
          {section.examples?.[0] && (
            <p className={`chalk-handwriting font-semibold text-[#F4F7F2] ${textSize}`}>
              {section.examples[0].problem}
            </p>
          )}
          <ChalkDiagramCanvas section={section} revealStage={revealStage} onSvgRendered={onSvgRendered} />
          {(section.examples?.[0]?.steps?.length || 0) > 0 && (
            <ul className="space-y-1 pl-2">
              {section.examples[0].steps.slice(0, 3).map((st, si) => (
                <li key={si} className={`chalk-handwriting text-[#F4F7F2] ${textSize}`}>
                  <span style={{ color: CHALK.pink }} className="mr-1.5">•</span>
                  {st}
                </li>
              ))}
            </ul>
          )}
          {section.examples?.[0]?.final_answer && (
            <div className="inline-block">
              <ChalkCloud strokeColor={CHALK.yellow} revealed={revealStage >= 4} className="px-5 py-2">
                <span className={`chalk-handwriting font-bold ${textSize}`} style={{ color: CHALK.yellow }}>
                  {section.examples[0].final_answer}
                </span>
              </ChalkCloud>
            </div>
          )}
          {section.formula?.latex && (
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <ChalkHeadingPill label="Complexity :" color={CHALK.pink} revealed={revealStage >= 5} />
              <ChalkBox strokeColor={CHALK.yellow} revealed={revealStage >= 5} className="bg-black/25">
                <FormulaRenderer formula={{ ...section.formula, explanation: '' }} large={projectorMode} />
              </ChalkBox>
            </div>
          )}
        </div>
        <div className="lg:col-span-12">
          <ChalkSourceFooter section={section} />
        </div>
      </div>
    );
  }

  // 8. F: Concept Relationship Mind-Map
  if (kind === 'concept_mindmap') {
    return (
      <div data-section-layout="concept_mindmap" className="space-y-3">
        {headingEl}
        <ChalkMindMapDiagram section={section} revealStage={revealStage} onSvgRendered={onSvgRendered} />
        {section.explanation && (
          <p className={`chalk-handwriting text-center max-w-3xl mx-auto text-[#F4F7F2] ${textSize}`}>
            <ChalkHighlightedText text={section.explanation} keywords={keywordsToEmphasize} />
          </p>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 9. G: Worked Example Walkthrough
  if (kind === 'example_walkthrough') {
    const ex = section.examples?.[0];
    return (
      <div data-section-layout="example_walkthrough" className="space-y-3 max-w-4xl mx-auto">
        {headingEl}
        {section.explanation && (
          <p className={`chalk-handwriting text-[#C7D2CC] ${textSize}`}>{section.explanation}</p>
        )}
        {ex && (
          <div className="space-y-3 pl-2">
            <div className={`chalk-handwriting font-bold ${projectorMode ? 'text-2xl' : 'text-xl'}`} style={{ color: CHALK.yellow }}>
              Problem: {ex.problem}
            </div>
            <ol className="space-y-2 pl-2">
              {(ex.steps || []).map((st, si) => (
                <ChalkNumberedStep
                  key={si}
                  num={si + 1}
                  text={st}
                  keywords={keywordsToEmphasize}
                  revealed={revealStage >= Math.min(5, si + 2)}
                  projectorMode={projectorMode}
                />
              ))}
            </ol>
            {ex.final_answer && (
              <div className="pt-1">
                <span className={`chalk-handwriting font-bold ${textSize}`} style={{ color: CHALK.pink }}>
                  Answer:{' '}
                </span>
                <ChalkCircledTerm color={CHALK.yellow} revealed={revealStage >= 4}>
                  <span className={`chalk-handwriting ${textSize}`}>{ex.final_answer}</span>
                </ChalkCircledTerm>
              </div>
            )}
          </div>
        )}
        <ChalkSourceFooter section={section} />
      </div>
    );
  }

  // 10. E3: Visual-First Architectural / System Diagram
  return (
    <div data-section-layout="diagram_visual_first" className="space-y-3">
      {headingEl}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-7">
          <ChalkDiagramCanvas section={section} revealStage={revealStage} onSvgRendered={onSvgRendered} />
        </div>
        <div className="lg:col-span-5 space-y-2.5">
          {section.explanation && (
            <LivePenWriter
              as="p"
              text={section.explanation}
              active={Boolean(isNewestSection)}
              speedCps={writingSpeedCps}
              handwritten
              className={`leading-snug text-[#F4F7F2] ${textSize}`}
            />
          )}
          {(section.bullet_points?.length || 0) > 0 && (
            <ul className="space-y-1.5">
              {section.bullet_points.map((pt, bi) => (
                <li key={bi} className={`chalk-handwriting flex items-start gap-2 ${textSize} text-[#93C5FD]`}>
                  <span style={{ color: CHALK.pink }}>•</span>
                  <span className="text-[#F4F7F2]">{pt}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <ChalkSourceFooter section={section} />
    </div>
  );
};

export const BlackboardScene: React.FC<BlackboardSceneProps> = ({
  document,
  page,
  projectorMode = false,
  isLiveBoard = false,
  writingSpeedCps = 16,
  onSvgRendered,
}) => {
  const plan = useMemo(() => classifyAndComposeBlackboard(page), [page]);
  const maxStage = 6;
  const shouldAnimate = isLiveBoard && !isVitestEnv;
  const [revealStage, setRevealStage] = useState<number>(shouldAnimate ? 1 : maxStage);
  const [replayNonce, setReplayNonce] = useState(0);

  const sectionSignature = page.sections
    .map((s) => `${s.section.id}:${s.section.explanation?.length || 0}`)
    .join('|');

  useEffect(() => {
    if (!shouldAnimate && replayNonce === 0) {
      setRevealStage(maxStage);
      return;
    }
    setRevealStage(1);
  }, [page.pageNumber, sectionSignature, shouldAnimate, replayNonce]);

  useEffect(() => {
    if ((!shouldAnimate && replayNonce === 0) || revealStage >= maxStage) return;
    const clampedCps = Math.max(9, Math.min(30, Number(writingSpeedCps || 16)));
    const stepMs = Math.max(220, Math.min(540, Math.round(6400 / clampedCps)));
    const timer = window.setTimeout(() => {
      setRevealStage((s) => Math.min(maxStage, s + 1));
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [revealStage, shouldAnimate, replayNonce, writingSpeedCps]);

  const subjectLabel = [document.metadata.subject_code, document.metadata.subject_name]
    .filter(Boolean)
    .join(' · ');

  const isWriting = revealStage < maxStage;

  return (
    <div
      data-testid="teacher-blackboard-scene"
      data-blackboard-layout={plan.primaryKind}
      className="teacher-blackboard rounded-2xl px-6 py-5 sm:px-8 sm:py-6 space-y-5"
    >
      {/* Top Minimal Chalk Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 text-[#F6A6BC]">
          <PenTool className={`h-3.5 w-3.5 ${isWriting ? 'animate-pen-write' : ''}`} />
          <span>{isWriting ? 'Teacher Writing on Board…' : 'Adaptive Teacher Blackboard'}</span>
        </div>
        {!projectorMode && !isVitestEnv && (
          <button
            type="button"
            onClick={() => {
              setReplayNonce((n) => n + 1);
              setRevealStage(1);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/25 bg-black/25 px-2.5 py-0.5 text-[11px] text-[#F4F7F2] hover:bg-white/10"
          >
            <RotateCcw className="h-3 w-3" />
            Replay Chalk
          </button>
        )}
      </div>

      {/* Main Topic Heading — adapts style (underline / double-underline / pill) to the explanation */}
      <ChalkTopicBanner
        title={page.topic || document.metadata.title}
        subjectLabel={subjectLabel || undefined}
        projectorMode={projectorMode}
        revealed={revealStage >= 1}
        variant={plan.topicHeadingVariant}
      />

      {/* Dynamically Arranged Sections */}
      <div className="space-y-6">
        {plan.sectionPlans.map((secPlan, idx) => (
          <AdaptiveChalkSection
            key={secPlan.section.id}
            plan={secPlan}
            topicHeading={page.topic || document.metadata.title}
            projectorMode={projectorMode}
            isNewestSection={isLiveBoard && idx === plan.sectionPlans.length - 1}
            revealStage={revealStage}
            writingSpeedCps={writingSpeedCps}
            onSvgRendered={onSvgRendered}
          />
        ))}
      </div>
    </div>
  );
};
