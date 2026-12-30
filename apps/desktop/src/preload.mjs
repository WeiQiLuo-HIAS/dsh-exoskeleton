/**
 * Secure preload bridge for Main, Peek, and Corner Decision windows (`apps/desktop/src/preload.mjs`).
 * Enforces contextIsolation with zero Node exposure to renderer pages.
 */
import { contextBridge, ipcRenderer, webUtils } from "electron";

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
const closeWindow = () => ipcRenderer.invoke("exo:window:close");
const quitApp = (opts) => ipcRenderer.invoke("exo:window:quit", opts && opts.force === true ? { force: true } : { force: false });
const openMainWindow = () => ipcRenderer.invoke("exo:window:open-main");

function sanitizePickerOptions(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  if (typeof raw.title === "string" && raw.title.trim()) out.title = raw.title.trim().slice(0, 80);
  if (typeof raw.defaultPath === "string" && raw.defaultPath.trim()) out.defaultPath = raw.defaultPath.trim().slice(0, 600);
  if (typeof raw.buttonLabel === "string" && raw.buttonLabel.trim()) out.buttonLabel = raw.buttonLabel.trim().slice(0, 32);
  if (raw.readText === true) out.readText = true;
  if (typeof raw.maxBytes === "number" && Number.isFinite(raw.maxBytes)) out.maxBytes = raw.maxBytes;
  if (Array.isArray(raw.filters)) {
    out.filters = raw.filters
      .filter((f) => f && typeof f === "object" && Array.isArray(f.extensions))
      .slice(0, 12)
      .map((f) => ({
        name: typeof f.name === "string" ? f.name.slice(0, 64) : "文件",
        extensions: f.extensions.map((ext) => String(ext || "")).slice(0, 24),
      }));
  }
  return out;
}

const desktopBridge = Object.freeze({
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
  closeWindow,
  quitApp,
  openMainWindow,

  togglePeekWindow: () => ipcRenderer.invoke("exo:peek:toggle"),
  hidePeekWindow: () => ipcRenderer.invoke("exo:peek:hide"),
  setPeekBlurLocked: (locked) => ipcRenderer.invoke("exo:peek:set-blur-lock", Boolean(locked)),
  dismissCornerDecision: () => ipcRenderer.invoke("exo:corner:dismiss"),

  pickDirectory: (opts) => ipcRenderer.invoke("exo-desktop:pick-directory", sanitizePickerOptions(opts)),
  pickFile: (opts) => ipcRenderer.invoke("exo-desktop:pick-file", sanitizePickerOptions(opts)),
  getPathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === "function" && file) {
        return String(webUtils.getPathForFile(file) || "");
      }
    } catch {
      // ignore unsupported or synthetic File objects
    }
    return typeof file?.path === "string" ? file.path : "";
  },

  openExternal: (url) => {
    if (!isSafeExternalUrl(url)) {
      return Promise.resolve({ ok: false, error: "仅支持打开 http、https 或 exo 链接" });
    }
    return ipcRenderer.invoke("exo:shell:open-external", String(url).trim());
  },
  copyText: (text) => ipcRenderer.invoke("exo:clipboard:write", String(text ?? "")),

  getSettings: () => ipcRenderer.invoke("exo:settings:get"),
  getAutoLaunch: () => ipcRenderer.invoke("exo-desktop:get-auto-launch"),
  setAutoLaunch: (enabled) => ipcRenderer.invoke("exo-desktop:set-auto-launch", Boolean(enabled)),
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

  onAutoLaunchChanged: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => {
      try {
        cb(payload);
      } catch {
        // isolate renderer callback errors
      }
    };
    ipcRenderer.on("exo:auto-launch-changed", listener);
    return () => {
      ipcRenderer.removeListener("exo:auto-launch-changed", listener);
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

  onStatusChanged: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => {
      try {
        cb(payload);
      } catch {
        // isolate renderer callback errors
      }
    };
    ipcRenderer.on("exo:status-changed", listener);
    return () => {
      ipcRenderer.removeListener("exo:status-changed", listener);
    };
  },

  onSystemResume: (cb) => {
    if (typeof cb !== "function") return () => {};
    const listener = (_event, payload) => {
      try {
        cb(payload);
      } catch {
        // isolate renderer callback errors
      }
    };
    ipcRenderer.on("exo:system-resume", listener);
    return () => {
      ipcRenderer.removeListener("exo:system-resume", listener);
    };
  },
});

ipcRenderer.on("exo:system-resume", (_event, payload) => {
  try {
    window.dispatchEvent(new CustomEvent("exo:system-resume", { detail: payload || {} }));
  } catch {
    // ignore before DOM ready
  }
});

contextBridge.exposeInMainWorld("__EXO_DESKTOP__", desktopBridge);
contextBridge.exposeInMainWorld("exoskeletonDesktop", desktopBridge);
