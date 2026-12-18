import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getApiBaseUrl } from '@/services/api';
import type { WirelessMicPairingState } from '@/types/liveclass';

function buildDesktopWsUrl(pairingId: string, secret: string): string {
  const base = getApiBaseUrl();
  const wsProto = base.startsWith('https') ? 'wss' : 'ws';
  const host = base.replace(/^https?:\/\//, '');
  return `${wsProto}://${host}/ws/wireless-mic/${encodeURIComponent(pairingId)}?role=desktop&secret=${encodeURIComponent(secret)}`;
}

export function useWirelessMicHost() {
  const [pairing, setPairing] = useState<WirelessMicPairingState | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const audioSinkRef = useRef<HTMLAudioElement | null>(null);
  const statsTimerRef = useRef<number | null>(null);
  const lastTelemetryRef = useRef(0);

  const cleanupPeer = useCallback(() => {
    if (statsTimerRef.current) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    if (audioSinkRef.current) {
      try {
        audioSinkRef.current.pause();
        audioSinkRef.current.srcObject = null;
        audioSinkRef.current.remove();
      } catch {
        // ignore
      }
      audioSinkRef.current = null;
    }
    try {
      pcRef.current?.close();
    } catch {
      // ignore
    }
    pcRef.current = null;
    setRemoteStream(null);
  }, []);

  const cleanupAll = useCallback(() => {
    cleanupPeer();
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;
  }, [cleanupPeer]);

  useEffect(() => cleanupAll, [cleanupAll]);

  const openDesktopSocket = useCallback(
    (p: WirelessMicPairingState) => {
      try {
        wsRef.current?.close();
      } catch {
        // ignore
      }
      cleanupPeer();

      if (typeof WebSocket === 'undefined') return;
      const ws = new WebSocket(buildDesktopWsUrl(p.pairing_id, p.desktop_secret));
      wsRef.current = ws;

      const ensurePeer = () => {
        if (pcRef.current) {
          try {
            pcRef.current.close();
          } catch {
            // ignore
          }
        }
        const pc = new RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        });
        pc.ontrack = (ev) => {
          const st = ev.streams?.[0] || new MediaStream([ev.track]);
          // Keep Chromium's WebRTC audio decoder active continuously by binding a muted sink element
          try {
            if (!audioSinkRef.current) {
              const el = document.createElement('audio');
              el.muted = true;
              el.autoplay = true;
              el.setAttribute('playsinline', 'true');
              el.style.display = 'none';
              document.body.appendChild(el);
              audioSinkRef.current = el;
            }
            audioSinkRef.current.srcObject = st;
            audioSinkRef.current.play().catch(() => {});
          } catch {
            // ignore in headless test environments
          }
          setRemoteStream(st);
        };
        pc.onicecandidate = (ev) => {
          if (ev.candidate && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ice_candidate', candidate: ev.candidate }));
          }
        };
        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
            setRemoteStream(null);
          }
        };

        if (statsTimerRef.current) window.clearInterval(statsTimerRef.current);
        statsTimerRef.current = window.setInterval(async () => {
          if (!pcRef.current) return;
          try {
            const stats = await pcRef.current.getStats();
            let rttMs = 0;
            let lossPct = 0;
            stats.forEach((report) => {
              if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
                rttMs = Math.round(report.currentRoundTripTime * 1000);
              }
              if (report.type === 'inbound-rtp' && report.kind === 'audio') {
                const rec = Number(report.packetsReceived || 0);
                const lost = Number(report.packetsLost || 0);
                if (rec + lost > 0) {
                  lossPct = Number(((lost / (rec + lost)) * 100).toFixed(2));
                }
              }
            });
            if (rttMs > 0 || lossPct > 0) {
              api.reportWirelessTelemetry(p.pairing_id, {
                latency_ms: rttMs || undefined,
                packet_loss_pct: lossPct,
                transport: 'webrtc',
              }).catch(() => {});
            }
          } catch {
            // ignore WebRTC getStats error
          }
        }, 2500);

        pcRef.current = pc;
        return pc;
      };

      ws.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'status_update' && msg.state) {
            setPairing(msg.state as WirelessMicPairingState);
            if (!msg.state.phone_connected || !msg.state.mic_active) {
              if (!msg.state.phone_connected) cleanupPeer();
            }
          } else if (msg.type === 'audio_level') {
            setPairing((prev) => (prev ? { ...prev, audio_level: Number(msg.level || 0) } : prev));
          } else if (msg.type === 'offer' && msg.sdp && typeof RTCPeerConnection !== 'undefined') {
            const pc = ensurePeer();
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'answer', sdp: pc.localDescription }));
            }
          } else if (msg.type === 'ice_candidate' && msg.candidate && pcRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
          }
        } catch {
          // ignore malformed signaling event
        }
      };
    },
    [cleanupPeer],
  );

  const createPairing = useCallback(
    async (lectureSessionId?: string | null, lectureTitle?: string) => {
      setCreating(true);
      setError('');
      try {
        const res = await api.createWirelessPairing({
          lecture_session_id: lectureSessionId || null,
          lecture_title: lectureTitle || '',
          ttl_minutes: 15,
        });
        setPairing(res);
        openDesktopSocket(res);
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create wireless pairing';
        setError(msg);
        throw err;
      } finally {
        setCreating(false);
      }
    },
    [openDesktopSocket],
  );

  const attachExistingPairing = useCallback(
    async (pairingId: string) => {
      try {
        const res = await api.getWirelessPairing(pairingId);
        setPairing(res);
        openDesktopSocket(res);
        return res;
      } catch {
        return null;
      }
    },
    [openDesktopSocket],
  );

  const disconnectPhone = useCallback(async () => {
    if (!pairing) return;
    cleanupPeer();
    try {
      const updated = await api.disconnectWirelessPhone(pairing.pairing_id, false);
      setPairing(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect phone');
    }
  }, [pairing, cleanupPeer]);

  const pushVerificationToPhone = useCallback(
    (status: string, detail: string, audioLevel?: number) => {
      if (!pairing) return;
      const now = Date.now();
      if (now - lastTelemetryRef.current < 350 && status === pairing.verification_status) return;
      lastTelemetryRef.current = now;
      api
        .reportWirelessTelemetry(pairing.pairing_id, {
          verification_status: status,
          verification_detail: detail,
          audio_level: audioLevel,
        })
        .catch(() => {});
    },
    [pairing],
  );

  return {
    pairing,
    remoteStream,
    creating,
    error,
    createPairing,
    attachExistingPairing,
    disconnectPhone,
    pushVerificationToPhone,
    setPairing,
  };
}
