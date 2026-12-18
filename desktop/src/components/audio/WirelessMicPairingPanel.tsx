import React from 'react';
import {
  Check,
  Copy,
  PowerOff,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AudioVisualizer, SecondaryButton } from '@/components/ui/DesignSystem';
import type { WirelessMicPairingState } from '@/types/liveclass';

interface WirelessMicPairingPanelProps {
  pairing: WirelessMicPairingState | null;
  creating?: boolean;
  hasWebRTCStream?: boolean;
  onGeneratePairing: () => void;
  onDisconnectPhone: () => void;
  onFallbackToLaptop?: () => void;
  compact?: boolean;
}

export const WirelessMicPairingPanel: React.FC<WirelessMicPairingPanelProps> = ({
  pairing,
  creating = false,
  hasWebRTCStream = false,
  onGeneratePairing,
  onDisconnectPhone,
  onFallbackToLaptop,
  compact = false,
}) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    if (!pairing?.mobile_url) return;
    try {
      await navigator.clipboard.writeText(pairing.mobile_url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions in headless env
    }
  };

  if (!pairing) {
    return (
      <div className="rounded-2xl border border-brand-teaRose bg-brand-blush/35 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-brand-teaRose text-brand-roseGold">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">Wireless Android Smartphone Microphone</div>
            <p className="text-xs text-ink-secondary">
              Generate a temporary QR pairing session to stream teacher audio over local Wi-Fi.
            </p>
          </div>
        </div>
        <SecondaryButton type="button" onClick={onGeneratePairing} disabled={creating} className="text-xs">
          <QrCode className="h-3.5 w-3.5 text-brand-roseGold" />
          {creating ? 'Generating QR...' : 'Generate Pairing QR'}
        </SecondaryButton>
      </div>
    );
  }

  const isConnected = pairing.phone_connected;
  const isStreaming = pairing.status === 'streaming' || pairing.mic_active || hasWebRTCStream;

  return (
    <div className="rounded-2xl border border-brand-teaRose/80 bg-white p-4 shadow-card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-teaRose/40 pb-2.5">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-brand-roseGold" />
          <span className="font-display text-sm font-bold text-ink-primary">
            Wireless Phone Microphone
          </span>
          <span
            data-testid="wireless-phone-status-badge"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              isStreaming
                ? 'border-rose-200 bg-rose-50 text-brand-radicalRed'
                : isConnected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-brand-teaRose bg-brand-blush text-brand-roseGold'
            }`}
          >
            {isConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {isStreaming
              ? 'Phone Mic Streaming'
              : isConnected
                ? 'Phone Connected'
                : pairing.status === 'expired'
                  ? 'Pairing Expired'
                  : pairing.status === 'disconnected'
                    ? 'Phone Disconnected'
                    : 'Waiting for Phone Scan'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <SecondaryButton type="button" onClick={onGeneratePairing} disabled={creating} className="text-xs py-1 px-2.5">
            <RefreshCw className="h-3 w-3" />
            New QR
          </SecondaryButton>
          {isConnected && (
            <SecondaryButton
              type="button"
              onClick={onDisconnectPhone}
              className="text-xs py-1 px-2.5 text-brand-radicalRed border-rose-200 hover:bg-rose-50"
            >
              <PowerOff className="h-3 w-3" />
              Disconnect Phone
            </SecondaryButton>
          )}
          {onFallbackToLaptop && (
            <SecondaryButton type="button" onClick={onFallbackToLaptop} className="text-xs py-1 px-2.5">
              Use Laptop Mic
            </SecondaryButton>
          )}
        </div>
      </div>

      {!pairing.gateway_active && pairing.gateway_error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          LAN HTTPS gateway inactive ({pairing.gateway_error}). Phone access requires backend running with gateway enabled.
        </div>
      )}

      <div className={`grid gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-12 items-center'}`}>
        {/* QR Code Box (shown prominently while waiting or when full layout) */}
        {(!compact || !isConnected) && (
          <div className={compact ? 'flex flex-col items-center' : 'sm:col-span-4 flex flex-col items-center'}>
            <div
              className="rounded-2xl border border-brand-teaRose bg-white p-2.5 w-48 h-48 flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
              aria-label="Smartphone Pairing QR Code"
              dangerouslySetInnerHTML={{ __html: pairing.qr_svg }}
            />
            {pairing.short_code && (
              <div className="mt-2 rounded-xl border border-brand-teaRose bg-brand-blush/60 px-3 py-1 text-center">
                <span className="text-[10px] uppercase tracking-wider text-ink-muted block">
                  6-Digit Code
                </span>
                <span className="font-mono text-base font-bold tracking-[0.2em] text-brand-roseGold">
                  {pairing.short_code}
                </span>
              </div>
            )}
          </div>
        )}

        <div className={`${!compact || !isConnected ? 'sm:col-span-8' : ''} space-y-2.5`}>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Local Wi-Fi Connection Address
            </div>
            <div className="mt-1 flex items-center gap-2">
              <code className="flex-1 truncate rounded-xl border border-brand-teaRose/70 bg-brand-blush/35 px-2.5 py-1.5 text-[11px] text-ink-primary">
                {pairing.mobile_url}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg border border-brand-teaRose px-2.5 py-1.5 text-xs text-brand-roseGold hover:bg-brand-blush"
                title="Copy connection URL"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div className="rounded-xl bg-brand-blush/35 px-2.5 py-1.5 border border-brand-teaRose/50">
              <div className="text-[10px] text-ink-muted">Device</div>
              <div className="font-semibold text-ink-primary truncate">
                {pairing.phone_label || 'Not paired yet'}
              </div>
            </div>
            <div className="rounded-xl bg-brand-blush/35 px-2.5 py-1.5 border border-brand-teaRose/50">
              <div className="text-[10px] text-ink-muted">Transport</div>
              <div className="font-semibold text-ink-primary uppercase">
                {hasWebRTCStream ? 'WebRTC' : pairing.transport}
              </div>
            </div>
            <div className="rounded-xl bg-brand-blush/35 px-2.5 py-1.5 border border-brand-teaRose/50">
              <div className="text-[10px] text-ink-muted">Latency</div>
              <div className="font-semibold text-ink-primary">
                {pairing.latency_ms > 0 ? `${Math.round(pairing.latency_ms)} ms` : '-- ms'}
              </div>
            </div>
            <div className="rounded-xl bg-brand-blush/35 px-2.5 py-1.5 border border-brand-teaRose/50">
              <div className="text-[10px] text-ink-muted">Quality</div>
              <div className="font-semibold text-brand-roseGold uppercase">
                {pairing.connection_quality}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2 text-xs text-ink-secondary">
              <ShieldCheck className="h-4 w-4 text-brand-roseGold shrink-0" />
              <span>Temporary token · Teacher verification enforced</span>
            </div>
            <AudioVisualizer level={pairing.audio_level || 0} active={isStreaming} />
          </div>

          {!isConnected && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 space-y-1 leading-relaxed">
              <div>
                <strong>How to connect:</strong> Scan the QR with your phone&apos;s{' '}
                <strong>Camera app / Google Lens</strong> — do <strong>not</strong> use Android{' '}
                <em>Wi-Fi Settings → Scan WLAN QR</em> (that only scans Wi-Fi routers).
              </div>
              <div>
                Or open{' '}
                <code className="font-semibold underline">
                  {pairing.gateway_protocol}://{pairing.lan_ip}:{pairing.gateway_port}
                </code>{' '}
                in Android Chrome and enter code{' '}
                <strong className="font-mono">{pairing.short_code || 'shown left'}</strong>. On first open, tap{' '}
                <strong>Advanced → Proceed</strong>.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
