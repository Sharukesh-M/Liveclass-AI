import type { CanonicalLectureDocument, DisplayInfo } from './liveclass';

export interface LiveclassElectronAPI {
  getDisplays: () => Promise<DisplayInfo[]>;
  openProjector: (opts: {
    sessionId: string;
    displayId?: string;
    fullscreen?: boolean;
  }) => Promise<{ open: boolean; displayLabel?: string }>;
  closeProjector: () => Promise<void>;
  sendProjectorUpdate: (payload: {
    canonical_document: CanonicalLectureDocument;
    layout_frozen: boolean;
  }) => void;
  onProjectorUpdate: (
    cb: (payload: {
      canonical_document?: CanonicalLectureDocument;
      layout_frozen?: boolean;
    }) => void,
  ) => () => void;
  onDisplaysChanged: (cb: (displays: DisplayInfo[]) => void) => () => void;
}

declare global {
  interface Window {
    liveclassElectron?: LiveclassElectronAPI;
  }
}
