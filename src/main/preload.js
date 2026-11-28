"use strict";
// Preload for the local shell UI only. Google service views run with no
// preload at all (sandboxed, context-isolated) — a smaller surface than
// ytmdesktop, which injects hooks into YTM because it drives the player.
const { contextBridge, ipcRenderer } = require("electron");

const on = (channel, fn) => {
  const listener = (_e, ...args) => fn(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.off(channel, listener);
};

contextBridge.exposeInMainWorld("suite", {
  getState: () => ipcRenderer.invoke("shell:get-state"),
  switchTo: id => ipcRenderer.send("shell:switch", id),
  toggleSidebar: () => ipcRenderer.send("shell:toggle-sidebar"),
  toggleSidebarExpand: () => ipcRenderer.send("shell:toggle-sidebar-expand"),
  nav: action => ipcRenderer.send("shell:nav", action),
  setOverlay: open => ipcRenderer.send("shell:overlay", open),
  serviceMenu: id => ipcRenderer.send("shell:service-menu", id),
  saveSettings: s => ipcRenderer.invoke("shell:save-settings", s),
  clearData: () => ipcRenderer.invoke("shell:clear-data"),
  onState: fn => on("state", fn),
  onViewState: fn => on("view-state", fn),
  onFullscreen: fn => on("fullscreen", fn)
});
