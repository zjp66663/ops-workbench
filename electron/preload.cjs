// 安全桥：只暴露窗口控制相关的最小 API 给界面。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  isMaximized: () => ipcRenderer.sendSync('window:is-maximized'),
  onMaximized: (callback) => {
    const listener = (_event, value) => callback(Boolean(value));
    ipcRenderer.on('window:maximized', listener);
    return () => ipcRenderer.removeListener('window:maximized', listener);
  },
  clipboardRead: () => ipcRenderer.invoke('clipboard:read'),
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard:write', text),
  openPath: (path) => ipcRenderer.invoke('file:open-path', path),
  showItemInFolder: (path) => ipcRenderer.invoke('file:show-in-folder', path),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  pickFile: (options) => ipcRenderer.invoke('dialog:pick-file', options),
  saveFile: (options) => ipcRenderer.invoke('dialog:save-file', options),
  readFile: (options) => ipcRenderer.invoke('dialog:read-file', options),
  startUpdate: (payload) => ipcRenderer.invoke('update:start', payload),
  installDownloadedUpdate: (path) => ipcRenderer.invoke('update:install', path),
  onUpdateProgress: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('update:progress', listener);
    return () => ipcRenderer.removeListener('update:progress', listener);
  },
});
