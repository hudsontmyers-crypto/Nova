const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("novaSettings", {
  get: () => ipcRenderer.invoke("settings:get"),
  save: (data) => ipcRenderer.invoke("settings:save", data),
});
