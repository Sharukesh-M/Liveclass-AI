import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('liveclassElectron', {
  getDisplays: () => ipcRenderer.invoke('displays:list'),
  openProjector: (opts: { sessionId: string; displayId?: string; fullscreen?: boolean }) =>
    ipcRenderer.invoke('projector:open', opts),
  closeProjector: () => ipcRenderer.invoke('projector:close'),
  sendProjectorUpdate: (payload: unknown) => ipcRenderer.send('projector:push-update', payload),
  onProjectorUpdate: (cb: (payload: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown) => cb(data);
    ipcRenderer.on('projector:update', listener);
    return () => ipcRenderer.removeListener('projector:update', listener);
  },
  onDisplaysChanged: (cb: (displays: unknown[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, displays: unknown[]) => cb(displays);
    ipcRenderer.on('displays:changed', listener);
    return () => ipcRenderer.removeListener('displays:changed', listener);
  },
});
