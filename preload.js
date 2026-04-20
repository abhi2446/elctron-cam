// keep it EMPTY or minimal
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cameraApp', {
  getPreviewUrl: (rtspUrl) => ipcRenderer.invoke('preview:get-url', rtspUrl),
  startRecording: (rtspUrl) => ipcRenderer.invoke('recording:start', rtspUrl),
  stopRecording: () => ipcRenderer.invoke('recording:stop'),
  onPreviewError: (callback) => ipcRenderer.on('preview-error', (_event, message) => callback(message)),
  onRecordingError: (callback) => ipcRenderer.on('recording-error', (_event, message) => callback(message))
});