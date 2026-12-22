import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { ProjectorDisplayManager } from './display-manager';

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
let projectorManager: ProjectorDisplayManager | null = null;

function isBackendHealthy(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:8765/api/health', { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForBackend(maxWaitMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    if (await isBackendHealthy()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

function resolvePythonExecutable(): { cmd: string; cwd: string; args: string[] } | null {
  const isPacked = app.isPackaged;
  if (isPacked) {
    const bundledExe = path.join(process.resourcesPath, 'backend', 'liveclass-backend.exe');
    if (fs.existsSync(bundledExe)) {
      return { cmd: bundledExe, cwd: path.dirname(bundledExe), args: [] };
    }
    const backendDir = path.join(process.resourcesPath, 'backend');
    return {
      cmd: process.platform === 'win32' ? 'python' : 'python3',
      cwd: backendDir,
      args: ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8765'],
    };
  }

  const projectRoot = path.resolve(__dirname, '..', '..');
  const backendDir = path.join(projectRoot, 'backend');
  const venvPython =
    process.platform === 'win32'
      ? path.join(backendDir, '.venv', 'Scripts', 'python.exe')
      : path.join(backendDir, '.venv', 'bin', 'python');

  const pythonCmd = fs.existsSync(venvPython)
    ? venvPython
    : process.platform === 'win32'
      ? 'python'
      : 'python3';

  return {
    cmd: pythonCmd,
    cwd: backendDir,
    args: ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8765'],
  };
}

async function startBackendIfNeeded() {
  if (process.env.LIVECLASS_EXTERNAL_BACKEND === '1') {
    await waitForBackend(45000);
    return;
  }
  if (await isBackendHealthy()) {
    console.log('[backend] Already running on 127.0.0.1:8765');
    return;
  }
  const spec = resolvePythonExecutable();
  if (!spec) return;

  const spawnEnv: NodeJS.ProcessEnv = { ...process.env };
  if (app.isPackaged) {
    spawnEnv.STORAGE_DIR = path.join(app.getPath('userData'), 'storage');
  }

  backendProcess = spawn(spec.cmd, spec.args, {
    cwd: spec.cwd,
    env: spawnEnv,
    stdio: 'pipe',
    windowsHide: true,
  });

  backendProcess.stdout?.on('data', (d) => console.log(`[backend] ${d.toString().trim()}`));
  backendProcess.stderr?.on('data', (d) => console.error(`[backend] ${d.toString().trim()}`));
  backendProcess.on('exit', (code) => {
    console.log(`Backend process exited with code ${code}`);
    backendProcess = null;
  });

  await waitForBackend(45000);
}

function stopBackend() {
  if (backendProcess) {
    backendProcess.kill();
    backendProcess = null;
  }
}

function createMainWindow() {
  const preloadPath = path.join(__dirname, 'preload.js');
  const distIndexPath = path.join(__dirname, '..', 'dist', 'index.html');
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;

  projectorManager = new ProjectorDisplayManager({
    devServerUrl,
    distIndexPath,
    preloadPath,
  });

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1120,
    minHeight: 700,
    title: 'LIVECLASS AI',
    backgroundColor: '#FDFBFC',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(distIndexPath);
  }

  mainWindow.on('closed', () => {
    projectorManager?.closeProjector();
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  await startBackendIfNeeded();
  createMainWindow();

  ipcMain.handle('displays:list', () => projectorManager?.getDisplays() || []);
  ipcMain.handle('projector:open', (_ev, opts) => projectorManager?.openProjector(opts));
  ipcMain.handle('projector:close', () => projectorManager?.closeProjector());
  ipcMain.on('projector:push-update', (_ev, payload) => projectorManager?.sendUpdate(payload));

  const notifyDisplayChange = () => {
    if (mainWindow && !mainWindow.isDestroyed() && projectorManager) {
      mainWindow.webContents.send('displays:changed', projectorManager.getDisplays());
    }
  };
  screen.on('display-added', notifyDisplayChange);
  screen.on('display-removed', notifyDisplayChange);
  screen.on('display-metrics-changed', notifyDisplayChange);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  projectorManager?.closeProjector();
  stopBackend();
});

app.on('window-all-closed', () => {
  stopBackend();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
