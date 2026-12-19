import React, { useEffect, useRef, useState } from 'react';
import { PenTool } from 'lucide-react';

interface LivePenWriterProps {
  text: string;
  active: boolean;
  speedCps?: number;
  className?: string;
  handwritten?: boolean;
  as?: 'p' | 'span' | 'h3' | 'div';
}

const isVitest =
  typeof import.meta !== 'undefined' &&
  Boolean((import.meta as unknown as { env?: Record<string, unknown> }).env?.MODE === 'test');

export const PenCursor: React.FC<{ visible: boolean }> = ({ visible }) => {
  if (!visible) return null;
  return (
    <span
      className="inline-flex items-center align-middle ml-1 text-brand-roseGold animate-pen-write select-none"
      aria-label="Live pen writing"
    >
      <PenTool className="h-4 w-4 -rotate-12 drop-shadow-sm fill-brand-blush" />
      <span className="ml-0.5 inline-block h-3.5 w-0.5 rounded-full bg-brand-radicalRed animate-pulse" />
    </span>
  );
};

export const LivePenWriter: React.FC<LivePenWriterProps> = ({
  text,
  active,
  speedCps = 16,
  className = '',
  handwritten = false,
  as = 'span',
}) => {
  const safeText = text || '';
  const shouldAnimate = active && !isVitest && safeText.length > 0;

  // Keep already-written prefix steady when an active concept receives appended explanation strokes
  const committedLenRef = useRef<number>(shouldAnimate ? 0 : safeText.length);
  const lastTargetRef = useRef<string>(safeText);
  const [visibleCount, setVisibleCount] = useState<number>(
    shouldAnimate ? Math.min(2, safeText.length) : safeText.length,
  );

  useEffect(() => {
    if (!shouldAnimate) {
      committedLenRef.current = safeText.length;
      lastTargetRef.current = safeText;
      setVisibleCount(safeText.length);
      return;
    }

    const prev = lastTargetRef.current;
    if (safeText !== prev) {
      if (prev && safeText.startsWith(prev)) {
        // Incremental append: resume pen right from the end of already written content
        committedLenRef.current = prev.length;
        setVisibleCount((v) => Math.max(v, prev.length));
      } else {
        committedLenRef.current = 0;
        setVisibleCount(Math.min(2, safeText.length));
      }
      lastTargetRef.current = safeText;
    }
  }, [safeText, shouldAnimate]);

  useEffect(() => {
    if (!shouldAnimate) return;
    if (visibleCount >= safeText.length) return;

    const clampedCps = Math.max(9, Math.min(30, Number(speedCps || 16)));
    const msPerChar = Math.max(24, Math.min(95, Math.round(1000 / clampedCps)));
    const stepChars = clampedCps >= 20 ? 2 : 1;

    const timer = window.setTimeout(() => {
      setVisibleCount((c) => Math.min(safeText.length, c + stepChars));
    }, msPerChar * stepChars);

    return () => window.clearTimeout(timer);
  }, [visibleCount, safeText.length, speedCps, shouldAnimate]);

  const isCurrentlyWriting = shouldAnimate && visibleCount < safeText.length;
  const shown = shouldAnimate ? safeText.slice(0, visibleCount) : safeText;
  const combinedClass = `${handwritten ? 'font-handwriting tracking-wide' : ''} ${className}`.trim();

  const content = (
    <>
      {shown}
      <PenCursor visible={isCurrentlyWriting} />
    </>
  );

  if (as === 'p') return <p className={combinedClass}>{content}</p>;
  if (as === 'h3') return <h3 className={combinedClass}>{content}</h3>;
  if (as === 'div') return <div className={combinedClass}>{content}</div>;
  return <span className={combinedClass}>{content}</span>;
};
