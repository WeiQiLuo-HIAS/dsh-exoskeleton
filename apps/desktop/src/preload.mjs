/**
 * Secure preload bridge for Main, Peek, and Corner Decision windows (`apps/desktop/src/preload.mjs`).
 * Enforces contextIsolation with zero Node exposure to renderer pages.
 */
import { contextBridge, ipcRenderer } from "electron";

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "exo:"]);

function isSafeExternalUrl(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return false;
  try {
    const parsed = new URL(s);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

const versionArg = process.argv.find((a) => typeof a === "string" && a.startsWith("--exo-version="));
const appVersion = versionArg ? versionArg.slice("--exo-version=".length) : "0.7.0";

const minimizeWindow = () => ipcRenderer.invoke("exo:window:minimize");
const toggleMaximizeWindow = () => ipcRenderer.invoke("exo:window:toggle-maximize");
const closeToTray = () => ipcRenderer.invoke("exo:window:close-to-tray");
const openMainWindow = () => ipcRenderer.invoke("exo:window:open-main");

contextBridge.exposeInMainWorld("__EXO_DESKTOP__", Object.freeze({
  isDesktopApp: true,
  platform: process.platform,
  version: appVersion,

  minimizeWindow,
  toggleMaximizeWindow,
  toggleMaximize: toggleMaximizeWindow,
  maximizeWindow: toggleMaximizeWindow,
  closeToTray,
  hideToEdge: closeToTray,
  closeToSide: closeToTray,
  hideWindow: closeToTray,
  closeWindow: closeToTray,
  openMainWindow,

  togglePeekWindow: () => ipcRenderer.invoke("exo:peek:toggle"),
  hidePeekWindow: () => ipcRenderer.invoke("exo:peek:hide"),
  dismissCornerDecision: () => ipcRenderer.invoke("exo:corner:dismiss"),

  openExternal: (url) => {
    if (!isSafeExternalUrl(url)) {
      return Promise.resolve({ ok: false, error: "仅支持打开 http、https 或 exo 链接" });
    }
    return ipcRenderer.invoke("exo:shell:open-external", String(url).trim());
  },
  copyText: (text) => ipcRenderer.invoke("exo:clipboard:write", String(text ?? "")),

  getSettings: () => ipcRenderer.invoke("exo:settings:get"),
  setAutoLaunch: (enabled) => ipcRenderer.invoke("exo:settings:set-auto-launch", Boolean(enabled)),
  setEdgeTabVisible: (visible) => ipcRenderer.invoke("exo:settings:set-edge-tab-visible", Boolean(visible)),
  setShortcut: (accelerator) => ipcRenderer.invoke("exo:settings:set-shortcut", String(accelerator ?? "")),

  checkForUpdate: () => ipcRenderer.invoke("exo:update:check"),

  onThemeChanged: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => {
      try {
        cb(payload);
      } catch {
        // isolate renderer callback errors
      }
    };
    ipcRenderer.on("exo:theme-changed", listener);
    return () => {
      ipcRenderer.removeListener("exo:theme-changed", listener);
    };
  },

  onPeekDrop: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => {
      try {
        cb(payload);
      } catch {
        // isolate renderer callback errors
      }
    };
    ipcRenderer.on("exo:peek-drop", listener);
    return () => {
      ipcRenderer.removeListener("exo:peek-drop", listener);
    };
  },
}));
