import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLectureSocket } from '@/hooks/useLectureSocket';
import type { LayoutTemplateKind } from '@/layouts/idle/engine';
import { IDLEBoardComposer } from '@/layouts/idle/IDLEBoardComposer';
import { api, getApiBaseUrl } from '@/services/api';
import type { CanonicalLectureDocument, ScreenOrchestrationState } from '@/types/liveclass';

interface ProjectorViewProps {
  initialSessionId?: string | null;
}

interface ProjectorSyncPayload {
  canonical_document?: CanonicalLectureDocument;
  layout_frozen?: boolean;
  active_board_index?: number;
  manual_overrides?: Record<string, LayoutTemplateKind>;
}

/**
 * Dedicated External Projector Display.
 * Intentionally isolated from teacher controls, settings, API keys, and debug UI.
 */
export const ProjectorView: React.FC<ProjectorViewProps> = ({ initialSessionId }) => {
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId || null);
  const [document, setDocument] = useState<CanonicalLectureDocument | null>(null);
  const [layoutFrozen, setLayoutFrozen] = useState(false);
  const [activeBoardIndex, setActiveBoardIndex] = useState<number | undefined>(undefined);
  const [manualOverrides, setManualOverrides] = useState<Record<string, LayoutTemplateKind>>({});
  const lastLocalSwitchRef = useRef<number>(0);

  useEffect(() => {
    if (initialSessionId) {
      setSessionId(initialSessionId);
    }
  }, [initialSessionId]);

  const applySyncPayload = useCallback((payload: ProjectorSyncPayload) => {
    if (payload.canonical_document) {
      setDocument(payload.canonical_document);
      setSessionId(payload.canonical_document.session_id);
      if (typeof payload.canonical_document.metadata?.active_board_index === 'number' && payload.active_board_index === undefined) {
        setActiveBoardIndex(payload.canonical_document.metadata.active_board_index);
      }
      if (payload.canonical_document.metadata?.manual_layout_overrides && !payload.manual_overrides) {
        setManualOverrides(payload.canonical_document.metadata.manual_layout_overrides as Record<string, LayoutTemplateKind>);
      }
    }
    if (typeof payload.layout_frozen === 'boolean') {
      setLayoutFrozen(payload.layout_frozen);
    }
    if (typeof payload.active_board_index === 'number') {
      setActiveBoardIndex(payload.active_board_index);
    }
    if (payload.manual_overrides) {
      setManualOverrides(payload.manual_overrides);
    }
  }, []);

  const fetchLatest = useCallback(async (sid: string) => {
    try {
      const res = await api.getLectureDetail(sid);
      setDocument(res.canonical_document);
      setLayoutFrozen(res.session.layout_frozen);
      if (
        typeof res.session.active_board_index === 'number' &&
        Date.now() - lastLocalSwitchRef.current > 4500
      ) {
        setActiveBoardIndex(res.session.active_board_index);
      }
      if (res.session.manual_layout_overrides) {
        setManualOverrides(res.session.manual_layout_overrides as Record<string, LayoutTemplateKind>);
      }
    } catch {
      // ignore transient network errors on projector
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    fetchLatest(sessionId);
    const timer = setInterval(() => fetchLatest(sessionId), 4000);
    return () => clearInterval(timer);
  }, [sessionId, fetchLatest]);

  // Listen to Electron IPC updates
  useEffect(() => {
    if (!window.liveclassElectron?.onProjectorUpdate) return;
    return window.liveclassElectron.onProjectorUpdate((raw) => {
      applySyncPayload(raw as ProjectorSyncPayload);
    });
  }, [applySyncPayload]);

  // Listen to BroadcastChannel for multi-window browser fallback
  useEffect(() => {
    try {
      const ch = new BroadcastChannel('liveclass-projector');
      ch.onmessage = (ev) => {
        applySyncPayload(ev.data as ProjectorSyncPayload);
      };
      return () => ch.close();
    } catch {
      return undefined;
    }
  }, [applySyncPayload]);

  // Subscribe directly via WebSocket for real-time updates
  useLectureSocket(sessionId, (evt) => {
    if (evt.event_type === 'layout_updated') {
      applySyncPayload({
        canonical_document: evt.payload?.canonical_document as CanonicalLectureDocument | undefined,
        layout_frozen: typeof evt.payload?.layout_frozen === 'boolean' ? evt.payload.layout_frozen : undefined,
        active_board_index:
          typeof evt.payload?.active_board_index === 'number' ? evt.payload.active_board_index : undefined,
        manual_overrides: evt.payload?.manual_layout_overrides as Record<string, LayoutTemplateKind> | undefined,
      });
    } else if (evt.event_type === 'screen_state_updated') {
      const nextScreen = evt.payload?.screen_state as ScreenOrchestrationState | undefined;
      if (nextScreen) {
        setDocument((prev) => (prev ? { ...prev, screen_state: nextScreen } : prev));
        if (nextScreen.last_action === 'next_topic' && typeof nextScreen.active_board_index === 'number') {
          setActiveBoardIndex(nextScreen.active_board_index);
        }
      }
    } else if (evt.event_type === 'content_generated' && sessionId) {
      fetchLatest(sessionId);
    }
  });

  const screenState = document?.screen_state;
  const projectorZoom = Math.max(0.85, Math.min(1.25, Number(screenState?.zoom_level || 1.0)));

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-white to-brand-blush/40 px-6 py-5 text-ink-primary">
      <div className="mx-auto max-w-[1440px]">
        {/* Clean Minimal Projector Masthead */}
        <div className="mb-6 flex items-center justify-between border-b border-brand-teaRose/50 pb-3 text-xs text-ink-muted">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand-roseGold" />
            <span className="font-display font-bold tracking-wide text-ink-primary">
              LIVECLASS AI · Smart Digital Board
            </span>
            {screenState?.focused_concept_title && (
              <span className="rounded-full bg-brand-blush px-2.5 py-0.5 text-[11px] font-semibold text-brand-roseGold border border-brand-teaRose/50">
                Focus: {screenState.focused_concept_title}
              </span>
            )}
          </div>
          <div>
            {document?.metadata?.institution_name && (
              <span className="font-medium text-brand-roseGold">
                {document.metadata.institution_name}
              </span>
            )}
          </div>
        </div>

        <div
          className="transition-transform duration-300 origin-top"
          style={{ transform: `scale(${projectorZoom})` }}
        >
          <IDLEBoardComposer
            document={document}
            projectorMode
            layoutFrozen={layoutFrozen}
            activeBoardIndex={activeBoardIndex}
            manualOverrides={manualOverrides}
            onActiveBoardChange={(idx) => {
              lastLocalSwitchRef.current = Date.now();
              setActiveBoardIndex(idx);
              if (sessionId) {
                void api.updateLectureState(sessionId, { active_board_index: idx }).catch(() => {});
              }
            }}
          />

          {screenState?.show_textbook_figure && (document?.textbook_figures?.length || 0) > 0 && (
            <div className="mt-5 rounded-2xl border border-brand-teaRose bg-white p-4 shadow-card">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-brand-roseGold">
                Original Textbook Reference Figures (Verified Source)
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {document!.textbook_figures!.slice(0, 2).map((fig) => (
                  <div key={fig.id} className="rounded-xl border border-brand-teaRose/50 bg-brand-blush/20 p-3">
                    <div className="text-[11px] font-semibold text-ink-primary mb-1.5">
                      {fig.figure_label} · Page {fig.page_number}
                    </div>
                    <img
                      src={`${getApiBaseUrl()}${fig.image_url}`}
                      alt={fig.caption || fig.figure_label}
                      className="max-h-56 w-full object-contain rounded-lg bg-white p-1"
                    />
                    {fig.caption && <p className="mt-1.5 text-[11px] text-ink-secondary">{fig.caption}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
