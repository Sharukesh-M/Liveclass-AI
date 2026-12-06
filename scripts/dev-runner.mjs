import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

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
    env: { ...process.env, LIVECLASS_EXTERNAL_BACKEND: '1' },
  },
);

const shutdown = () => {
  backend.kill();
  desktop.kill();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
desktop.on('exit', (code) => {
  backend.kill();
  process.exit(code ?? 0);
});
