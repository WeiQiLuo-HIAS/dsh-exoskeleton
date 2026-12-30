"use strict";
/**
 * Native Node ESM dynamic-import bridge (`daemon/live-hot-import.cjs`).
 *
 * Loaded via `node:module`'s `createRequire` so dynamic `import(fileUrl)` always
 * runs on Node's real ESM loader and honors `registerHooks` transitive cache-busting
 * identically in both production/dev Node daemons and Vitest runners.
 */
exports.nativeImport = (url) => import(url);
