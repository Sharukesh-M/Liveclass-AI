import { BrowserWindow, screen } from 'electron';
import path from 'path';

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

    const hashRoute = `#projector?sessionId=${encodeURIComponent(opts.sessionId)}`;

    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.setBounds(target.bounds);
      if (opts.fullscreen && target.id !== primary.id) {
        this.projectorWin.setFullScreen(true);
      }
      this.projectorWin.focus();
      return { open: true, displayLabel: target.label || 'Projector' };
    }

    this.projectorWin = new BrowserWindow({
      x: target.bounds.x + 24,
      y: target.bounds.y + 24,
      width: Math.min(1280, target.bounds.width),
      height: Math.min(800, target.bounds.height),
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

    if (this.devServerUrl) {
      this.projectorWin.loadURL(`${this.devServerUrl}/${hashRoute}`);
    } else {
      this.projectorWin.loadFile(this.distIndexPath, { hash: hashRoute.slice(1) });
    }

    this.projectorWin.on('closed', () => {
      this.projectorWin = null;
    });

    return { open: true, displayLabel: target.label || 'Projector' };
  }

  closeProjector(): void {
    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.close();
    }
    this.projectorWin = null;
  }

  sendUpdate(payload: unknown): void {
    if (this.projectorWin && !this.projectorWin.isDestroyed()) {
      this.projectorWin.webContents.send('projector:update', payload);
    }
  }
}
