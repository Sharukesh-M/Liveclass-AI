import { useCallback } from 'react';
import { api } from '@/services/api';
import type { CanonicalLectureDocument, ScreenOrchestrationState } from '@/types/liveclass';

export const DEFAULT_SCREEN_STATE: ScreenOrchestrationState = {
  mode: 'hybrid',
  adaptation_paused: false,
  layout_locked: false,
  view_mode: 'detail',
  zoom_level: 1.0,
  focused_concept_id: null,
  focused_concept_title: '',
  active_board_index: 0,
  show_complete_graph: false,
  show_textbook_figure: false,
  collapsed_section_ids: [],
  last_action: 'initialized',
  last_action_reason: 'Hybrid adaptive screen ready',
};

export function useAdaptiveScreen(
  sessionId: string | null | undefined,
  canonical: CanonicalLectureDocument | null,
  onCanonicalUpdate: (nextState: ScreenOrchestrationState) => void,
) {
  const sendControl = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!sessionId) return null;
      const next = await api.updateScreenControl(sessionId, payload);
      onCanonicalUpdate(next);
      return next;
    },
    [sessionId, onCanonicalUpdate],
  );

  const screenState: ScreenOrchestrationState =
    (canonical?.screen_state as ScreenOrchestrationState | undefined) || DEFAULT_SCREEN_STATE;

  return {
    screenState,
    setMode: (mode: 'automatic' | 'voice' | 'hybrid') => sendControl({ mode }),
    togglePause: () => sendControl({ adaptation_paused: !screenState.adaptation_paused }),
    toggleLock: () => sendControl({ layout_locked: !screenState.layout_locked }),
    zoomIn: () => sendControl({ zoom_level: Math.min(1.5, Number(screenState.zoom_level || 1) + 0.15) }),
    zoomOut: () => sendControl({ zoom_level: Math.max(0.75, Number(screenState.zoom_level || 1) - 0.15) }),
    setViewMode: (view_mode: ScreenOrchestrationState['view_mode']) => sendControl({ view_mode }),
    undo: () => sendControl({ undo: true }),
    focusConcept: (conceptId: string | null, title = '') =>
      sendControl({ focused_concept_id: conceptId, focused_concept_title: title, view_mode: 'detail' }),
    runVoiceCommand: (voice_command: string) => sendControl({ voice_command }),
  };
}
