const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('mctuber', {
  system: process.platform,
  load: () => ipcRenderer.invoke('load'),
  save: (settings) => ipcRenderer.invoke('save', settings),
  pickBackground: (label) => ipcRenderer.invoke('pick-background', label),
  dropBackground: (file) => ipcRenderer.invoke('use-background', webUtils.getPathForFile(file)),
  fetchBackground: (address) => ipcRenderer.invoke('fetch-background', address),
  removeBackground: () => ipcRenderer.invoke('remove-background'),
  toggleOutput: (label) => ipcRenderer.invoke('toggle-output', label),
  changeCamera: (order) => ipcRenderer.invoke('change-camera', order),
  cameraSize: (size) => ipcRenderer.invoke('camera-size', size),
  fetchSkin: (name) => ipcRenderer.invoke('fetch-skin', name),
  listCapes: () => ipcRenderer.invoke('list-capes'),
  fetchCape: (hash) => ipcRenderer.invoke('fetch-cape', hash),
  recordOpen: (ext) => ipcRenderer.invoke('record-open', ext),
  recordWrite: (bytes) => ipcRenderer.invoke('record-write', bytes),
  recordClose: () => ipcRenderer.invoke('record-close'),
  showVideo: (file) => ipcRenderer.invoke('show-video', file),
  copy: (text) => ipcRenderer.invoke('copy', text),
  publish: (name, data) => ipcRenderer.send('publish', name, data),
  onStatus: (listener) => {
    ipcRenderer.on('status', (_event, status) => listener(status));
    ipcRenderer.invoke('status');
  },
});
