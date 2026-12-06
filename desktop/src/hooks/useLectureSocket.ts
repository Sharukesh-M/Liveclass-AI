import { useEffect, useRef, useState } from 'react';
import { getWsUrl } from '@/services/api';

export interface SocketEventEnvelope {
  event_id: string;
  event_type: string;
  session_id: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export function useLectureSocket(
  sessionId: string | null,
  onEvent: (evt: SocketEventEnvelope) => void,
) {
  const [connected, setConnected] = useState(false);
  const seenIds = useRef<Set<string>>(new Set());
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!sessionId) {
      setConnected(false);
      return;
    }

    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(getWsUrl(sessionId));
        ws.onopen = () => {
          setConnected(true);
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send('ping');
            }
          }, 15000);
        };
        ws.onmessage = (msg) => {
          try {
            const parsed = JSON.parse(msg.data) as SocketEventEnvelope;
            if (!parsed.event_type || parsed.event_type === 'pong') return;
            if (parsed.event_id) {
              if (seenIds.current.has(parsed.event_id)) return;
              seenIds.current.add(parsed.event_id);
              if (seenIds.current.size > 500) {
                const first = seenIds.current.values().next().value;
                if (first) seenIds.current.delete(first);
              }
            }
            handlerRef.current(parsed);
          } catch {
            // ignore non-JSON frames
          }
        };
        ws.onclose = () => {
          setConnected(false);
          if (pingTimer) clearInterval(pingTimer);
          if (!closed) {
            retryTimer = setTimeout(connect, 2500);
          }
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        setConnected(false);
        if (!closed) {
          retryTimer = setTimeout(connect, 3000);
        }
      }
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (pingTimer) clearInterval(pingTimer);
      ws?.close();
    };
  }, [sessionId]);

  return { connected };
}
