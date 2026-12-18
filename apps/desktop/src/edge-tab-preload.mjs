/**
 * Minimal-privilege preload for the floating Edge Tab window (`apps/desktop/src/edge-tab-preload.mjs`).
 */
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("__EXO_EDGE_TAB__", Object.freeze({
  togglePeek: () => ipcRenderer.send("exo:edge-tab:toggle-peek"),
  openPeekWithDrop: (payload) => ipcRenderer.send("exo:edge-tab:open-peek-drop", payload),
  moveY: (screenY) => ipcRenderer.send("exo:edge-tab:move-y", Number(screenY)),
  commitY: () => ipcRenderer.send("exo:edge-tab:commit-y"),
  showContextMenu: () => ipcRenderer.send("exo:edge-tab:context-menu"),
  resolveDroppedPath: (file) => {
    try {
      return typeof webUtils?.getPathForFile === "function" ? webUtils.getPathForFile(file) : "";
    } catch {
      return "";
    }
  },
  onState: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, state) => {
      try {
        cb(state);
      } catch {
        // ignore
      }
    };
    ipcRenderer.on("exo:edge-tab:state", listener);
    return () => {
      ipcRenderer.removeListener("exo:edge-tab:state", listener);
    };
  },
}));
