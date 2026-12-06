import React, { useEffect, useState } from 'react';
import { useLectureSocket } from '@/hooks/useLectureSocket';
import { IDLEBoardComposer } from '@/layouts/idle/IDLEBoardComposer';
import { api } from '@/services/api';
import type { CanonicalLectureDocument } from '@/types/liveclass';

interface ProjectorViewProps {
  initialSessionId?: string | null;
}

/**
 * Dedicated External Projector Display.
 * Intentionally isolated from teacher controls, settings, API keys, and debug UI.
 */
export const ProjectorView: React.FC<ProjectorViewProps> = ({ initialSessionId }) => {
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId || null);
  const [document, setDocument] = useState<CanonicalLectureDocument | null>(null);
  const [layoutFrozen, setLayoutFrozen] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    api
      .getLectureDetail(sessionId)
      .then((res) => {
        setDocument(res.canonical_document);
        setLayoutFrozen(res.session.layout_frozen);
      })
      .catch(() => {});
  }, [sessionId]);

  // Listen to Electron IPC updates
  useEffect(() => {
    if (!window.liveclassElectron?.onProjectorUpdate) return;
    return window.liveclassElectron.onProjectorUpdate((payload) => {
      if (payload.canonical_document) {
        setDocument(payload.canonical_document);
        setSessionId(payload.canonical_document.session_id);
      }
      if (typeof payload.layout_frozen === 'boolean') {
        setLayoutFrozen(payload.layout_frozen);
      }
    });
  }, []);

  // Listen to BroadcastChannel for multi-window browser fallback
  useEffect(() => {
    try {
      const ch = new BroadcastChannel('liveclass-projector');
      ch.onmessage = (ev) => {
        const data = ev.data as {
          canonical_document?: CanonicalLectureDocument;
          layout_frozen?: boolean;
        };
        if (data?.canonical_document) {
          setDocument(data.canonical_document);
          setSessionId(data.canonical_document.session_id);
        }
        if (typeof data?.layout_frozen === 'boolean') {
          setLayoutFrozen(data.layout_frozen);
        }
      };
      return () => ch.close();
    } catch {
      return undefined;
    }
  }, []);

  // Also subscribe directly via WebSocket for real-time resilience
  useLectureSocket(sessionId, (evt) => {
    if (evt.event_type === 'layout_updated') {
      const doc = evt.payload?.canonical_document as CanonicalLectureDocument | undefined;
      if (doc) setDocument(doc);
      if (typeof evt.payload?.layout_frozen === 'boolean') {
        setLayoutFrozen(evt.payload.layout_frozen);
      }
    }
  });

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-white to-brand-blush/40 px-8 py-7 text-ink-primary">
      <div className="mx-auto max-w-6xl">
        {/* Clean Minimal Projector Masthead */}
        <div className="mb-6 flex items-center justify-between border-b border-brand-teaRose/50 pb-3 text-xs text-ink-muted">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand-roseGold" />
            <span className="font-display font-bold tracking-wide text-ink-primary">
              LIVECLASS AI · Smart Digital Board
            </span>
          </div>
          <div>
            {document?.metadata?.institution_name && (
              <span className="font-medium text-brand-roseGold">
                {document.metadata.institution_name}
              </span>
            )}
          </div>
        </div>

        <IDLEBoardComposer document={document} projectorMode layoutFrozen={layoutFrozen} />
      </div>
    </div>
  );
};
