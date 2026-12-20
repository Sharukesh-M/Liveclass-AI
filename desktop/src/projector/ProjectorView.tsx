import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Maximize2, Minimize2, Shrink, ZoomIn, ZoomOut } from 'lucide-react';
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
  const [localZoom, setLocalZoom] = useState<number | null>(null);
  const [fitToScreen, setFitToScreen] = useState(true);
  const [cleanPresentation, setCleanPresentation] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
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
  const baseZoom = localZoom ?? Number(screenState?.zoom_level || 1.0);
  const projectorZoom = Math.max(0.75, Math.min(1.4, baseZoom));

  const toggleFullscreen = async () => {
    try {
      if (!window.document.fullscreenElement) {
        await window.document.documentElement.requestFullscreen?.();
        setIsFullscreen(true);
      } else {
        await window.document.exitFullscreen?.();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore if Electron window manages fullscreen natively
    }
  };

  return (
    <div
      data-testid="clean-projector-view"
      className="min-h-screen bg-[#111A17] px-5 py-4 text-[#F4F7F2] flex flex-col"
    >
      <div className={`mx-auto w-full ${fitToScreen ? 'max-w-[1460px]' : 'max-w-none'} flex-1 flex flex-col`}>
        {/* Ultra-Clean Presentation Bar (can be hidden completely via Clean Presentation toggle) */}
        {!cleanPresentation ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#C7D2CC]">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-[#F6A6BC]" />
              <span className="font-display font-semibold tracking-wide text-[#F4F7F2]">
                LIVECLASS AI · Smart Digital Board
              </span>
              {document?.metadata?.institution_name && (
                <span className="text-[#93C5FD]/80">· {document.metadata.institution_name}</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLocalZoom((z) => Math.max(0.75, Number(((z ?? projectorZoom) - 0.1).toFixed(2))))}
                className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/15"
                title="Zoom Out"
                aria-label="Projector zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="px-1 font-mono text-[11px]">{Math.round(projectorZoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setLocalZoom((z) => Math.min(1.4, Number(((z ?? projectorZoom) + 0.1).toFixed(2))))}
                className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/15"
                title="Zoom In"
                aria-label="Projector zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFitToScreen((f) => !f);
                  setLocalZoom(1.0);
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                  fitToScreen ? 'border-[#93C5FD]/50 bg-white/10 text-[#93C5FD]' : 'border-white/15 bg-white/5'
                }`}
                title="Fit to screen"
              >
                <Shrink className="h-3.5 w-3.5" />
                Fit
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] hover:bg-white/15"
                title="Toggle Fullscreen"
              >
                {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                Fullscreen
              </button>
              <button
                type="button"
                onClick={() => setCleanPresentation(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] hover:bg-white/15"
                title="Hide presentation bar"
              >
                <EyeOff className="h-3.5 w-3.5" />
                Clean Mode
              </button>
            </div>
          </div>
        ) : (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              onClick={() => setCleanPresentation(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/40 px-2 py-0.5 text-[10px] text-white/70 hover:text-white"
            >
              <Eye className="h-3 w-3" /> Show Controls
            </button>
          </div>
        )}

        <div
          className="transition-transform duration-300 origin-top flex-1"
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
            <div className="mt-5 rounded-2xl border border-[#757D79] bg-[#182420] p-4">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#93C5FD]">
                Textbook Reference Figure
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {document!.textbook_figures!.slice(0, 2).map((fig) => (
                  <div key={fig.id} className="rounded-xl border border-white/15 bg-black/25 p-3">
                    <div className="text-[11px] font-semibold text-[#F4F7F2] mb-1.5">
                      {fig.figure_label} · Page {fig.page_number}
                    </div>
                    <img
                      src={`${getApiBaseUrl()}${fig.image_url}`}
                      alt={fig.caption || fig.figure_label}
                      className="max-h-56 w-full object-contain rounded-lg bg-white p-1"
                    />
                    {fig.caption && <p className="mt-1.5 text-[11px] text-[#C7D2CC]">{fig.caption}</p>}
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
