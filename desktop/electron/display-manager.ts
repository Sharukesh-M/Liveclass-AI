import { BrowserWindow, screen } from 'electron';

export interface ElectronDisplayInfo {
  id: string;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
  scaleFactor: number;
}

export class ProjectorDisplayManager {
  private projectorWin: BrowserWindow | null = null;
  private currentSessionId: string | null = null;
  private lastPayload: unknown = null;
  private devServerUrl: string | undefined;
  private distIndexPath: string;
  private preloadPath: string;

  constructor(opts: { devServerUrl?: string; distIndexPath: string; preloadPath: string }) {
    this.devServerUrl = opts.devServerUrl;
    this.distIndexPath = opts.distIndexPath;
    this.preloadPath = opts.preloadPath;
  }

  getDisplays(): ElectronDisplayInfo[] {
    const primary = screen.getPrimaryDisplay();
    return screen.getAllDisplays().map((d, idx) => ({
      id: String(d.id),
      label: d.label || (d.id === primary.id ? 'Laptop Primary Display' : `External Projector ${idx}`),
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      isPrimary: d.id === primary.id,
      scaleFactor: d.scaleFactor,
    }));
  }

  private loadProjectorRoute(sessionId: string): void {
    if (!this.projectorWin || this.projectorWin.isDestroyed()) return;
    const hashRoute = `#projector?sessionId=${encodeURIComponent(sessionId)}`;
    if (this.devServerUrl) {
      this.projectorWin.loadURL(`${this.devServerUrl}/${hashRoute}`);
    } else {
      this.projectorWin.loadFile(this.distIndexPath, { hash: hashRoute.slice(1) });
    }
  }

  openProjector(opts: { sessionId: string; displayId?: string; fullscreen?: boolean }): {
    open: boolean;
    displayLabel: string;
  } {
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const target =
      displays.find((d) => String(d.id) === opts.displayId) ||
      displays.find((d) => d.id !== primary.id) ||
      primary;

    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.setBounds({
        x: target.bounds.x + (target.id === primary.id ? 40 : 0),
        y: target.bounds.y + (target.id === primary.id ? 40 : 0),
        width: target.id === primary.id ? Math.min(1280, target.bounds.width - 80) : target.bounds.width,
        height: target.id === primary.id ? Math.min(780, target.bounds.height - 80) : target.bounds.height,
      });
      if (opts.fullscreen && target.id !== primary.id) {
        this.projectorWin.setFullScreen(true);
      }
      if (this.currentSessionId !== opts.sessionId) {
        this.currentSessionId = opts.sessionId;
        this.loadProjectorRoute(opts.sessionId);
      } else if (this.lastPayload) {
        this.projectorWin.webContents.send('projector:update', this.lastPayload);
      }
      this.projectorWin.show();
      this.projectorWin.focus();
      return { open: true, displayLabel: target.label || 'Projector' };
    }

    this.currentSessionId = opts.sessionId;
    this.projectorWin = new BrowserWindow({
      x: target.bounds.x + (target.id === primary.id ? 40 : 0),
      y: target.bounds.y + (target.id === primary.id ? 40 : 0),
      width: target.id === primary.id ? Math.min(1280, target.bounds.width - 80) : target.bounds.width,
      height: target.id === primary.id ? Math.min(780, target.bounds.height - 80) : target.bounds.height,
      fullscreen: Boolean(opts.fullscreen && target.id !== primary.id),
      autoHideMenuBar: true,
      title: 'LIVECLASS AI — Classroom Projector Board',
      backgroundColor: '#FFFFFF',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    this.projectorWin.webContents.on('did-finish-load', () => {
      if (this.lastPayload && this.projectorWin && !this.projectorWin.isDestroyed()) {
        this.projectorWin.webContents.send('projector:update', this.lastPayload);
      }
    });

    this.loadProjectorRoute(opts.sessionId);

    this.projectorWin.on('closed', () => {
      this.projectorWin = null;
      this.currentSessionId = null;
    });

    return { open: true, displayLabel: target.label || 'Projector' };
  }

  closeProjector(): void {
    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.close();
    }
    this.projectorWin = null;
    this.currentSessionId = null;
  }

  sendUpdate(payload: unknown): void {
    this.lastPayload = payload;
    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.webContents.send('projector:update', payload);
    }
  }
}
