/**
 * Lightweight persisted settings store for the desktop shell (`desktop-settings.json`).
 * Always respects `EXOSKELETON_HOME` isolation so tests never touch user data.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_DESKTOP_SETTINGS = Object.freeze({
  version: 1,
  autoLaunch: false,
  edgeTabVisible: true,
  edgeTabYRatio: 0.48,
  shortcut: "Alt+Space",
  closeToTray: true,
});

function clampRatio(v, fallback = 0.48) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.08, Math.min(0.92, Number(n.toFixed(4))));
}

export function normalizeShortcut(raw, fallback = "Alt+Space") {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 48 || /[\r\n\0]/.test(s)) return fallback;
  return s;
}

function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    autoLaunch: typeof src.autoLaunch === "boolean" ? src.autoLaunch : DEFAULT_DESKTOP_SETTINGS.autoLaunch,
    edgeTabVisible: typeof src.edgeTabVisible === "boolean" ? src.edgeTabVisible : DEFAULT_DESKTOP_SETTINGS.edgeTabVisible,
    edgeTabYRatio: clampRatio(src.edgeTabYRatio, DEFAULT_DESKTOP_SETTINGS.edgeTabYRatio),
    shortcut: normalizeShortcut(src.shortcut, DEFAULT_DESKTOP_SETTINGS.shortcut),
    closeToTray: typeof src.closeToTray === "boolean" ? src.closeToTray : DEFAULT_DESKTOP_SETTINGS.closeToTray,
  };
}

function atomicWriteJson(filePath, obj) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
  renameSync(tmp, filePath);
}

export function createDesktopSettingsStore(exoHome) {
  const filePath = join(exoHome, "desktop-settings.json");

  function load() {
    if (!existsSync(filePath)) return { ...DEFAULT_DESKTOP_SETTINGS };
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      return sanitizeSettings(parsed);
    } catch {
      return { ...DEFAULT_DESKTOP_SETTINGS };
    }
  }

  let current = load();

  function get() {
    return { ...current };
  }

  function update(patch = {}) {
    current = sanitizeSettings({ ...current, ...(patch && typeof patch === "object" ? patch : {}) });
    try {
      atomicWriteJson(filePath, { ...current, updatedAt: new Date().toISOString() });
    } catch {
      // Best-effort persistence
    }
    return get();
  }

  return {
    filePath,
    get,
    update,
    reload() {
      current = load();
      return get();
    },
  };
}
