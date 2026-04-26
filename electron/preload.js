/**
 * electron/preload.js
 * Context bridge: expose API terbatas dari main process ke renderer
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getAppVersion: () => ipcRenderer.invoke('app-version'),
  getBackendUrl: () => ipcRenderer.invoke('backend-url'),
});
