const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nova", {
  onState: (callback) => ipcRenderer.on("assistant-state", (_event, state) => callback(state)),
});
