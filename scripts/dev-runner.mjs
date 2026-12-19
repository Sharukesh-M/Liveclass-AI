import { execSync, spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function clearStalePorts(ports) {
  for (const port of ports) {
    try {
      if (process.platform === 'win32') {
        const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const pids = new Set(
          out
            .split(/\r?\n/)
            .map((line) => line.trim().split(/\s+/).pop())
            .filter((p) => p && /^\d+$/.test(p) && p !== '0'),
        );
        for (const pid of pids) {
          try {
            execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
          } catch {
            // ignore
          }
        }
      } else {
        const out = execSync(`lsof -ti :${port}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const pids = out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((p) => p && /^\d+$/.test(p) && Number(p) !== process.pid);
        for (const pid of pids) {
          try {
            process.kill(Number(pid), 'SIGKILL');
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // port is already free
    }
  }
}

clearStalePorts([8765, 8766]);

const backend = spawn(
  process.platform === 'win32'
    ? path.join(rootDir, 'backend', '.venv', 'Scripts', 'uvicorn.exe')
    : path.join(rootDir, 'backend', '.venv', 'bin', 'uvicorn'),
  ['app.main:app', '--app-dir', path.join(rootDir, 'backend'), '--host', '127.0.0.1', '--port', '8765'],
  { stdio: 'inherit' },
);

const desktop = spawn(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['--prefix', path.join(rootDir, 'desktop'), 'run', 'dev'],
  {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, LIVECLASS_EXTERNAL_BACKEND: '1' },
  },
);

let shuttingDown = false;
const shutdown = (exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    backend.kill('SIGTERM');
  } catch {
    // ignore
  }
  try {
    desktop.kill('SIGTERM');
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      backend.kill('SIGKILL');
    } catch {
      // ignore
    }
    clearStalePorts([8765, 8766]);
    process.exit(exitCode);
  }, 600);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
desktop.on('exit', (code) => shutdown(code ?? 0));
