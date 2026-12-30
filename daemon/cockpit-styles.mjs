/**
 * Next-Gen Stylesheet for Exoskeleton Hub & Artifact Workbench (`daemon/cockpit-styles.mjs`).
 *
 * Light: Warm Editorial / Porcelain  |  Dark: Obsidian Velvet
 * Zero external CDN, zero colored emoji, hairline borders, layered soft shadows,
 * full-width adaptive CSS (@media + @container), and 420px embedded host Sentinel Mode.
 *
 * Aggregator entry combining tokens, resize guard, base shell, views/desk, and live/workflows layers.
 */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { renderCockpitBaseStyles } from "./cockpit-styles-base.mjs";
import { renderCockpitViewsStyles } from "./cockpit-styles-views.mjs";
import { renderCockpitLiveStyles } from "./cockpit-styles-live.mjs";

export function renderCockpitStyles() {
  return `${renderCockpitTokenStyles()}

  /* ==========================================================================
     0. RESIZE GUARD
     ========================================================================== */
  body.is-resizing,
  body.is-resizing * {
    user-select: none !important;
    cursor: col-resize !important;
  }
  body.is-resizing.is-resizing-row,
  body.is-resizing.is-resizing-row * {
    cursor: row-resize !important;
  }
  body.is-resizing iframe {
    pointer-events: none !important;
  }

${renderCockpitBaseStyles()}
${renderCockpitViewsStyles()}
${renderCockpitLiveStyles()}
`;
}
