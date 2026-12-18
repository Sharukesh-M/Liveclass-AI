import React, { useState } from 'react';
import { CheckCircle2, HelpCircle, Mic, ShieldAlert, Sparkles } from 'lucide-react';
import { api } from '../../services/api';
import { SecondaryButton, StatusBadge } from '../ui/DesignSystem';

interface VoiceVerificationTestCardProps {
  profileId: string;
  threshold?: number;
  onThresholdSuggested?: (nextThreshold: number) => void;
  recordSample: (durationMs: number) => Promise<Blob>;
}

export const VoiceVerificationTestCard: React.FC<VoiceVerificationTestCardProps> = ({
  profileId,
  threshold = 0.62,
  onThresholdSuggested,
  recordSample,
}) => {
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    ptavo_status: string;
    teacher_detected: boolean;
    is_uncertain: boolean;
    confidence: number;
    snr_db: number;
    has_speech: boolean;
    speech_probability: number;
    recommended_threshold: number;
    reason: string;
  } | null>(null);

  const runTest = async () => {
    if (!profileId) return;
    setTesting(true);
    setError(null);
    try {
      const wav = await recordSample(3000);
      const res = await api.verifyVoiceSample(profileId, wav, threshold);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio verification failed.');
    } finally {
      setTesting(false);
    }
  };

  if (!profileId) return null;

  return (
    <div className="rounded-xl border border-brand-teaRose/60 bg-brand-blush/25 px-3 py-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-brand-roseGold" />
          <span className="text-xs font-semibold text-ink-primary">Pre-Lecture Voice Verification Test</span>
        </div>
        <SecondaryButton
          type="button"
          onClick={runTest}
          disabled={testing}
          className="text-xs py-1 px-2.5"
        >
          <Mic className="h-3.5 w-3.5" />
          {testing ? 'Speak Normally (3s)...' : 'Run 3s Verification Test'}
        </SecondaryButton>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-brand-radicalRed">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Audio processing error: {error}</span>
        </div>
      )}

      {result && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-teaRose/50 bg-white px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-2">
            {result.teacher_detected ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : result.is_uncertain ? (
              <HelpCircle className="h-4 w-4 text-amber-600 shrink-0" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-brand-radicalRed shrink-0" />
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-ink-primary">{result.ptavo_status}</span>
                <StatusBadge
                  variant={result.teacher_detected ? 'success' : result.is_uncertain ? 'warning' : 'neutral'}
                  status={`Match ${Math.round(result.confidence * 100)}%`}
                />
                <span className="text-ink-muted">
                  SNR {result.snr_db} dB · Speech {Math.round(result.speech_probability * 100)}%
                </span>
              </div>
              <p className="text-ink-muted mt-0.5">{result.reason}</p>
            </div>
          </div>
          {!result.teacher_detected &&
            result.recommended_threshold < threshold &&
            onThresholdSuggested && (
              <button
                type="button"
                onClick={() => onThresholdSuggested(result.recommended_threshold)}
                className="rounded-lg border border-brand-roseGold/60 bg-brand-blush px-2 py-1 text-[10px] font-semibold text-brand-roseGold hover:bg-brand-teaRose/40"
              >
                Use Recommended Threshold ({result.recommended_threshold})
              </button>
            )}
        </div>
      )}
    </div>
  );
};
