import React, { useMemo } from 'react';
import katex from 'katex';
import type { FormulaBlock } from '@/types/liveclass';

interface FormulaRendererProps {
  formula: FormulaBlock;
  large?: boolean;
}

export const FormulaRenderer: React.FC<FormulaRendererProps> = ({ formula, large = false }) => {
  const renderedHtml = useMemo(() => {
    try {
      return katex.renderToString(formula.latex, {
        displayMode: true,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return '';
    }
  }, [formula.latex]);

  return (
    <div className="rounded-xl border border-brand-teaRose/70 bg-brand-blush/60 p-5">
      <div
        className={`overflow-x-auto text-center text-ink-primary ${large ? 'text-2xl py-3' : 'text-lg py-1'}`}
        dangerouslySetInnerHTML={{
          __html: renderedHtml || `<code>${formula.latex}</code>`,
        }}
      />
      {formula.explanation && (
        <p className="mt-3 text-sm leading-relaxed text-ink-secondary">{formula.explanation}</p>
      )}
      {formula.variables && formula.variables.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {formula.variables.map((v, idx) => (
            <div
              key={`${v.symbol}-${idx}`}
              className="flex items-baseline gap-2 rounded-lg bg-white/90 px-3 py-1.5 text-sm border border-brand-teaRose/40"
            >
              <span className="font-mono font-semibold text-brand-roseGold">{v.symbol}</span>
              <span className="text-ink-muted">—</span>
              <span className="text-ink-primary">{v.meaning}</span>
            </div>
          ))}
        </div>
      )}
      {formula.derivation_steps && formula.derivation_steps.length > 0 && (
        <div className="mt-3 border-t border-brand-teaRose/40 pt-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand-roseGold mb-1.5">
            Derivation Steps
          </div>
          <ol className="list-decimal list-inside space-y-1 text-sm text-ink-secondary">
            {formula.derivation_steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
};
