/**
 * Next-Gen Stylesheet for Exoskeleton Hub & Artifact Workbench (`daemon/cockpit-styles.mjs`).
 *
 * Light: Warm Editorial / Porcelain  |  Dark: Obsidian Velvet
 * Zero external CDN, zero colored emoji, hairline borders, layered soft shadows,
 * full-width adaptive CSS (@media + @container), and 420px embedded host Sentinel Mode.
 */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";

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

  /* ==========================================================================
     1. RESET, TYPOGRAPHY & PRIMITIVES
     ========================================================================== */
  *, *::before, *::after { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    font-family: var(--exo-font-sans);
    font-size: 14px;
    line-height: 1.58;
    color: var(--exo-ink-primary);
    background: var(--exo-bg-canvas);
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    text-rendering: optimizeLegibility;
  }

  button, input, textarea, select {
    font-family: inherit;
    color: inherit;
  }
  button {
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    outline: none;
    transition:
      transform var(--exo-dur-fast) var(--exo-ease-out),
      background-color var(--exo-dur-fast) var(--exo-ease-out),
      border-color var(--exo-dur-fast) var(--exo-ease-out),
      color var(--exo-dur-fast) var(--exo-ease-out),
      box-shadow var(--exo-dur-fast) var(--exo-ease-out),
      opacity var(--exo-dur-fast) var(--exo-ease-out);
  }
  button:active:not(:disabled) { transform: scale(0.975); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button:disabled:active { transform: none; }
  input, textarea, select { outline: none; }

  svg.ic {
    width: 16px;
    height: 16px;
    stroke: currentColor;
    stroke-width: 1.55;
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    flex-shrink: 0;
    display: block;
  }
  svg.ic-xs { width: 13px; height: 13px; }
  svg.ic-sm { width: 15px; height: 15px; }
  svg.ic-md { width: 17px; height: 17px; }
  svg.ic-lg { width: 20px; height: 20px; }

  .hidden { display: none !important; }
  .exo-num { font-variant-numeric: tabular-nums; }
  .exo-mono { font-family: var(--exo-font-mono); font-variant-numeric: tabular-nums; }

  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--exo-border-subtle); border-radius: 99px; }
  ::-webkit-scrollbar-thumb:hover { background: var(--exo-border-strong); }

  /* Buttons */
  .exo-btn, .btn-primary, .btn-secondary, .btn-mini {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border-radius: var(--exo-radius-sm);
    font-weight: 520;
    line-height: 1;
    white-space: nowrap;
    flex-shrink: 0;
    border: 1px solid transparent;
  }
  .exo-btn, .btn-primary, .btn-secondary {
    height: 31px;
    padding: 0 13px;
    font-size: 12.5px;
  }
  .btn-mini {
    height: 27px;
    padding: 0 10px;
    font-size: 12px;
    border-radius: 7px;
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    border-color: var(--exo-border-subtle);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-xs);
  }
  .btn-mini:hover:not(:disabled) {
    background: var(--exo-bg-surface-hover);
    border-color: var(--exo-border-strong);
  }
  .btn-primary, .exo-btn-primary, .btn-mini.primary {
    background: var(--exo-action-primary-bg);
    color: var(--exo-action-primary-ink);
    border-color: transparent;
    box-shadow: var(--exo-shadow-xs);
  }
  .btn-primary:hover:not(:disabled), .exo-btn-primary:hover:not(:disabled), .btn-mini.primary:hover:not(:disabled) {
    background: var(--exo-action-primary-hover);
    box-shadow: var(--exo-shadow-sm);
  }
  .btn-secondary, .exo-btn-secondary {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    border-color: var(--exo-border-subtle);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-xs);
  }
  .btn-secondary:hover:not(:disabled), .exo-btn-secondary:hover:not(:disabled) {
    background: var(--exo-bg-surface-hover);
    border-color: var(--exo-border-strong);
  }
  .exo-btn-ghost {
    background: transparent;
    color: var(--exo-ink-secondary);
  }
  .exo-btn-ghost:hover:not(:disabled) {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }
  .btn-danger-soft {
    background: var(--exo-alert-soft);
    color: var(--exo-alert);
    border-color: var(--exo-alert-border);
  }
  .btn-danger-soft:hover:not(:disabled) {
    background: var(--exo-alert);
    color: #FFFFFF;
  }

  .icon-btn {
    width: 30px;
    height: 30px;
    border-radius: var(--exo-radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--exo-ink-secondary);
    position: relative;
    flex-shrink: 0;
  }
  .icon-btn:hover:not(:disabled) { background: var(--exo-bg-subtle); color: var(--exo-ink-primary); }
  .icon-btn.active { background: var(--exo-bg-surface-active); color: var(--exo-ink-primary); }

  /* Pure CSS Status Dots & Badges (Zero Emoji) */
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--exo-ok);
    flex-shrink: 0;
    display: inline-block;
  }
  .status-dot.pulse { box-shadow: 0 0 0 3px var(--exo-ok-soft); }
  .status-dot.amber { background: var(--exo-amber); box-shadow: 0 0 0 3px var(--exo-amber-soft); }
  .status-dot.alert, .status-dot.red { background: var(--exo-alert); box-shadow: 0 0 0 3px var(--exo-alert-soft); }
  .status-dot.muted { background: var(--exo-ink-quaternary); box-shadow: none; }

  .pill-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 21px;
    padding: 0 8px;
    border-radius: var(--exo-radius-pill);
    font-size: 11px;
    font-weight: 520;
    line-height: 1;
    white-space: nowrap;
    flex-shrink: 0;
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
    font-variant-numeric: tabular-nums;
  }
  .pill-chip.ok { background: var(--exo-ok-soft); color: var(--exo-ok); }
  .pill-chip.amber { background: var(--exo-amber-soft); color: var(--exo-amber); }
  .pill-chip.alert { background: var(--exo-alert-soft); color: var(--exo-alert); }
  .pill-chip.host { background: var(--exo-role-host-soft); color: var(--exo-role-host); }
  .pill-chip.codex { background: rgba(23, 107, 94, 0.11); color: #176B5E; }
  html[data-theme="dark"] .pill-chip.codex { background: rgba(111, 214, 196, 0.14); color: #6FD6C4; }
  .pill-chip.api-observer { background: rgba(15, 118, 110, 0.10); color: #0F766E; border: 1px solid rgba(180, 105, 14, 0.24); }
  html[data-theme="dark"] .pill-chip.api-observer { background: rgba(45, 212, 191, 0.14); color: #5EEAD4; border-color: rgba(232, 171, 84, 0.28); }
  .pill-chip.fast { background: var(--exo-role-fast-soft); color: var(--exo-role-fast); }
  .pill-chip.critic { background: var(--exo-role-critic-soft); color: var(--exo-role-critic); }
  .pill-chip.mobile { background: var(--exo-role-mobile-soft); color: var(--exo-role-mobile); }
  .pill-chip.webai { background: var(--exo-role-webai-soft); color: var(--exo-role-webai); }
  .pill-chip.tool { background: var(--exo-role-tool-soft); color: var(--exo-role-tool); border-radius: 5px; }
  .pill-chip.teal { background: var(--exo-brand-accent-soft); color: var(--exo-brand-accent-ink); }

  /* Multi-AI Role Avatars & Presence Halos */
  .exo-avatar {
    position: relative;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    color: #FFFFFF;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: -0.02em;
    background: var(--avatar-grad, var(--exo-role-host-grad));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25);
    user-select: none;
  }
  .exo-avatar.sm { width: 22px; height: 22px; font-size: 10px; }
  .exo-avatar.is-organ { border-radius: 7px; background: var(--exo-role-tool-grad); }
  .exo-avatar.role-host   { --avatar-grad: var(--exo-role-host-grad); --avatar-color: var(--exo-role-host); }
  .exo-avatar.role-codex  { --avatar-grad: linear-gradient(135deg, #1E7E70 0%, #124E45 100%); --avatar-color: #176B5E; }
  html[data-theme="dark"] .exo-avatar.role-codex { --avatar-grad: linear-gradient(135deg, #2DA290 0%, #19695D 100%); --avatar-color: #6FD6C4; }
  .exo-avatar.role-api-observer {
    --avatar-grad: linear-gradient(135deg, #0F766E 0%, #B4690E 100%);
    --avatar-color: #0F766E;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 0 0 1px rgba(180, 105, 14, 0.26);
  }
  html[data-theme="dark"] .exo-avatar.role-api-observer {
    --avatar-grad: linear-gradient(135deg, #2DD4BF 0%, #E09F3E 100%);
    --avatar-color: #5EEAD4;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 0 0 1px rgba(232, 171, 84, 0.32);
  }
  .exo-avatar.role-fast   { --avatar-grad: var(--exo-role-fast-grad); --avatar-color: var(--exo-role-fast); }
  .exo-avatar.role-critic { --avatar-grad: var(--exo-role-critic-grad); --avatar-color: var(--exo-role-critic); }
  .exo-avatar.role-mobile { --avatar-grad: var(--exo-role-mobile-grad); --avatar-color: var(--exo-role-mobile); }
  .exo-avatar.role-webai  { --avatar-grad: var(--exo-role-webai-grad); --avatar-color: var(--exo-role-webai); }
  .exo-avatar.role-tool   { --avatar-grad: var(--exo-role-tool-grad); --avatar-color: var(--exo-role-tool); }

  .exo-presence-dot {
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--exo-ok);
    box-shadow: 0 0 0 2px var(--exo-bg-surface);
  }
  .exo-avatar[data-state="active"]::after {
    content: "";
    position: absolute;
    inset: -3px;
    border-radius: inherit;
    border: 1.5px solid var(--avatar-color, var(--exo-role-host));
    opacity: 0.45;
    animation: exo-breathe 2.6s var(--exo-ease-gentle) infinite;
    pointer-events: none;
  }
  .exo-avatar[data-state="stalled_auto_nudged"]::before,
  .exo-avatar[data-state="nudged"]::before {
    content: "";
    position: absolute;
    inset: -3.5px;
    border-radius: inherit;
    padding: 1.5px;
    background: conic-gradient(from 0deg, transparent 0deg 140deg, var(--exo-amber) 245deg, transparent 340deg);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;
    animation: exo-sweep 2.8s linear infinite;
    pointer-events: none;
  }
  .exo-avatar[data-state="stalled_auto_nudged"] .exo-presence-dot,
  .exo-avatar[data-state="nudged"] .exo-presence-dot { background: var(--exo-amber); }

  .exo-avatar[data-state="needs_human_rescue"]::after,
  .exo-avatar[data-state="rescue"]::after {
    content: "";
    position: absolute;
    inset: -3.5px;
    border-radius: inherit;
    border: 1.5px solid var(--exo-alert);
    box-shadow: 0 0 0 3px var(--exo-alert-soft);
    pointer-events: none;
  }
  .exo-avatar[data-state="needs_human_rescue"] .exo-presence-dot,
  .exo-avatar[data-state="rescue"] .exo-presence-dot { background: var(--exo-alert); }

  .exo-avatar[data-state="waiting_upstream"]::after,
  .exo-avatar[data-state="waiting"]::after {
    content: "";
    position: absolute;
    inset: -3px;
    border-radius: inherit;
    border: 1.5px dashed var(--exo-border-strong);
    pointer-events: none;
  }
  .exo-avatar[data-state="waiting_upstream"] .exo-presence-dot,
  .exo-avatar[data-state="waiting"] .exo-presence-dot { background: var(--exo-idle); }

  .exo-avatar[data-state="offline"] { filter: grayscale(0.75); opacity: 0.48; }
  .exo-avatar[data-state="offline"] .exo-presence-dot { background: var(--exo-ink-quaternary); }

  @keyframes exo-breathe {
    0%, 100% { transform: scale(1); opacity: 0.42; }
    50% { transform: scale(1.13); opacity: 0.12; }
  }
  @keyframes exo-sweep { to { transform: rotate(360deg); } }

  /* ==========================================================================
     2. APP SHELL, ADAPTIVE TOPBAR & 420px SENTINEL SEGMENT BAR
     ========================================================================== */
  .cockpit-shell {
    width: 100vw;
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--exo-bg-canvas);
    position: relative;
  }

  .topbar {
    height: 44px;
    min-height: 44px;
    max-height: 44px;
    flex-shrink: 0;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 8px 0 10px;
    overflow: hidden;
    background: var(--exo-bg-topbar);
    border-bottom: 1px solid var(--exo-border-hairline);
    z-index: 40;
  }
  .topbar-left, .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: nowrap;
  }
  .topbar-left { flex: 1 1 auto; overflow: hidden; }
  .topbar-right { flex: 0 0 auto; justify-content: flex-end; }

  .brand-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 6px 0 3px;
    border-radius: var(--exo-radius-sm);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .brand-chip:hover { background: var(--exo-bg-subtle); }
  .brand-glyph {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: var(--exo-brand-accent);
    color: #FFFFFF;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  .brand-title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--exo-ink-primary);
    white-space: nowrap;
  }

  /* Workspace switcher with global pending badge */
  .ws-switcher-wrap {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 8px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    max-width: 220px;
    min-width: 0;
    flex: 0 1 220px;
  }
  .ws-switcher-wrap:hover { border-color: var(--exo-border-strong); }
  .ws-select {
    appearance: none;
    background: transparent;
    border: none;
    font-size: 12px;
    font-weight: 520;
    color: var(--exo-ink-primary);
    max-width: 168px;
    min-width: 52px;
    width: 100%;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
    cursor: pointer;
    padding-right: 2px;
  }
  .ws-global-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 18px;
    min-width: 18px;
    padding: 0 5px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-amber-soft);
    color: var(--exo-amber);
    font-size: 10.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Single Aggregated Online AI & Devices Status Dropdown */
  .host-capsules {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }
  .host-status-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .host-status-btn:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
    background: var(--exo-bg-surface-hover);
  }
  .host-status-btn.is-online { color: var(--exo-ink-primary); }
  .host-status-count {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .host-status-popover {
    position: fixed;
    top: 48px;
    right: 12px;
    width: min(320px, calc(100vw - 24px));
    max-height: calc(100vh - 72px);
    overflow-y: auto;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-elevated);
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-lg);
    padding: 10px;
    z-index: 76;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .host-pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 4px 6px;
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .host-pop-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .host-pop-row {
    width: 100%;
    padding: 7px 8px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    text-align: left;
  }
  .host-pop-row:hover { background: var(--exo-bg-surface-hover); }
  .host-pop-foot {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding-top: 6px;
    border-top: 1px solid var(--exo-border-hairline);
  }

  /* Compact Search Trigger (Zero Icon/KBD Overlap) */
  .cmdk-trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .cmdk-trigger:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .kbd-cap {
    font-family: var(--exo-font-mono);
    font-size: 10.5px;
    line-height: 1.2;
    color: var(--exo-ink-tertiary);
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--exo-bg-subtle);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Emergency Physical Stop Button */
  .safety-stop-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    color: var(--exo-ink-secondary);
    font-size: 12px;
    font-weight: 520;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .safety-stop-btn:hover {
    border-color: var(--exo-alert-border);
    color: var(--exo-alert);
    background: var(--exo-alert-soft);
  }
  .safety-stop-btn.is-halted {
    background: var(--exo-alert);
    border-color: var(--exo-alert);
    color: #FFFFFF;
  }

  .open-standalone-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 8px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-size: 11.5px;
    font-weight: 520;
    color: var(--exo-ink-primary);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .open-standalone-btn:hover { border-color: var(--exo-border-strong); background: var(--exo-bg-surface-hover); }

  .desktop-win-controls {
    display: none;
    align-items: center;
    gap: 2px;
    margin-left: 2px;
    padding-left: 6px;
    border-left: 1px solid var(--exo-border-hairline);
    flex-shrink: 0;
  }
  .desktop-win-controls .icon-btn {
    width: 28px;
    height: 28px;
  }
  .desktop-win-controls .win-close-btn:hover {
    background: #C43E35;
    border-color: #C43E35;
    color: #FFFFFF;
  }
  html.is-desktop-app .desktop-win-controls,
  .cockpit-shell.is-desktop-app .desktop-win-controls {
    display: inline-flex;
  }
  html[data-embedded-host] #desktopWinControls,
  html[data-embedded-host] .desktop-win-controls {
    display: none !important;
  }
  html.is-desktop-app .topbar { -webkit-app-region: drag; padding-right: 4px; }
  html.is-desktop-app .topbar button,
  html.is-desktop-app .topbar select,
  html.is-desktop-app .topbar input { -webkit-app-region: no-drag; }

  /* 420px / Embedded Sidecar Compact 5-Tab Bar (hidden on desktop wide) */
  .sentinel-tabs {
    display: none;
    flex-shrink: 0;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
    padding: 5px 8px;
    background: var(--exo-bg-shell);
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .sentinel-tab {
    height: 30px;
    border-radius: var(--exo-radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    min-width: 0;
    padding: 0 4px;
  }
  .sentinel-tab.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 600;
    box-shadow: var(--exo-shadow-xs);
  }
  .sentinel-badge {
    font-size: 10.5px;
    padding: 0 5px;
    height: 16px;
    border-radius: 99px;
    display: inline-flex;
    align-items: center;
    background: var(--exo-amber-soft);
    color: var(--exo-amber);
    font-variant-numeric: tabular-nums;
  }

  /* ==========================================================================
     3. THREE-PANE WORKSPACE BODY (SIDEBAR + 1FR STAGE + SIDE PEEK)
     ========================================================================== */
  .workspace-body {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
    overflow: hidden;
  }

  .drawer-scrim {
    display: none;
    position: absolute;
    inset: 0;
    background: var(--exo-bg-scrim);
    z-index: 44;
  }
  .drawer-scrim.open { display: block; }

  /* Left Recessed Navigation & Live Sessions Rail */
  .sidebar {
    width: 232px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-shell);
    border-right: 1px solid var(--exo-border-hairline);
    z-index: 46;
    min-height: 0;
  }
  .sidebar.collapsed {
    display: none;
  }
  .sidebar-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .nav-section {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .nav-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 8px 6px;
    font-size: 11px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    letter-spacing: 0.01em;
  }
  .nav-item {
    width: 100%;
    height: 33px;
    padding: 0 9px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    font-weight: 480;
    color: var(--exo-ink-secondary);
    text-align: left;
  }
  .nav-item:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .nav-item.is-active {
    position: relative;
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 600;
    box-shadow: var(--exo-shadow-xs);
  }
  .nav-item.is-active::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 7px;
    bottom: 7px;
    width: 3px;
    border-radius: 99px;
    background: var(--exo-brand-accent);
  }
  .back-home-btn {
    height: 26px;
    padding: 0 9px;
    font-size: 12px;
    color: var(--exo-ink-secondary);
  }
  .back-home-btn:hover:not(:disabled) {
    color: var(--exo-ink-primary);
  }
  .view-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .rooms-stage-wrap {
    flex: 1;
    min-height: 0;
    width: 100%;
    height: 100%;
    position: relative;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-surface);
    overflow: hidden;
  }
  .rooms-embedded-iframe {
    width: 100%;
    height: 100%;
    flex: 1;
    border: none;
    display: block;
    background: var(--exo-bg-surface);
  }
  .rooms-loading-fallback {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 20px;
    text-align: center;
    background: var(--exo-bg-canvas);
    z-index: 2;
  }
  .ui-update-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 10px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-amber-soft);
    border: 1px solid var(--exo-amber-border);
    color: var(--exo-amber);
    font-size: 11.5px;
    font-weight: 560;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .ui-update-pill:hover {
    background: var(--exo-amber);
    color: #FFFFFF;
    border-color: var(--exo-amber);
  }
  .ui-update-pill-footer {
    height: 20px;
    padding: 0 8px;
    font-size: 11px;
  }
  .nav-item-left {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    overflow: hidden;
  }
  .nav-item-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-count {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .nav-count.is-alert {
    background: var(--exo-amber-soft);
    color: var(--exo-amber);
    font-weight: 560;
  }

  /* Live AI Host & Session List inside Sidebar */
  .session-host-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-bottom: 6px;
  }
  .session-host-row {
    width: 100%;
    padding: 5px 8px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 7px;
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    text-align: left;
  }
  .session-host-row:hover { background: var(--exo-bg-surface-hover); }
  .session-host-main {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .session-host-name {
    font-weight: 540;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .session-sub-item {
    width: 100%;
    padding: 4px 8px 4px 28px;
    border-radius: 7px;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 2px;
    font-size: 12px;
    color: var(--exo-ink-secondary);
    text-align: left;
  }
  .session-sub-item.has-detail {
    padding-top: 5px;
    padding-bottom: 5px;
  }
  .session-sub-top {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }
  .session-sub-detail {
    font-size: 11px;
    line-height: 1.35;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .session-sub-detail.is-working {
    color: var(--exo-brand-accent-ink);
  }
  .session-sub-detail.is-waiting {
    color: var(--exo-amber);
    font-weight: 560;
  }
  .session-sub-item:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .session-sub-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .session-sub-state {
    font-size: 10.5px;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }

  .sidebar-footer {
    flex-shrink: 0;
    padding: 8px 10px;
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sidebar-footer-nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sidebar-footer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding-top: 4px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  .sidebar-status-btn {
    flex: 1;
    min-width: 0;
    height: 28px;
    padding: 0 7px;
    border-radius: var(--exo-radius-sm);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
    text-align: left;
  }
  .sidebar-status-btn:hover { background: var(--exo-bg-surface-hover); color: var(--exo-ink-primary); }
  .sidebar-status-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Local Software & Extensions Inventory View */
  .assets-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    gap: 12px;
  }
  .asset-card {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .asset-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  /* Central 1fr Main Stage */
  .main-stage {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-canvas);
    position: relative;
    container-type: inline-size;
    container-name: stage;
  }
  .stage-view {
    display: none;
    flex: 1;
    min-height: 0;
    min-width: 0;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .stage-view.is-active { display: flex; }
  .stage-view.is-flush { overflow: hidden; }

  .stage-container {
    width: 100%;
    max-width: 1120px;
    margin: 0 auto;
    padding: 20px 26px 40px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .section-title {
    font-size: 15px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    letter-spacing: -0.01em;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .section-sub {
    font-size: 12.5px;
    color: var(--exo-ink-tertiary);
  }

  /* ==========================================================================
     4. VIEW 1: LIVE HOME STAGE (QUIET CONFIRMATION + 3-LINE DECISION CARDS + WORKSPACES)
     ========================================================================== */
  .quiet-confirm-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 11px 15px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
  }
  .quiet-confirm-left {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    font-size: 13px;
    color: var(--exo-ink-primary);
    min-width: 0;
  }
  .quiet-confirm-meta {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
  }
  .quiet-confirm-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  /* High-SNR 3-Line Decision / Handoff / Conflict Cards (Zero Loud Red Banners) */
  .decision-stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .decision-card {
    position: relative;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-sm);
    padding: 14px 16px 14px 19px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    container-type: inline-size;
  }
  .decision-card::before {
    content: "";
    position: absolute;
    left: 0;
    top: 12px;
    bottom: 12px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--card-accent, var(--exo-amber));
  }
  .decision-card.tone-rescue { --card-accent: var(--exo-alert); }
  .decision-card.tone-split  { --card-accent: var(--exo-role-critic); }
  .decision-card.tone-handoff { --card-accent: var(--exo-role-host); }
  .decision-card.tone-memory { --card-accent: var(--exo-brand-accent); }

  .decision-line-1 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .decision-title-group {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .decision-project {
    font-size: 12px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
  }
  .decision-title {
    font-size: 14px;
    font-weight: 560;
    color: var(--exo-ink-primary);
  }
  .decision-facts {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 13px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
  }
  .decision-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
    padding-top: 2px;
  }

  /* Side-by-side Dual-Model Conflict Comparison (Never Tabbed!) */
  .conflict-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-top: 2px;
  }
  @container (max-width: 540px) {
    .conflict-grid { grid-template-columns: 1fr; }
  }
  .conflict-col {
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    border-left: 2.5px solid var(--exo-role-host);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .conflict-col.col-b { border-left-color: var(--exo-role-critic); }
  .conflict-col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 560;
    color: var(--exo-ink-primary);
  }
  .conflict-col-body {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
  }

  /* Home Quick One-Line Composer & Topic / Ready Cards */
  .home-quick-composer {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-base) var(--exo-ease-out);
  }
  .home-quick-composer:focus-within {
    border-color: var(--exo-border-focus);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
  }
  .home-quick-row {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .home-quick-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border: none;
    background: transparent;
    font-size: 13px;
    color: var(--exo-ink-primary);
  }
  .home-quick-input::placeholder {
    color: var(--exo-ink-tertiary);
  }
  .home-quick-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 27px;
    padding: 0 10px;
    border-radius: var(--exo-radius-pill);
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-canvas);
    color: var(--exo-ink-secondary);
    font-size: 11.5px;
    font-weight: 520;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .home-quick-chip:hover:not(:disabled) {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
    background: var(--exo-bg-surface-hover);
  }
  .home-quick-chip.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .home-quick-thought-panel {
    border-top: 1px solid var(--exo-border-hairline);
    padding: 8px 6px 2px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .home-quick-thought-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
  }
  .home-quick-model-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .thought-model-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 9px;
    border-radius: var(--exo-radius-pill);
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-canvas);
    color: var(--exo-ink-secondary);
    font-size: 11.5px;
    white-space: nowrap;
  }
  .thought-model-chip:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .thought-model-chip.is-selected {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 560;
  }
  .thought-detail-box {
    padding: 7px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .home-quick-result {
    border-top: 1px solid var(--exo-border-hairline);
    padding: 8px 6px 2px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .home-quick-result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--exo-ink-secondary);
  }
  .home-quick-result-body {
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 180px;
    overflow-y: auto;
    padding: 7px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
  }
  .home-quick-result-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .topic-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .topic-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
    gap: 10px;
  }
  .topic-card, .ready-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-base) var(--exo-ease-out);
  }
  .topic-card:hover, .ready-card:hover {
    border-color: var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-sm);
  }
  .ready-card {
    border-left: 3px solid var(--exo-brand-accent);
  }
  .topic-card-head, .ready-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .topic-card-title, .ready-card-title {
    font-size: 13.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    line-height: 1.4;
    word-break: break-word;
  }
  .topic-card-meta, .ready-card-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .topic-card-summary, .ready-card-summary {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .topic-steps-mini {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .topic-card-actions, .ready-card-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding-top: 4px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  @media (max-width: 520px) {
    .home-quick-row {
      flex-wrap: wrap;
    }
    .home-quick-input {
      flex: 1 1 100%;
    }
  }

  /* Concurrent Workspaces Grid */
  .ws-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 285px), 1fr));
    gap: 12px;
  }
  .ws-card {
    position: relative;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 15px 16px 13px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow: hidden;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-base) var(--exo-ease-out);
  }
  .ws-card:hover {
    border-color: var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-sm);
  }
  .ws-card.is-current {
    border-color: var(--exo-border-strong);
  }
  .ws-card-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    background: transparent;
  }
  .ws-card.has-pending .ws-card-bar { background: var(--exo-amber); }
  .ws-card.is-running .ws-card-bar { background: var(--exo-ok); }

  .ws-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .ws-card-name {
    font-size: 14px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    line-height: 1.3;
    word-break: break-word;
  }
  .ws-card-summary {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
    min-height: 19px;
  }
  .ws-card-metrics {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .ws-card-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding-top: 4px;
    border-top: 1px solid var(--exo-border-hairline);
  }

  /* Desktop First-Run Local AI Discovery Portal (only visible when zero hosts connected) */
  .discover-portal {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-sm);
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .discover-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .discover-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
  }
  .starter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: 10px;
  }
  .starter-card {
    padding: 12px 13px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .starter-card:hover:not(:disabled) {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
  }
  .starter-card-title { font-size: 13px; font-weight: 540; color: var(--exo-ink-primary); }
  .starter-card-desc { font-size: 12px; color: var(--exo-ink-tertiary); line-height: 1.45; }
  .starter-card-status { font-size: 11px; color: var(--exo-ink-quaternary); margin-top: 2px; }

  /* ==========================================================================
     5. VIEW 2: BLUEPRINT & DRAFTS (65% PAPER + 35% SCRATCHPAD)
     ========================================================================== */
  /* Blueprint Document Controls, TOC, Collapsible Nodes & Sticky Drafts */
  .bp-toolbar-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .bp-sort-seg {
    display: inline-flex;
    padding: 2px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    gap: 2px;
  }
  .bp-sort-btn {
    height: 23px;
    padding: 0 9px;
    border-radius: 6px;
    font-size: 11.5px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
  }
  .bp-sort-btn.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 600;
    box-shadow: var(--exo-shadow-xs);
  }
  .bp-toc-bar {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    padding: 9px 12px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .bp-toc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-weight: 560;
    color: var(--exo-ink-secondary);
  }
  .bp-toc-list {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .bp-toc-bar.is-expanded .bp-toc-list {
    max-height: 220px;
    overflow-y: auto;
  }
  .bp-toc-item {
    height: 25px;
    max-width: 240px;
    padding: 0 9px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bp-toc-item:hover {
    border-color: var(--exo-brand-accent);
    color: var(--exo-brand-accent-ink);
    background: var(--exo-brand-accent-soft);
  }
  .blueprint-split {
    display: grid;
    grid-template-columns: minmax(0, 1.85fr) minmax(260px, 1fr);
    gap: 18px;
    align-items: start;
  }
  @container stage (max-width: 820px) {
    .blueprint-split { grid-template-columns: 1fr; }
  }
  .bp-paper {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .bp-overview {
    font-size: 13px;
    color: var(--exo-ink-secondary);
    padding: 10px 13px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    line-height: 1.6;
  }
  .bp-tree {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .bp-node {
    padding: 9px 12px;
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
  }
  .bp-node.is-collapsed {
    gap: 0;
    padding: 7px 12px;
  }
  .bp-node.is-collapsed:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
  }
  .bp-node-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: nowrap;
    min-width: 0;
  }
  .bp-node-toggle {
    flex: 1 1 0;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    padding: 2px 0;
    font-size: 13.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
  }
  .bp-node-chevron {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--exo-ink-tertiary);
    transition: transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .bp-node:not(.is-collapsed) .bp-node-chevron {
    transform: rotate(90deg);
  }
  .bp-node-title-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .bp-node:not(.is-collapsed) .bp-node-title-text {
    white-space: normal;
    word-break: break-word;
  }
  .bp-node-actions {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .bp-node-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 20px;
  }
  .bp-node.is-collapsed .bp-node-body {
    display: none;
  }
  .bp-node-summary {
    font-size: 13px;
    color: var(--exo-ink-secondary);
    line-height: 1.65;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .bp-node-summary p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .bp-list {
    margin: 2px 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .bp-list li {
    overflow-wrap: anywhere;
  }
  .bp-notes {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 10px;
    border-left: 2px solid var(--exo-brand-accent);
  }
  .bp-note-item { font-size: 12px; color: var(--exo-ink-secondary); }
  .bp-note-meta { font-weight: 560; color: var(--exo-role-master); margin-right: 5px; }
  .bp-annotate-form {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
  }
  .exo-input {
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .exo-input:focus {
    border-color: var(--exo-border-focus);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
  }
  .exo-textarea {
    width: 100%;
    padding: 9px 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--exo-ink-primary);
    resize: vertical;
  }
  .exo-textarea:focus {
    border-color: var(--exo-border-focus);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
  }
  .exo-select {
    height: 32px;
    padding: 0 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12.5px;
    color: var(--exo-ink-primary);
  }

  .bp-drafts-col {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-shell);
    border: 1px solid var(--exo-border-hairline);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    position: sticky;
    top: 12px;
    align-self: flex-start;
    max-height: calc(100vh - 130px);
    overflow-y: auto;
    min-width: 0;
  }
  .bp-drafts-details {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .bp-drafts-summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .bp-drafts-summary::-webkit-details-marker { display: none; }
  .bp-drafts-fold-hint {
    display: none;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
  }
  @container stage (max-width: 640px) {
    .bp-drafts-col {
      order: -1;
      position: static;
      max-height: none;
      padding: 10px 12px;
    }
    .bp-drafts-fold-hint { display: inline; }
    .bp-node-head { flex-wrap: wrap; }
    .bp-node-body { padding-left: 8px; }
  }
  @media (max-width: 640px) {
    .bp-drafts-col {
      order: -1;
      position: static;
      max-height: none;
      padding: 10px 12px;
    }
    .bp-drafts-fold-hint { display: inline; }
  }
  .bp-draft-item {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .bp-draft-text {
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    line-height: 1.5;
  }
  .bp-draft-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  /* Ticket List integrated cleanly below Blueprint */
  .tk-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    padding: 15px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .tk-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .tk-item {
    padding: 9px 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .tk-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tk-item-title { font-size: 13px; font-weight: 530; color: var(--exo-ink-primary); }
  .tk-tags { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }

  /* ==========================================================================
     6. VIEW 3: PREVIEW CANVAS (36px THIN FRAME + FULL 1FR STAGE + ZOOM)
     ========================================================================== */
  .preview-stage-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-canvas);
    position: relative;
  }
  .preview-stage-wrap.is-zoomed {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: var(--exo-bg-canvas);
  }
  .preview-thin-bar {
    min-height: 38px;
    flex-shrink: 0;
    padding: 5px 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
    flex-wrap: wrap;
    background: var(--exo-bg-surface);
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .preview-bar-left, .preview-bar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .preview-bar-left {
    flex: 1 1 200px;
    flex-wrap: nowrap;
  }
  .preview-bar-right {
    flex: 0 1 auto;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .view-switcher-anchor {
    position: relative;
    display: inline-flex;
  }
  .view-switcher-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: 7px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12.5px;
    font-weight: 540;
    color: var(--exo-ink-primary);
    background: var(--exo-bg-subtle);
    white-space: nowrap;
  }
  .view-switcher-btn:hover { background: var(--exo-bg-surface-active); }
  .view-switcher-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    width: 310px;
    max-width: calc(100vw - 24px);
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-elevated);
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-lg);
    padding: 8px;
    z-index: 65;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .view-menu-item {
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--exo-radius-sm);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .view-menu-item:hover { background: var(--exo-bg-surface-hover); }
  .view-menu-item.is-active { background: var(--exo-bg-surface-active); }
  .view-menu-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12.5px;
    font-weight: 540;
    color: var(--exo-ink-primary);
  }
  .view-menu-desc {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    line-height: 1.4;
    white-space: normal;
  }
  .view-menu-divider {
    height: 1px;
    background: var(--exo-border-hairline);
    margin: 4px 2px;
  }
  .preview-ver-pills {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    flex: 1 1 auto;
    max-width: 280px;
  }
  .preview-ver-select {
    width: 100%;
    max-width: 100%;
    min-width: 96px;
    height: 26px;
    padding: 0 8px;
    border-radius: 7px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12px;
    font-weight: 520;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .preview-ver-select:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
  }
  .ext-offline-banner {
    padding: 8px 14px;
    background: var(--exo-amber-soft);
    border-bottom: 1px solid var(--exo-amber-border);
    color: var(--exo-ink-primary);
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .preview-body {
    flex: 1;
    min-height: 0;
    position: relative;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-surface);
  }
  html[data-theme="dark"] .preview-body {
    background: var(--exo-bg-canvas);
    padding: 8px;
  }
  html[data-theme="dark"] .preview-stage-wrap.is-zoomed .preview-body {
    padding: 0;
  }
  .preview-iframe {
    width: 100%;
    height: 100%;
    flex: 1;
    border: none;
    background: var(--exo-bg-surface);
  }
  html[data-theme="dark"] .preview-iframe {
    border-radius: 10px;
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-sm);
  }
  html[data-theme="dark"] .preview-stage-wrap.is-zoomed .preview-iframe {
    border-radius: 0;
    border: none;
  }
  @media (max-width: 640px) {
    .preview-thin-bar {
      padding: 6px 8px;
      gap: 6px;
    }
    .preview-bar-left {
      flex: 1 1 100%;
      width: 100%;
    }
    .preview-bar-right {
      flex: 1 1 100%;
      width: 100%;
      justify-content: flex-end;
    }
    .preview-ver-pills {
      max-width: none;
      flex: 1 1 0;
    }
    .preview-bar-right #previewRevertBtn {
      margin-right: auto;
      max-width: calc(100% - 76px);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
  .preview-fallback {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 36px 24px;
    text-align: center;
    color: var(--exo-ink-secondary);
  }

  /* ==========================================================================
     7. VIEW 4: MULTI-AI COLLABORATION (0px HIDDEN WHEN SINGLE-THREAD)
     ========================================================================== */
  .collab-l0-bar {
    padding: 12px 16px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-xs);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .artifact-chip-strip {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .artifact-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-xs);
    font-size: 12px;
    color: var(--exo-ink-primary);
  }
  .artifact-chip:hover { border-color: var(--exo-border-strong); background: var(--exo-bg-surface-hover); }

  .lane-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: 12px;
  }
  .lane-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 14px 15px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out), border-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .lane-card:hover { border-color: var(--exo-border-strong); }
  .lane-card.is-rescue { border-left: 3px solid var(--exo-alert); }
  .lane-card.is-nudged { border-left: 3px solid var(--exo-amber); }
  .lane-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .lane-actor {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .lane-name {
    font-size: 13.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lane-step {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
  }
  .lane-done-fold {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-shell);
    border: 1px solid var(--exo-border-hairline);
    padding: 9px 13px;
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
  }
  .causal-rail {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .causal-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 7px 0;
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 12.5px;
  }
  .causal-row:last-child { border-bottom: none; }

  /* ==========================================================================
     8. VIEW 5: LOCAL MEMORY THREE-COMPARTMENT DESK
     ========================================================================== */
  .mem-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .mem-search-wrap {
    flex: 1;
    min-width: 210px;
    max-width: 420px;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
  }
  .mem-search-wrap:focus-within {
    border-color: var(--exo-border-focus);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
  }
  .mem-search-wrap input { flex: 1; font-size: 13px; background: transparent; border: none; min-width: 0; }

  .mem-compartments {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: 14px;
    align-items: start;
  }
  .mem-cabin {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .mem-cabin.is-ephemeral {
    border-style: dashed;
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-canvas);
  }
  .mem-cabin-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .mem-cabin-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
  }
  .mem-cabin-desc {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .mem-entry {
    padding: 10px 11px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .mem-entry:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
  }
  .mem-entry.is-paused { opacity: 0.62; }
  .mem-entry-text {
    font-size: 13px;
    color: var(--exo-ink-primary);
    line-height: 1.5;
  }
  .mem-entry-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .mem-sync-card {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    padding: 11px 14px;
  }
  .mem-sync-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    cursor: pointer;
    list-style: none;
  }
  .mem-sync-body {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  /* ==========================================================================
     9. VIEW 6: SNAPSHOTS TIMELINE & OPEN EXTENSION SLOTS
     ========================================================================== */
  .vault-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr));
    gap: 16px;
    align-items: start;
  }
  .panel-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .timeline-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .timeline-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    min-width: 0;
  }
  .timeline-info {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
  }
  .timeline-title {
    font-size: 13px;
    font-weight: 530;
    color: var(--exo-ink-primary);
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .timeline-meta {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    word-break: break-all;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.45;
    margin-top: 2px;
  }
  .timeline-row > button,
  .timeline-actions {
    flex: 0 0 auto;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .maturity-row {
    padding: 9px 11px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .maturity-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .maturity-title { font-size: 13px; font-weight: 540; color: var(--exo-ink-primary); }
  .maturity-desc { font-size: 12px; color: var(--exo-ink-secondary); line-height: 1.48; }

  .ext-form-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  @container stage (max-width: 520px) {
    .ext-form-grid { grid-template-columns: 1fr; }
  }

  /* ==========================================================================
     10. RIGHT ON-DEMAND SIDE PEEK INSPECTOR (0px CLOSED -> 360px OPEN)
     ========================================================================== */
  .side-peek {
    width: 368px;
    max-width: 100%;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-surface);
    border-left: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-peek-shadow);
    z-index: 48;
    min-height: 0;
    transition: width var(--exo-dur-base) var(--exo-ease-spring), opacity var(--exo-dur-fast) var(--exo-ease-out);
  }
  .side-peek.closed {
    width: 0;
    border-left: none;
    box-shadow: none;
    overflow: hidden;
    pointer-events: none;
    opacity: 0;
  }
  .peek-header {
    height: 44px;
    flex-shrink: 0;
    padding: 0 12px 0 15px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .peek-title {
    font-size: 13.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .peek-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 15px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .peek-seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-subtle);
  }
  .peek-seg-btn {
    height: 27px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--exo-ink-secondary);
  }
  .peek-seg-btn.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 560;
    box-shadow: var(--exo-shadow-xs);
  }
  .relay-msg-card {
    padding: 10px 11px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12.5px;
  }
  .relay-msg-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
  }

  /* Vitals inside Side Peek */
  .vitals-spark {
    height: 44px;
    width: 100%;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    overflow: hidden;
  }
  .vitals-spark svg { width: 100%; height: 100%; display: block; }
  .vitals-kv {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 0;
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 12.5px;
  }
  .vitals-kv:last-child { border-bottom: none; }
  .vitals-kv.adv-only { display: none; }
  html.show-adv .vitals-kv.adv-only { display: flex; }

  /* ==========================================================================
     11. THIN STATUS FOOTER (26px)
     ========================================================================== */
  .bottom-bar {
    height: 26px;
    flex-shrink: 0;
    padding: 0 14px;
    background: var(--exo-bg-shell);
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .bottom-left, .bottom-right {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    white-space: nowrap;
    overflow: hidden;
  }
  .ui-build-subtle {
    font-size: 10px;
    color: var(--exo-ink-quaternary);
    opacity: 0.42;
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out);
  }
  .ui-build-subtle:hover {
    opacity: 0.92;
  }
  .ui-build-sep {
    opacity: 0.35;
  }

  /* ==========================================================================
     12. MODALS: PAIRING (+ FRP RELAY), COMMAND PALETTE (CMD+K), SETTINGS, KITS
     ========================================================================== */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: var(--exo-bg-scrim);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
    z-index: 900;
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .modal-backdrop.open { display: flex; }
  .modal-card {
    width: 100%;
    max-width: 560px;
    max-height: calc(100vh - 36px);
    border-radius: var(--exo-radius-xl);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .modal-card.kits-modal-card { max-width: 820px; }
  .modal-card.cmdk-card { max-width: 540px; align-self: flex-start; margin-top: 8vh; }

  .modal-head {
    height: 48px;
    flex-shrink: 0;
    padding: 0 14px 0 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 14px;
    font-weight: 560;
    color: var(--exo-ink-primary);
  }
  .modal-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  /* Pairing Modal: Zero-Overlap 6-Digit Code Layout + Clean FRP Relay Section */
  .pair-block {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    padding: 14px 15px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .pair-code-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 11px;
    padding: 14px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
  }
  .pair-code-digits {
    font-family: var(--exo-font-mono);
    font-size: 28px;
    font-weight: 600;
    letter-spacing: 0.24em;
    padding-left: 0.24em;
    color: var(--exo-ink-primary);
    line-height: 1.2;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .pair-code-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
    width: 100%;
  }
  .pair-mobile-btns {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .frp-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  @media (max-width: 520px) {
    .frp-grid { grid-template-columns: 1fr; }
  }
  .field-label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .pair-url-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .pair-url-row .exo-input { flex: 1; min-width: 180px; }

  /* Command Palette */
  .cmdk-input-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .cmdk-input {
    flex: 1;
    border: none;
    background: transparent;
    font-size: 14px;
    color: var(--exo-ink-primary);
  }
  .cmdk-list {
    max-height: 360px;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cmdk-group-label {
    font-size: 11px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    padding: 6px 9px 3px;
  }
  .cmdk-item {
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
    color: var(--exo-ink-primary);
    text-align: left;
  }
  .cmdk-item:hover, .cmdk-item.is-selected {
    background: var(--exo-bg-surface-hover);
  }
  .cmdk-item-sub {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Settings List & Kits Reader */
  .setting-list {
    display: flex;
    flex-direction: column;
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    overflow: hidden;
  }
  .setting-item {
    padding: 11px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .setting-item:last-child { border-bottom: none; }
  .toggle-pill {
    width: 34px;
    height: 19px;
    border-radius: 99px;
    background: var(--exo-border-strong);
    position: relative;
    cursor: pointer;
    flex-shrink: 0;
    transition: background var(--exo-dur-fast) var(--exo-ease-out);
  }
  .toggle-pill::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: #FFFFFF;
    transition: transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .toggle-pill.on { background: var(--exo-ok); }
  .toggle-pill.on::after { transform: translateX(15px); }

  .kits-top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .kits-switcher { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .kits-switch-btn {
    height: 29px;
    padding: 0 11px;
    border-radius: var(--exo-radius-pill);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    background: var(--exo-bg-subtle);
  }
  .kits-switch-btn.active {
    background: var(--exo-action-primary-bg);
    color: var(--exo-action-primary-ink);
  }
  .kits-reader-layout {
    display: grid;
    grid-template-columns: 196px minmax(0, 1fr);
    gap: 12px;
    min-height: 260px;
  }
  @media (max-width: 640px) {
    .kits-reader-layout { grid-template-columns: 1fr; }
  }
  .kits-doc-nav {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-right: 1px solid var(--exo-border-hairline);
    padding-right: 10px;
  }
  .kits-doc-btn {
    padding: 7px 9px;
    border-radius: var(--exo-radius-sm);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    text-align: left;
    white-space: normal;
  }
  .kits-doc-btn.active {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
    font-weight: 560;
  }
  .kits-doc-pane {
    overflow-y: auto;
    max-height: 320px;
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 13px;
    line-height: 1.65;
  }
  .kits-doc-pane h1, .kits-doc-pane h2, .kits-doc-pane h3, .kits-doc-pane h4 { margin: 12px 0 6px; font-weight: 600; color: var(--exo-ink-primary); }
  .kits-doc-pane h1 { font-size: 16px; }
  .kits-doc-pane h2 { font-size: 14.5px; }
  .kits-doc-pane h3, .kits-doc-pane h4 { font-size: 13.5px; }
  .kits-doc-pane p { margin: 6px 0; color: var(--exo-ink-secondary); }
  .kits-doc-pane strong { color: var(--exo-ink-primary); font-weight: 600; }
  .kits-doc-pane code {
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--exo-bg-code);
    border: 1px solid var(--exo-border-hairline);
    font-family: var(--exo-font-mono);
    font-size: 12px;
    color: var(--exo-ink-primary);
  }
  .kits-doc-pane pre {
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--exo-bg-code);
    border: 1px solid var(--exo-border-hairline);
    overflow-x: auto;
    font-family: var(--exo-font-mono);
    font-size: 12px;
    margin: 8px 0;
  }
  .kits-doc-pane pre code {
    padding: 0;
    border: none;
    background: transparent;
  }
  .kits-doc-pane blockquote {
    margin: 8px 0;
    padding: 7px 12px;
    border-left: 3px solid var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
    border-radius: 0 8px 8px 0;
    color: var(--exo-ink-primary);
    font-size: 12.5px;
  }
  .kits-doc-pane ul, .kits-doc-pane ol {
    margin: 6px 0;
    padding-left: 20px;
    color: var(--exo-ink-secondary);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kits-doc-pane hr {
    border: none;
    border-top: 1px solid var(--exo-border-hairline);
    margin: 12px 0;
  }
  .kits-slop-card {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    padding: 12px 14px;
  }
  .filter-chip {
    height: 27px;
    padding: 0 10px;
    border-radius: var(--exo-radius-pill);
    font-size: 12px;
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
    border: 1px solid transparent;
  }
  .filter-chip.active {
    background: var(--exo-action-primary-bg);
    color: var(--exo-action-primary-ink);
  }
  .filter-chip.soft-chip {
    background: var(--exo-bg-surface);
    border-color: var(--exo-border-subtle);
    color: var(--exo-ink-secondary);
  }
  .filter-chip.soft-chip:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .filter-chip.soft-chip.active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .btn-mini.is-added {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 560;
  }

  /* Toast Notification */
  .toast {
    position: fixed;
    left: 50%;
    bottom: 36px;
    transform: translateX(-50%) translateY(10px);
    padding: 8px 15px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-action-primary-bg);
    color: var(--exo-action-primary-ink);
    font-size: 12.5px;
    box-shadow: var(--exo-shadow-md);
    opacity: 0;
    pointer-events: none;
    cursor: pointer;
    z-index: 1000;
    max-width: calc(100vw - 32px);
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out), transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .toast.show {
    opacity: 1;
    pointer-events: auto;
    transform: translateX(-50%) translateY(0);
  }

  /* Classic Workbench Overlay (Backward Compatibility) */
  .classic-shell {
    position: fixed;
    inset: 0;
    z-index: 820;
    background: var(--dsw-alias-bg-layer-1);
    display: none;
    flex-direction: column;
  }
  .classic-shell.open { display: flex; }
  .classic-bar {
    height: 44px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: var(--dsw-alias-bg-layer-2);
    border-bottom: 1px solid var(--dsw-alias-border-l1);
  }
  .classic-main {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 12px;
  }

  /* Bridge Stale Banner */
  .exo-bridge-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    background: var(--exo-amber-soft);
    border-bottom: 1px solid var(--exo-amber-border);
    font-size: 12px;
    color: var(--exo-ink-primary);
  }

  /* ==========================================================================
     13. FULL-WIDTH RESPONSIVE BREAKPOINTS (1440 / 1280 / 820 / 420 SIDECAR)
     ========================================================================== */
  @media (max-width: 1120px) {
    .sidebar { width: 216px; }
    .sidebar.collapsed { margin-left: -216px; }
    .stage-container { padding: 16px 20px 32px; }
  }

  @media (max-width: 960px) {
    .cmdk-label { display: none; }
    .cmdk-trigger { padding: 0 8px; gap: 5px; }
  }

  @media (max-width: 820px) {
    .sidebar {
      display: none;
      position: fixed;
      top: 44px;
      bottom: 0;
      left: 0;
      width: 248px;
      margin-left: 0 !important;
      z-index: 60;
      box-shadow: var(--exo-shadow-lg);
    }
    .sidebar.mobile-open { display: flex; }
    .side-peek {
      position: fixed;
      top: 44px;
      bottom: 0;
      right: 0;
      width: min(360px, 92vw);
    }
    .side-peek.closed { width: 0; }
    .ws-switcher-wrap { max-width: 156px; flex-basis: 156px; }
    .ws-select { max-width: 120px; }
    .host-status-btn .host-status-extra { display: none; }
    .stage-container { padding: 16px 16px 28px; gap: 16px; }
    .bottom-right { display: none; }
  }

  @media (max-width: 640px) {
    .topbar {
      height: 44px;
      min-height: 44px;
      max-height: 44px;
      padding: 0 8px;
      gap: 4px;
    }
    .topbar-left, .topbar-right { gap: 4px; }
    #sidebarToggleBtn {
      display: inline-flex;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
    }
    .brand-chip { padding: 0 4px 0 2px; gap: 5px; }
    .brand-title { font-size: 12.5px; }
    .ws-switcher-wrap {
      max-width: 92px;
      flex: 0 1 92px;
      height: 28px;
      padding: 0 6px;
    }
    .ws-select { max-width: 78px; min-width: 44px; font-size: 11.5px; }
    .host-status-btn {
      height: 28px;
      padding: 0 7px;
      gap: 4px;
      font-size: 11.5px;
    }
    .host-status-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      justify-content: center;
    }
    .host-status-btn .host-status-text,
    .host-status-btn .host-status-caret { display: none !important; }
    .cmdk-trigger {
      width: 28px;
      height: 28px;
      padding: 0;
      justify-content: center;
    }
    .cmdk-trigger .cmdk-label,
    .cmdk-trigger .kbd-cap { display: none !important; }
    .catalog-trigger-btn {
      height: 28px;
      padding: 0 8px;
      font-size: 11.5px;
      gap: 0;
    }
    .catalog-trigger-btn svg { display: none !important; }
    #themeToggleBtn {
      display: inline-flex !important;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
    }
    .safety-stop-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      justify-content: center;
    }
    #safetyStopLabel { display: none !important; }
    .open-standalone-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      justify-content: center;
    }
    .open-standalone-btn .open-standalone-text { display: none !important; }
    .ui-update-pill { height: 26px; padding: 0 7px; font-size: 11px; max-width: 96px; overflow: hidden; text-overflow: ellipsis; }
    .sentinel-tabs { display: grid; }
    .space-tabs-bar { display: none !important; }
    .sidebar:not(.mobile-open) { display: none !important; }
    .bottom-bar { display: none; }
    .stage-container { padding: 12px 12px 24px; gap: 12px; }
    .decision-card { padding: 12px 12px 12px 15px; }
    .stage-container .btn-mini,
    .stage-container .btn-secondary,
    .stage-container .btn-primary {
      white-space: normal;
      max-width: 100%;
      height: auto;
      min-height: 30px;
      padding-top: 5px;
      padding-bottom: 5px;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }
    .stage-container .section-head, .bp-node-head, .tk-item-head { flex-wrap: wrap; }
    .stage-container .section-head > *, .decision-title-group, .bp-node-title, .tk-item-title { min-width: 0; overflow-wrap: anywhere; }
    .decision-actions { flex-wrap: wrap; }
    .discover-portal summary, .discover-portal .exo-mono { overflow-wrap: anywhere; }
    .pair-code-digits { font-size: 24px; letter-spacing: 0.18em; padding-left: 0.18em; }
  }

  @media (max-width: 600px) {
    .modal-body .btn-primary, .modal-body .btn-secondary { min-height: 44px; }
  }

  @media (max-width: 520px) {
    .topbar { gap: 3px; padding: 0 6px; }
    .topbar-left, .topbar-right { gap: 3px; }
    .ws-switcher-wrap { max-width: 82px; flex-basis: 82px; }
  }

  @media (max-width: 480px) {
    .brand-chip { padding: 0 2px; gap: 0; }
    .brand-title { display: none; }
  }

  /* ==========================================================================
     14. NEXT-GEN MODULAR DESK: RESIZERS, RAIL, SPACES, STAGE TABS, WORKBENCH,
         EXTENSION STAGE, FULL-EVIDENCE COMPARE ARENA & CAPABILITY TOOLBOX
     ========================================================================== */
  .catalog-trigger-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    color: var(--exo-ink-primary);
    font-size: 12px;
    font-weight: 540;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .catalog-trigger-btn:hover {
    background: var(--exo-bg-surface-hover);
    border-color: var(--exo-brand-accent);
    color: var(--exo-brand-accent-ink);
  }

  /* Draggable Vertical Split Resizers (iframe protection unified in Section 0) */
  .pane-resizer {
    width: 8px;
    flex-shrink: 0;
    position: relative;
    cursor: col-resize;
    background: transparent;
    z-index: 42;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .pane-resizer::before {
    content: "";
    position: absolute;
    top: 50%;
    left: 3px;
    width: 2px;
    height: 36px;
    transform: translateY(-50%);
    border-radius: 99px;
    background: var(--exo-border-strong);
    opacity: 0.45;
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out), height var(--exo-dur-fast) var(--exo-ease-out);
  }
  .pane-resizer::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    border-radius: 99px;
    background: transparent;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .pane-resizer:hover::before,
  .pane-resizer.is-dragging::before {
    opacity: 0;
  }
  .pane-resizer:hover::after,
  .pane-resizer.is-dragging::after {
    background: var(--exo-brand-accent);
  }
  .pane-resizer.is-hidden {
    display: none;
  }
  .pane-resizer.is-collapsed-edge {
    width: 10px;
    background: var(--exo-bg-subtle);
    border-left: 1px solid var(--exo-border-hairline);
  }
  .pane-resizer.is-collapsed-edge::before {
    height: 44px;
    opacity: 0.7;
  }

  /* Left Sidebar 52px Ultra-Slim Icon Rail Mode */
  .sidebar {
    width: var(--exo-sidebar-w, 232px);
    min-width: 52px;
    max-width: 520px;
  }
  .sidebar.collapsed {
    display: none;
  }
  .sidebar.is-rail {
    width: 52px !important;
    min-width: 52px;
    margin-left: 0 !important;
  }
  .sidebar.is-rail .sidebar-scroll {
    padding: 10px 6px;
    gap: 10px;
    align-items: center;
  }
  .sidebar.is-rail .nav-section {
    width: 100%;
    align-items: center;
  }
  .sidebar.is-rail .nav-section-head,
  .sidebar.is-rail .nav-item-label,
  .sidebar.is-rail .nav-count,
  .sidebar.is-rail .nav-advanced-details,
  .sidebar.is-rail .space-item-meta,
  .sidebar.is-rail .space-item-actions,
  .sidebar.is-rail .session-sub-item,
  .sidebar.is-rail .session-host-name,
  .sidebar.is-rail .sidebar-status-text,
  .sidebar.is-rail #sidebarKitsBtn,
  .sidebar.is-rail #openCreateSpaceBtn .create-space-label {
    display: none !important;
  }
  .sidebar.is-rail .nav-item,
  .sidebar.is-rail .space-item-row,
  .sidebar.is-rail .session-host-row {
    width: 38px;
    height: 36px;
    padding: 0;
    justify-content: center;
  }
  .sidebar.is-rail .sidebar-footer {
    flex-direction: column;
    align-items: center;
    padding: 8px 6px;
  }
  .sidebar.is-rail .sidebar-footer-nav {
    align-items: center;
    width: 100%;
  }
  .sidebar.is-rail .sidebar-footer-row {
    justify-content: center;
  }
  .sidebar.is-rail .sidebar-status-btn {
    width: 36px;
    justify-content: center;
    padding: 0;
  }

  /* Left Sidebar: My Spaces + New Space */
  .sidebar-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 22px;
    padding: 0 7px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    font-size: 11px;
    font-weight: 560;
  }
  .sidebar-add-btn:hover {
    background: var(--exo-brand-accent);
    color: #FFFFFF;
  }
  .spaces-rail-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .space-item-row {
    width: 100%;
    min-height: 33px;
    padding: 4px 7px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .space-item-row:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .space-item-row.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 560;
    box-shadow: var(--exo-shadow-xs);
    position: relative;
  }
  .space-item-row.is-active::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 7px;
    bottom: 7px;
    width: 3px;
    border-radius: 99px;
    background: var(--exo-brand-accent);
  }
  .space-item-main {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
    text-align: left;
    height: 100%;
  }
  .space-badge-glyph {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    font-size: 11px;
    font-weight: 600;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
  }
  .space-item-row.is-all-space .space-badge-glyph {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
  }
  .space-item-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    flex: 1;
  }
  .space-item-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .space-tpl-tag {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .space-item-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out);
  }
  .space-item-row:hover .space-item-actions,
  .space-item-row.is-active .space-item-actions {
    opacity: 1;
  }
  .space-mini-icon-btn {
    width: 20px;
    height: 20px;
    border-radius: 5px;
    display: inline-grid;
    place-items: center;
    color: var(--exo-ink-tertiary);
  }
  .space-mini-icon-btn:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }

  /* Per-Space Equal-Rights Stage View Tabs Bar (3-segment anti-overlap flex) */
  .space-tabs-bar {
    min-height: 40px;
    flex-shrink: 0;
    padding: 4px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--exo-bg-surface);
    border-bottom: 1px solid var(--exo-border-hairline);
    overflow: hidden;
  }
  .space-tabs-badge {
    flex: 0 0 auto;
    max-width: 168px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .space-tabs-scroll {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    row-gap: 4px;
    overflow-x: visible;
  }
  .space-tabs-scroll::-webkit-scrollbar {
    display: none;
  }
  .space-tabs-right {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    position: relative;
    z-index: 2;
  }
  .space-tabs-right:empty {
    display: none;
  }
  .space-context-pill {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-shell);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    white-space: nowrap;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .space-primary-label {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.space-primary-tab {
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }
  button.space-primary-tab:hover {
    background: var(--exo-bg-surface-hover);
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  button.space-primary-tab.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 620;
  }
  .space-tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 11px;
    border-radius: var(--exo-radius-sm);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    flex-shrink: 0;
    border: 1px solid transparent;
  }
  .space-tab-btn:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .space-tab-btn.is-active {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    border-color: var(--exo-ok-border);
    font-weight: 600;
  }
  .space-tab-btn.is-ext .ext-tag {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 99px;
    background: var(--exo-bg-surface);
    color: var(--exo-brand-accent-ink);
    border: 1px solid var(--exo-ok-border);
  }
  .space-tab-close {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    display: inline-grid;
    place-items: center;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    margin-left: 2px;
  }
  .space-tab-close:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }
  .space-tab-add {
    height: 26px;
    padding: 0 9px;
    border-radius: var(--exo-radius-pill);
    border: 1px dashed var(--exo-border-strong);
    color: var(--exo-ink-secondary);
    font-size: 11.5px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .space-tab-add:hover {
    border-color: var(--exo-brand-accent);
    color: var(--exo-brand-accent-ink);
    background: var(--exo-brand-accent-soft);
  }

  /* Right Collapsible Per-Space Side Workbench */
  .side-workbench {
    width: var(--exo-workbench-w, 308px);
    min-width: 200px;
    max-width: 760px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-shell);
    border-left: 1px solid var(--exo-border-hairline);
    min-height: 0;
    z-index: 38;
  }
  .side-workbench.collapsed {
    display: none;
  }
  .workbench-head {
    height: 40px;
    flex-shrink: 0;
    padding: 0 10px 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    background: var(--exo-bg-surface);
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .workbench-head-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    min-width: 0;
  }
  .workbench-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .wb-widget {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }
  .wb-widget.is-pinned {
    border-color: var(--exo-ok-border);
  }
  .wb-widget-head {
    padding: 8px 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    border-bottom: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
  }
  .wb-widget.is-folded .wb-widget-head {
    border-bottom: none;
  }
  .wb-widget-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    min-width: 0;
  }
  .wb-widget-controls {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .wb-ctrl-btn {
    height: 22px;
    padding: 0 6px;
    border-radius: 5px;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .wb-ctrl-btn:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }
  .wb-ctrl-btn.is-pinned {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .wb-widget-body {
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
  .wb-widget.is-folded .wb-widget-body,
  .wb-widget.is-folded .wb-widget-resizer {
    display: none;
  }
  .wb-widget-resizer {
    height: 7px;
    flex-shrink: 0;
    cursor: row-resize;
    position: relative;
    background: transparent;
  }
  .wb-widget-resizer::after {
    content: "";
    position: absolute;
    left: 50%;
    top: 2px;
    width: 32px;
    height: 3px;
    transform: translateX(-50%);
    border-radius: 99px;
    background: var(--exo-border-strong);
    opacity: 0.35;
    transition: opacity var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out), width var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wb-widget-resizer:hover::after,
  .wb-widget-resizer.is-dragging::after {
    opacity: 1;
    width: 52px;
    background: var(--exo-brand-accent);
  }
  .wb-progress-track {
    width: 100%;
    height: 6px;
    border-radius: 99px;
    background: var(--exo-bg-subtle);
    overflow: hidden;
  }
  .wb-progress-fill {
    height: 100%;
    border-radius: 99px;
    background: var(--exo-brand-accent);
    transition: width var(--exo-dur-base) var(--exo-ease-out);
  }
  .wb-budget-fill.is-warn { background: var(--exo-amber); }
  .wb-budget-fill.is-over { background: var(--exo-alert); }
  .wb-decision-mini {
    padding: 8px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    border-left: 3px solid var(--exo-amber);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .wb-decision-mini.is-conflict {
    border-left-color: var(--exo-role-critic);
  }
  .wb-empty-note {
    padding: 16px 12px;
    border-radius: var(--exo-radius-md);
    border: 1px dashed var(--exo-border-strong);
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    color: var(--exo-ink-tertiary);
    font-size: 12px;
  }

  /* Open Extension Stage (Full Main Stage Parity) */
  .ext-stage-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-canvas);
  }
  .ext-stage-ctx-bar {
    min-height: 38px;
    flex-shrink: 0;
    padding: 5px 14px;
    background: var(--exo-brand-accent-soft);
    border-bottom: 1px solid var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12px;
  }
  .ext-stage-ctx-left, .ext-stage-ctx-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .ext-stage-frame {
    flex: 1;
    width: 100%;
    height: 100%;
    border: none;
    background: var(--exo-bg-surface);
  }
  .mcp-native-host-card {
    max-width: 780px;
    margin: 28px auto;
    padding: 22px 24px;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-ok-border);
    box-shadow: var(--exo-shadow-sm);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  /* Full-Evidence Dual-Model Conflict Decision Arena + Live Side-by-Side Sandbox */
  .compare-stage-wrap {
    width: 100%;
    max-width: 1280px;
    margin: 0 auto;
    padding: 18px 22px 36px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .compare-header-card {
    padding: 14px 18px;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .compare-mode-tabs {
    display: inline-flex;
    padding: 3px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-shell);
    border: 1px solid var(--exo-border-hairline);
    gap: 3px;
  }
  .compare-mode-tab {
    height: 29px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
  }
  .compare-mode-tab.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
    box-shadow: var(--exo-shadow-xs);
  }
  .compare-files-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .compare-file-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-family: var(--exo-font-mono);
    font-size: 11.5px;
    color: var(--exo-ink-primary);
  }
  .compare-diff-box {
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-code);
    border: 1px solid var(--exo-border-hairline);
    padding: 10px 12px;
    font-family: var(--exo-font-mono);
    font-size: 12px;
    line-height: 1.55;
    overflow-x: auto;
    max-height: 240px;
    white-space: pre;
  }
  .diff-line-add { color: var(--exo-ok); background: var(--exo-ok-soft); display: block; padding: 0 4px; }
  .diff-line-del { color: var(--exo-alert); background: var(--exo-alert-soft); display: block; padding: 0 4px; }
  .diff-line-hunk { color: var(--exo-ink-tertiary); font-weight: 600; display: block; padding: 0 4px; }
  .compare-two-col {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    align-items: stretch;
  }
  @container stage (max-width: 680px) {
    .compare-two-col { grid-template-columns: 1fr; }
  }
  .compare-option-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    border-top: 3px solid var(--exo-brand-accent);
    box-shadow: var(--exo-shadow-xs);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .compare-option-card.opt-b {
    border-top-color: var(--exo-role-critic);
  }
  .compare-sandbox-frame-wrap {
    height: 360px;
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .compare-sandbox-iframe {
    width: 100%;
    height: 100%;
    border: none;
    background: var(--exo-bg-surface);
  }
  .compare-metrics-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .compare-metric-chip {
    padding: 5px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 11.5px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .compare-resolve-bar {
    padding: 14px 18px;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-ok-border);
    box-shadow: var(--exo-shadow-sm);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .compare-return-banner {
    padding: 8px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  /* Modals: Capability Toolbox, Create Space, Web AI Bridge */
  .modal-card.catalog-modal-card { max-width: 860px; }
  .modal-card.webai-modal-card { max-width: 720px; }
  .modal-card.create-space-modal-card { max-width: 660px; }

  .template-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
    gap: 9px;
  }
  .template-pick-card {
    padding: 11px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1.5px solid var(--exo-border-hairline);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .template-pick-card:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
  }
  .template-pick-card.is-selected {
    border-color: var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
  }
  .eco-highlight-banner {
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .catalog-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    gap: 10px;
  }
  .catalog-item-card {
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 7px;
    justify-content: space-between;
  }
  .catalog-item-card.is-active {
    border-color: var(--exo-ok-border);
    background: var(--exo-bg-surface);
  }
  .webai-compliance-bar {
    padding: 10px 13px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .webai-provider-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
    gap: 10px;
  }
  .webai-provider-card {
    padding: 12px 13px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .webai-provider-card.is-ready {
    border-color: var(--exo-ok-border);
    background: var(--exo-bg-surface);
  }
  .webai-provider-card.is-auth {
    border-color: var(--exo-amber-border);
    background: var(--exo-amber-soft);
  }

  /* Zero-AI Honest Discovery Portal Enhancements */
  .discover-hero-banner {
    padding: 14px 16px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .discover-hero-title {
    font-size: 15px;
    font-weight: 640;
    line-height: 1.45;
  }
  .discover-pillars {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
    gap: 12px;
  }
  .discover-pillar {
    padding: 13px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .discover-pillar-head {
    font-size: 13px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .discover-fallback-details {
    border-top: 1px solid var(--exo-border-hairline);
    padding-top: 10px;
    font-size: 12px;
    color: var(--exo-ink-tertiary);
  }

  .workbench-scrim {
    display: none;
    position: fixed;
    inset: 0;
    background: var(--exo-bg-scrim);
    z-index: 76;
  }
  .workbench-scrim.open {
    display: block;
  }

  @media (max-width: 980px) {
    .side-workbench {
      width: 268px;
      min-width: 220px;
    }
  }
  #sidebarToggleBtn.is-active {
    background: var(--exo-bg-surface-active);
    color: var(--exo-ink-primary);
  }

  @media (max-width: 820px) {
    .pane-resizer {
      display: none !important;
    }
    .drawer-scrim {
      position: fixed;
      top: 44px;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 55;
    }
    .sidebar {
      width: min(260px, 84vw);
      max-width: 86vw;
    }
    .sidebar.mobile-open {
      display: flex !important;
      position: fixed;
      top: 44px;
      bottom: 0;
      left: 0;
      width: min(260px, 84vw);
      max-width: 86vw;
      margin-left: 0 !important;
      z-index: 60;
      box-shadow: var(--exo-shadow-lg);
    }
    .side-peek {
      z-index: 62;
    }
    .side-workbench {
      display: none;
    }
    .side-workbench.is-drawer-open {
      display: flex !important;
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(360px, 92vw);
      max-width: 100vw;
      min-width: 0;
      z-index: 78;
      box-shadow: var(--exo-shadow-lg);
      border-left: 1px solid var(--exo-border-subtle);
    }
    .sidebar.is-rail {
      width: min(260px, 84vw) !important;
    }
  }
  @media (max-width: 720px) {
    .space-tabs-badge { display: none !important; }
    .space-tabs-bar { padding: 4px 8px; gap: 6px; }
    #themeToggleBtn {
      display: inline-flex !important;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
    }
  }
  /* Embedded Host Mode (Antigravity sidecar) */
  html[data-embedded-host] .wide-popout-hint {
    display: inline-flex;
  }
  html[data-embedded-host] .drawer-scrim {
    position: fixed;
    top: 44px;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 55;
  }
  html[data-embedded-host] .sidebar:not(.mobile-open) {
    display: none !important;
  }
  html[data-embedded-host] .sidebar.mobile-open {
    display: flex !important;
    position: fixed;
    top: 44px;
    bottom: 0;
    left: 0;
    width: min(260px, 84vw);
    max-width: 86vw;
    margin-left: 0 !important;
    z-index: 60;
    box-shadow: var(--exo-shadow-lg);
  }
  html[data-embedded-host] .side-peek {
    z-index: 62;
  }
  html[data-embedded-host] .pane-resizer {
    display: none !important;
  }
  html[data-embedded-host] .side-workbench:not(.is-drawer-open) {
    display: none !important;
  }
  html[data-embedded-host] .side-workbench.is-drawer-open {
    display: flex !important;
    position: fixed;
    top: 44px;
    right: 0;
    bottom: 0;
    width: min(360px, 92vw);
    max-width: 100vw;
    min-width: 0;
    z-index: 78;
    box-shadow: var(--exo-shadow-lg);
    border-left: 1px solid var(--exo-border-subtle);
  }
  @media (max-width: 520px) {
    .side-workbench.is-drawer-open,
    html[data-embedded-host] .side-workbench.is-drawer-open {
      top: auto;
      left: 0;
      right: 0;
      bottom: 0;
      width: 100vw;
      height: min(76vh, 560px);
      border-left: none;
      border-top: 1px solid var(--exo-border-subtle);
      border-radius: 16px 16px 0 0;
    }
  }
  .wide-popout-hint { display: none; }
  @media (max-width: 640px) {
    .wide-popout-hint { display: inline-flex; }
  }

  .host-pill.is-summary-host { display: none; }

  /* ==========================================================================
     16. FULL-WINDOW DRAG-AND-DROP OVERLAY, COMPOSER ATTACHMENTS & IN-PLACE PREVIEW
     ========================================================================== */
  .composer-attach-btn {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .composer-attach-btn:hover:not(:disabled) {
    background: var(--exo-bg-subtle);
    color: var(--exo-brand-accent-ink);
  }
  .composer-attach-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding: 4px 4px 2px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  .peek-attach-bar {
    border-top: none;
    padding: 2px 0 0;
  }
  .msg-attach-list {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .att-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 240px;
    padding: 3px 6px 3px 4px;
    border-radius: 8px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12px;
    color: var(--exo-ink-primary);
    line-height: 1.2;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .att-chip:hover {
    border-color: var(--exo-brand-accent);
    background: var(--exo-bg-surface-hover);
  }
  .att-chip.is-uploading {
    color: var(--exo-ink-tertiary);
    padding: 4px 9px;
  }
  .att-chip-main {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
    color: inherit;
    text-align: left;
  }
  .att-thumb {
    width: 26px;
    height: 26px;
    border-radius: 5px;
    object-fit: cover;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    flex-shrink: 0;
    display: block;
  }
  .att-ext-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    height: 24px;
    padding: 0 5px;
    border-radius: 5px;
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    font-family: var(--exo-font-mono);
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .att-chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 146px;
    font-size: 12px;
  }
  .att-chip-rm {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--exo-ink-tertiary);
    font-size: 14px;
    line-height: 1;
    flex-shrink: 0;
  }
  .att-chip-rm:hover:not(:disabled) {
    background: var(--exo-alert-soft);
    color: var(--exo-alert);
  }

  .global-drop-overlay {
    position: fixed;
    inset: 0;
    z-index: 140;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background: color-mix(in srgb, var(--exo-bg-canvas) 74%, transparent);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    pointer-events: none;
  }
  .global-drop-card {
    width: min(420px, 88vw);
    padding: 28px 24px;
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 2px dashed var(--exo-brand-accent);
    box-shadow: var(--exo-shadow-lg);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 8px;
  }
  .global-drop-icon {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .global-drop-title {
    font-size: 15.5px;
    font-weight: 620;
    color: var(--exo-ink-primary);
  }
  .global-drop-sub {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
  }
  .global-drop-target {
    margin-top: 2px;
    padding: 3px 10px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-tertiary);
    font-size: 11.5px;
  }

  .modal-card.att-preview-modal-card {
    width: min(880px, 94vw);
    max-width: 94vw;
  }
  .att-preview-head-info {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    flex: 1 1 auto;
    flex-wrap: wrap;
  }
  .att-preview-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .att-preview-meta {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .att-preview-head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .att-preview-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 180px;
    max-height: 76vh;
    overflow: auto;
  }
  .att-preview-img {
    display: block;
    max-width: 100%;
    max-height: 70vh;
    margin: 0 auto;
    border-radius: var(--exo-radius-md);
    object-fit: contain;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
  }
  .att-preview-pdf {
    width: 100%;
    height: min(70vh, 620px);
    border: 1px solid var(--exo-border-hairline);
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
  }
  .att-preview-code {
    margin: 0;
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-code);
    border: 1px solid var(--exo-border-hairline);
    font-family: var(--exo-font-mono);
    font-size: 12px;
    line-height: 1.6;
    color: var(--exo-ink-primary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 68vh;
    overflow: auto;
  }
  .att-preview-fallback {
    padding: 20px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13px;
    color: var(--exo-ink-secondary);
  }
  .att-preview-path-line {
    padding: 6px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-subtle);
    font-family: var(--exo-font-mono);
    font-size: 11.5px;
    color: var(--exo-ink-primary);
    word-break: break-all;
  }

  /* ==========================================================================
     17. WARM MINIMALIST REFINEMENT, COLLAPSIBLE CATALOG & RECENT PREVIEWS
     ========================================================================== */
  .stage-container {
    padding: 24px 30px 44px;
    gap: 22px;
  }
  .section-title {
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.015em;
  }
  .section-sub {
    font-size: 12.5px;
    color: var(--exo-ink-tertiary);
    line-height: 1.5;
  }
  /* De-box nested engineering feel: crisp hairline surfaces, light breathability */
  .panel-card,
  .ws-card,
  .topic-card,
  .ready-card,
  .bp-paper,
  .tk-card,
  .mem-cabin,
  .asset-card {
    box-shadow: none;
    border-color: var(--exo-border-hairline);
  }
  .ws-card {
    padding: 16px 18px 14px;
    gap: 10px;
  }
  .ws-card:hover {
    border-color: var(--exo-border-strong);
    box-shadow: var(--exo-shadow-xs);
  }
  .ws-card.is-current {
    border-color: color-mix(in srgb, var(--exo-brand-accent) 32%, var(--exo-border-hairline));
  }
  .ws-card-actions {
    border-top-color: color-mix(in srgb, var(--exo-border-hairline) 75%, transparent);
    padding-top: 8px;
  }
  /* Restrain green pill spam: keep non-critical pills calm & neutral */
  .ws-card .pill-chip.ok,
  .asset-card .pill-chip.ok,
  .wb-widget .pill-chip.ok {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
  }
  .ws-card .pill-chip.ok::before,
  .asset-card .pill-chip.ok::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--exo-ok);
    display: inline-block;
  }
  .wb-widget {
    box-shadow: none;
    background: var(--exo-bg-surface);
  }
  .wb-widget-body {
    background: transparent;
  }

  /* Enhanced Left Sidebar Live Sessions (lastMessagePreview + hover split pin) */
  .session-sub-wrap {
    position: relative;
    display: flex;
    align-items: stretch;
    border-radius: 8px;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .session-sub-wrap:hover {
    background: var(--exo-bg-surface-hover);
  }
  .session-sub-wrap.is-active {
    background: var(--exo-bg-surface);
    box-shadow: var(--exo-shadow-xs);
  }
  .session-sub-wrap.is-active::before {
    content: "";
    position: absolute;
    left: 2px;
    top: 7px;
    bottom: 7px;
    width: 3px;
    border-radius: 99px;
    background: var(--exo-brand-accent);
  }
  .session-sub-wrap .session-sub-item {
    flex: 1 1 auto;
    min-width: 0;
    padding: 6px 6px 6px 26px;
    background: transparent;
  }
  .session-sub-wrap .session-sub-item:hover {
    background: transparent;
  }
  .session-sub-wrap.is-active .session-sub-title {
    color: var(--exo-ink-primary);
    font-weight: 560;
  }
  .session-sub-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    display: inline-block;
  }
  .session-sub-dot.is-busy {
    background: var(--exo-brand-accent);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
    animation: exo-breathe 2.2s var(--exo-ease-gentle) infinite;
  }
  .session-sub-dot.is-wait {
    background: var(--exo-amber);
    box-shadow: 0 0 0 3px var(--exo-amber-soft);
  }
  .session-sub-dot.is-unknown {
    background: var(--exo-ink-quaternary);
    box-shadow: 0 0 0 2px var(--exo-bg-subtle);
  }
  .session-sub-preview {
    font-size: 11px;
    line-height: 1.38;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 1px;
  }
  .session-sub-split-btn {
    width: 24px;
    margin: 4px 4px 4px 0;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--exo-ink-tertiary);
    opacity: 0;
    flex-shrink: 0;
  }
  .session-sub-wrap:hover .session-sub-split-btn,
  .session-sub-wrap.is-active .session-sub-split-btn,
  .session-sub-split-btn.is-pinned {
    opacity: 1;
  }
  .session-sub-split-btn:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-brand-accent-ink);
  }
  .session-sub-split-btn.is-pinned {
    color: var(--exo-brand-accent-ink);
    background: var(--exo-brand-accent-soft);
  }
  .sidebar.is-rail .session-sub-wrap {
    display: none !important;
  }

  /* Collapsible 4-Group All-Features Catalog */
  .catalog-groups-wrap {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .catalog-group {
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    overflow: hidden;
  }
  .catalog-group > summary {
    list-style: none;
    cursor: pointer;
    padding: 11px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    user-select: none;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .catalog-group > summary::-webkit-details-marker { display: none; }
  .catalog-group > summary:hover {
    background: var(--exo-bg-surface-hover);
  }
  .catalog-group-head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .catalog-group-chevron {
    width: 14px;
    height: 14px;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
    transition: transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .catalog-group[open] .catalog-group-chevron {
    transform: rotate(90deg);
  }
  .catalog-group-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .catalog-group-sub {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .catalog-group-body {
    padding: 2px 12px 12px;
    border-top: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
  }
  .catalog-group-body .catalog-grid {
    margin-top: 10px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
    gap: 8px;
  }
  .catalog-group-body .catalog-item-card {
    background: var(--exo-bg-surface);
    padding: 10px 12px;
    gap: 5px;
  }

  /* Empty Preview Fallback: Recent Pushed Previews Across Projects */
  .recent-previews-box {
    width: min(760px, 100%);
    margin-top: 10px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .recent-previews-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-secondary);
  }
  .recent-previews-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
    gap: 10px;
  }
  .recent-preview-card {
    width: 100%;
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .recent-preview-card:hover {
    border-color: var(--exo-brand-accent);
    background: var(--exo-bg-surface-hover);
  }
  .recent-preview-thumb {
    width: 100%;
    height: 92px;
    border-radius: 7px;
    object-fit: cover;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: block;
  }
  .recent-preview-proj {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .recent-preview-title {
    font-size: 13px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    line-height: 1.4;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* ==========================================================================
     18. MULTI-HARNESS LIVE STAGE, RICH MARKDOWN/MATH, SPLIT VIEW & 430px BAR
     ========================================================================== */
  /* Topbar Narrow Single-Row Nav (hidden on desktop wide, shown <= 520px) */
  .narrow-nav-wrap {
    display: none;
    align-items: center;
    min-width: 0;
    flex: 1 1 auto;
  }
  .narrow-view-select {
    appearance: none;
    -webkit-appearance: none;
    height: 28px;
    max-width: 100%;
    min-width: 72px;
    padding: 0 22px 0 9px;
    border-radius: var(--exo-radius-sm);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-size: 12.5px;
    font-weight: 560;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Space Tabs Bar: Live Session Tabs + Split Compare Trigger */
  .space-live-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 27px;
    max-width: 186px;
    padding: 0 7px 0 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
  }
  .space-live-tab:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .space-live-tab.is-active {
    background: var(--exo-bg-surface);
    border-color: var(--exo-brand-accent);
    color: var(--exo-ink-primary);
    font-weight: 560;
    box-shadow: var(--exo-shadow-xs);
  }
  .space-live-tab-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .space-live-tab-dot.role-host { background: var(--exo-role-host); }
  .space-live-tab-dot.role-codex { background: #1E7E70; }
  .space-live-tab-dot.role-api-observer { background: linear-gradient(135deg, #0F766E 0%, #D97706 100%); }
  .space-live-tab-dot.role-fast { background: var(--exo-role-fast); }
  .space-live-tab-dot.role-critic { background: var(--exo-role-critic); }
  .space-live-tab-dot.role-mobile { background: var(--exo-role-mobile); }
  .space-live-tab-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .space-live-tab-close {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    display: inline-grid;
    place-items: center;
    font-size: 13px;
    line-height: 1;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .space-live-tab-close:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }
  .split-toggle-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 27px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    color: var(--exo-ink-secondary);
    font-size: 12px;
    font-weight: 520;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .split-toggle-btn:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
    background: var(--exo-bg-surface-hover);
  }
  .split-toggle-btn.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 580;
  }

  /* Multi-Harness Split Stage Shell */
  .stage-split-shell {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: row;
    position: relative;
    overflow: hidden;
  }
  .stage-primary-pane {
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }
  .stage-split-shell.is-split .stage-primary-pane {
    flex: 0 0 var(--exo-split-primary, 50%);
    min-width: 280px;
  }
  .split-divider {
    width: 7px;
    flex-shrink: 0;
    position: relative;
    cursor: col-resize;
    background: var(--exo-bg-canvas);
    border-left: 1px solid var(--exo-border-hairline);
    border-right: 1px solid var(--exo-border-hairline);
    z-index: 12;
  }
  .split-divider::after {
    content: "";
    position: absolute;
    top: 50%;
    left: 50%;
    width: 2px;
    height: 36px;
    transform: translate(-50%, -50%);
    border-radius: 99px;
    background: var(--exo-border-strong);
    opacity: 0.6;
  }
  .split-divider:hover,
  .split-divider.is-dragging {
    background: var(--exo-brand-accent-soft);
  }
  .split-divider:hover::after,
  .split-divider.is-dragging::after {
    background: var(--exo-brand-accent);
    opacity: 1;
  }
  .stage-split-pane {
    flex: 1 1 0;
    min-width: 280px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-canvas);
    overflow: hidden;
    position: relative;
  }
  .split-pane-bar {
    height: 40px;
    min-height: 40px;
    flex-shrink: 0;
    padding: 0 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--exo-bg-surface);
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .split-pane-select {
    flex: 1 1 auto;
    min-width: 0;
    max-width: 340px;
    height: 27px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    color: var(--exo-ink-primary);
    font-size: 12px;
    font-weight: 540;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .split-pane-select:hover {
    border-color: var(--exo-border-strong);
  }
  .split-pane-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .split-expand-btn {
    height: 26px;
    padding: 0 9px;
    font-size: 11.5px;
    white-space: nowrap;
  }
  .split-pane-body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }
  .split-pane-iframe {
    width: 100%;
    height: 100%;
    flex: 1;
    border: none;
    background: var(--exo-bg-surface);
  }

  /* Live Session Stage (Primary & Split Reusable) */
  .live-session-stage {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--exo-bg-canvas);
    position: relative;
    overflow: hidden;
  }
  .live-sess-head {
    height: 44px;
    min-height: 44px;
    flex-shrink: 0;
    padding: 0 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    background: var(--exo-bg-surface);
    border-bottom: 1px solid var(--exo-border-hairline);
    position: relative;
    z-index: 10;
  }
  .live-sess-head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 auto;
  }
  .live-sess-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .live-sess-proj-pill {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
    font-size: 11px;
    font-weight: 500;
    white-space: nowrap;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 0;
  }
  .live-sess-proj-pill:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .live-sess-head-right {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    position: relative;
  }
  .live-sess-more-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 268px;
    max-width: calc(100vw - 24px);
    padding: 10px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-elevated);
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-lg);
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 50;
  }
  .live-more-row {
    width: 100%;
    padding: 7px 9px;
    border-radius: var(--exo-radius-sm);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    text-align: left;
  }
  .live-more-row:hover {
    background: var(--exo-bg-surface-hover);
  }
  .live-more-divider {
    height: 1px;
    background: var(--exo-border-hairline);
  }

  /* Message Stream Canvas */
  .live-sess-feed-wrap {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .live-sess-feed {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overflow-anchor: none;
    padding: 20px 22px 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .live-sess-stream-inner {
    width: 100%;
    max-width: 820px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .live-sess-empty {
    margin: auto;
    max-width: 440px;
    padding: 36px 20px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--exo-ink-secondary);
  }
  .live-sess-notice {
    max-width: 820px;
    width: 100%;
    margin: 0 auto;
    padding: 8px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    line-height: 1.5;
  }

  /* User Message Bubble (Restrained Warm Teal Tint, Right-Aligned) */
  .live-msg-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .live-msg-row.is-user {
    align-items: flex-end;
  }
  .live-msg-row.is-ai,
  .live-msg-row.is-relay {
    align-items: flex-start;
  }
  .live-msg-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    padding: 0 4px;
  }
  .live-bubble-user {
    max-width: min(78%, 620px);
    padding: 10px 14px;
    border-radius: 14px 14px 4px 14px;
    background: var(--exo-bubble-user-bg);
    border: 1px solid var(--exo-bubble-user-border);
    color: var(--exo-bubble-user-ink);
    font-size: 14px;
    line-height: 1.62;
    word-break: break-word;
    white-space: pre-wrap;
  }
  .live-bubble-user.is-optimistic {
    opacity: 0.78;
  }
  .live-bubble-user.is-failed-send {
    border-style: dashed;
    border-color: var(--exo-amber-border);
    background: var(--exo-amber-soft);
    color: var(--exo-ink-primary);
  }
  .live-bubble-user.is-failed-send.is-rejected-send {
    border-color: var(--exo-alert-border);
    background: var(--exo-alert-soft);
  }
  .live-failed-send-foot {
    max-width: min(78%, 620px);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 3px 4px 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--exo-amber);
  }
  .live-failed-send-foot.is-rejected-send {
    color: var(--exo-alert);
  }
  .live-failed-send-status {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
  }
  .live-failed-send-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    background: currentColor;
  }
  .live-failed-send-reason {
    color: var(--exo-ink-tertiary);
    font-size: 11px;
  }
  .live-failed-send-actions {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .live-failed-act-btn {
    height: 22px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out), background var(--exo-dur-fast) var(--exo-ease-out);
  }
  .live-failed-act-btn:hover {
    color: var(--exo-ink-primary);
    border-color: var(--exo-border-strong);
  }
  .live-failed-act-btn.is-primary {
    color: var(--exo-ink-primary);
    border-color: var(--exo-amber-border);
    background: var(--exo-bg-surface);
  }
  .live-failed-send-foot.is-rejected-send .live-failed-act-btn.is-primary {
    border-color: var(--exo-alert-border);
  }
  .live-failed-act-btn.is-quiet {
    color: var(--exo-ink-tertiary);
    background: transparent;
  }
  .live-failed-act-btn.is-quiet:hover {
    color: var(--exo-ink-secondary);
  }

  /* Unwrapped Internal Collaboration Relay Card (Left-Aligned, NEVER masquerades as owner bubble) */
  .live-card-relay {
    width: 100%;
    max-width: 720px;
    padding: 10px 14px;
    border-radius: 4px 12px 12px 12px;
    background: var(--exo-relay-bg);
    border: 1px solid var(--exo-relay-border);
    border-left: 3px solid var(--exo-relay-accent);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .live-card-relay-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
  }
  .live-relay-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 560;
    color: var(--exo-relay-accent);
  }
  .live-card-relay-body {
    font-size: 13.5px;
    line-height: 1.62;
    color: var(--exo-ink-primary);
    word-break: break-word;
  }

  /* AI Reply Document Layout (Clean, Breathing Room, Zero Nested Heavy Boxes) */
  .live-msg-ai-wrap {
    width: 100%;
    display: flex;
    gap: 10px;
    align-items: flex-start;
    min-width: 0;
  }
  .live-msg-ai-body {
    flex: 1 1 auto;
    min-width: 0;
    padding-top: 1px;
    font-size: 14px;
    line-height: 1.7;
    color: var(--exo-ink-primary);
    word-break: break-word;
  }

  /* Rich Markdown, Tables, Code Blocks & Formula Styling */
  .md-body {
    display: flex;
    flex-direction: column;
    gap: 9px;
    min-width: 0;
  }
  .md-body > *:first-child { margin-top: 0; }
  .md-body > *:last-child { margin-bottom: 0; }
  .md-body p {
    margin: 0;
    line-height: 1.7;
  }
  .md-body h1, .md-body h2, .md-body h3, .md-body h4 {
    margin: 6px 0 2px;
    font-weight: 620;
    line-height: 1.38;
    color: var(--exo-ink-primary);
    letter-spacing: -0.01em;
  }
  .md-body h1 { font-size: 17px; }
  .md-body h2 { font-size: 15.5px; }
  .md-body h3 { font-size: 14.5px; }
  .md-body h4 { font-size: 13.5px; color: var(--exo-ink-secondary); }
  .md-body ul, .md-body ol {
    margin: 0;
    padding-left: 20px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .md-body li {
    line-height: 1.65;
  }
  .md-body blockquote {
    margin: 2px 0;
    padding: 6px 12px;
    border-left: 2.5px solid var(--exo-border-strong);
    background: var(--exo-bg-subtle);
    border-radius: 0 8px 8px 0;
    color: var(--exo-ink-secondary);
  }
  .md-body hr {
    border: none;
    height: 1px;
    background: var(--exo-border-hairline);
    margin: 6px 0;
  }
  .md-body a {
    color: var(--exo-brand-accent-ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .md-inline-code {
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--exo-bg-code);
    border: 1px solid var(--exo-border-hairline);
    font-family: var(--exo-font-mono);
    font-size: 12.5px;
    color: var(--exo-ink-primary);
  }
  .md-code-block {
    border-radius: 10px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-code);
    overflow: hidden;
  }
  .md-code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    background: var(--exo-code-head-bg);
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    font-family: var(--exo-font-mono);
  }
  .md-code-copy {
    height: 22px;
    padding: 0 8px;
    border-radius: 5px;
    font-family: var(--exo-font-sans);
    font-size: 11px;
    color: var(--exo-ink-secondary);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
  }
  .md-code-copy:hover {
    color: var(--exo-ink-primary);
    border-color: var(--exo-border-strong);
  }
  .md-code-pre {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    font-family: var(--exo-font-mono);
    font-size: 12.5px;
    line-height: 1.58;
    color: var(--exo-ink-primary);
    white-space: pre;
  }
  .md-table-wrap {
    width: 100%;
    overflow-x: auto;
    border-radius: 9px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
  }
  .md-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    line-height: 1.5;
  }
  .md-table th,
  .md-table td {
    padding: 7px 11px;
    text-align: left;
    border-bottom: 1px solid var(--exo-border-hairline);
    vertical-align: top;
  }
  .md-table th {
    background: var(--exo-table-head-bg);
    font-weight: 600;
    color: var(--exo-ink-primary);
    white-space: nowrap;
  }
  .md-table tr:last-child td {
    border-bottom: none;
  }
  .md-math-inline {
    display: inline-block;
    padding: 0 4px;
    margin: 0 1px;
    border-radius: 4px;
    background: var(--exo-math-bg);
    font-family: "Cambria Math", "STIX Two Math", Georgia, serif;
    font-size: 0.96em;
    color: var(--exo-ink-primary);
  }
  .md-math-block {
    padding: 10px 14px;
    border-radius: 9px;
    background: var(--exo-math-bg);
    border: 1px solid var(--exo-border-hairline);
    font-family: "Cambria Math", "STIX Two Math", Georgia, serif;
    font-size: 15px;
    line-height: 1.65;
    text-align: center;
    overflow-x: auto;
    color: var(--exo-ink-primary);
  }
  .md-frac {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    vertical-align: middle;
    margin: 0 2px;
    font-size: 0.86em;
    line-height: 1.15;
  }
  .md-frac-num {
    padding: 0 3px 1px;
    border-bottom: 1px solid currentColor;
  }
  .md-frac-den {
    padding: 1px 3px 0;
  }
  .md-inline-img-btn {
    display: inline-block;
    margin: 4px 6px 4px 0;
    padding: 0;
    border-radius: 9px;
    overflow: hidden;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    max-width: min(320px, 100%);
  }
  .md-inline-img-btn:hover {
    border-color: var(--exo-brand-accent);
  }
  .md-inline-img {
    display: block;
    max-width: 100%;
    max-height: 220px;
    object-fit: contain;
  }

  /* Thinking Shimmer & Scroll-to-Bottom Pill */
  .live-thinking-bar {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    width: fit-content;
  }
  .live-thinking-dots {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .live-thinking-dots span {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--exo-brand-accent);
    opacity: 0.35;
    animation: exo-think-pulse 1.4s ease-in-out infinite;
  }
  .live-thinking-dots span:nth-child(2) { animation-delay: 0.2s; }
  .live-thinking-dots span:nth-child(3) { animation-delay: 0.4s; }
  @keyframes exo-think-pulse {
    0%, 80%, 100% { opacity: 0.28; transform: scale(0.85); }
    40% { opacity: 1; transform: scale(1.12); }
  }
  .live-terminal-bar {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    font-size: 12px;
    line-height: 1.4;
    color: var(--exo-ink-secondary);
    width: fit-content;
    max-width: 100%;
  }
  .live-sess-empty + .live-terminal-bar {
    align-self: center;
  }
  .live-terminal-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--exo-ink-tertiary);
  }
  .live-terminal-bar.is-interrupted {
    background: var(--exo-amber-soft);
    border-color: var(--exo-amber-border);
    color: var(--exo-amber);
  }
  .live-terminal-bar.is-interrupted .live-terminal-dot {
    background: var(--exo-amber);
  }
  .live-terminal-bar.is-failed {
    background: var(--exo-alert-soft);
    border-color: var(--exo-alert-border);
    color: var(--exo-alert);
  }
  .live-terminal-bar.is-failed .live-terminal-dot {
    background: var(--exo-alert);
  }
  .live-new-msg-pill {
    position: absolute;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    height: 28px;
    padding: 0 12px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-strong);
    box-shadow: var(--exo-shadow-sm);
    font-size: 12px;
    font-weight: 540;
    color: var(--exo-brand-accent-ink);
    z-index: 8;
  }

  /* Unified Live Session Composer Footer */
  .live-sess-composer-wrap {
    flex-shrink: 0;
    padding: 10px 18px 14px;
    background: var(--exo-bg-canvas);
    border-top: 1px solid var(--exo-border-hairline);
  }
  .live-sess-composer {
    max-width: 820px;
    margin: 0 auto;
    border-radius: 14px;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .live-sess-composer:focus-within {
    border-color: var(--exo-border-focus);
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft);
  }
  .live-composer-mode-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--exo-border-hairline);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    flex-wrap: wrap;
  }
  .live-composer-handoff-title {
    flex: 1 1 160px;
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    font-size: 12px;
    color: var(--exo-ink-primary);
  }
  .live-composer-row {
    display: flex;
    align-items: flex-end;
    gap: 7px;
  }
  .live-composer-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 28px;
    max-height: 150px;
    padding: 4px 6px;
    border: none;
    background: transparent;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--exo-ink-primary);
    resize: none;
    overflow-y: auto;
  }
  .live-composer-input::placeholder {
    color: var(--exo-ink-tertiary);
  }
  .live-composer-send {
    height: 30px;
    padding: 0 13px;
    border-radius: 8px;
    background: var(--exo-action-primary-bg);
    color: var(--exo-action-primary-ink);
    font-size: 12.5px;
    font-weight: 540;
    flex-shrink: 0;
  }
  .live-composer-send:hover:not(:disabled) {
    background: var(--exo-action-primary-hover);
  }

  /* ==========================================================================
     WORKFLOWS STAGE (RUNS, STEP RAILS, INLINE HUMAN GATES, SNAPSHOTS & TEMPLATES)
     ========================================================================== */
  .wf-root {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .wf-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .wf-header-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .wf-page-title {
    font-size: 17px;
    font-weight: 620;
    letter-spacing: -0.015em;
    color: var(--exo-ink-primary);
    line-height: 1.25;
  }
  .wf-stat-chips {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wf-toolbar-actions {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .wf-scope-seg {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 8px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
  }
  .wf-scope-btn {
    height: 23px;
    padding: 0 9px;
    border-radius: 6px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--exo-ink-secondary);
  }
  .wf-scope-btn:hover {
    color: var(--exo-ink-primary);
  }
  .wf-scope-btn.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 580;
    box-shadow: var(--exo-shadow-xs);
  }
  .wf-error-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 9px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-amber-soft);
    border: 1px solid var(--exo-amber-border);
    color: var(--exo-amber);
    font-size: 12.5px;
  }
  .wf-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .wf-sub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .wf-sub-title-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .wf-sub-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    letter-spacing: -0.01em;
  }
  .wf-sub-hint {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
  }
  .wf-muted-time {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    white-space: nowrap;
  }

  /* Run Cards */
  .wf-runs-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .wf-run-card {
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    border-radius: var(--exo-radius-md);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-xs);
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-run-card:hover {
    border-color: var(--exo-border-strong);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-sm);
  }
  .wf-run-card.is-waiting {
    border-color: var(--exo-amber-border);
  }
  .wf-run-card.is-running {
    border-color: var(--exo-ok-border);
  }
  .wf-run-card.is-aborted {
    opacity: 0.86;
  }
  .wf-run-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .wf-run-head-left {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
    min-width: 0;
    flex: 1 1 240px;
  }
  .wf-run-title {
    margin: 0;
    font-size: 14.5px;
    font-weight: 610;
    color: var(--exo-ink-primary);
    line-height: 1.35;
    letter-spacing: -0.01em;
  }
  .wf-run-head-right {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .wf-round-pill {
    font-size: 11.5px;
    font-weight: 540;
    color: var(--exo-ink-secondary);
    padding: 2px 8px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
  }
  .wf-run-goal {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 13px;
    line-height: 1.55;
    color: var(--exo-ink-secondary);
  }
  .wf-goal-lbl {
    font-size: 11px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--exo-bg-subtle);
    flex-shrink: 0;
  }

  /* Ordered Visual Step Rail */
  .wf-step-rail {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 9px 11px;
    border-radius: 10px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
  }
  .wf-step-node {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px 6px 8px;
    border-radius: 8px;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    min-width: 0;
    width: 100%;
  }
  .wf-step-num {
    width: 19px;
    height: 19px;
    border-radius: 50%;
    display: inline-grid;
    place-items: center;
    font-size: 10.5px;
    font-weight: 620;
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
    flex-shrink: 0;
  }
  .wf-step-info {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .wf-step-title {
    font-size: 12px;
    font-weight: 540;
    color: var(--exo-ink-primary);
    line-height: 1.3;
  }
  .wf-step-kind {
    font-size: 10.5px;
    color: var(--exo-ink-tertiary);
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--exo-bg-subtle);
    white-space: nowrap;
  }
  .wf-step-kind.is-gate-kind {
    color: var(--exo-amber);
    background: var(--exo-amber-soft);
  }
  .wf-step-connector {
    width: 14px;
    height: 1.5px;
    background: var(--exo-border-subtle);
    border-radius: 2px;
    flex-shrink: 0;
  }
  .wf-step-connector.is-done {
    background: var(--exo-ok);
    opacity: 0.6;
  }
  .wf-step-node.is-done-step {
    border-color: var(--exo-ok-border);
  }
  .wf-step-node.is-done-step .wf-step-num {
    background: var(--exo-ok-soft);
    color: var(--exo-ok);
  }
  .wf-step-node.is-active-step {
    border-color: var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
  }
  .wf-step-node.is-active-step .wf-step-num {
    background: var(--exo-brand-accent);
    color: #FFFFFF;
  }
  .wf-step-node.is-waiting-step {
    border-color: var(--exo-amber-border);
    background: var(--exo-amber-soft);
    box-shadow: 0 0 0 2px var(--exo-amber-soft);
  }
  .wf-step-node.is-waiting-step .wf-step-num {
    background: var(--exo-amber);
    color: #FFFFFF;
  }

  /* Generic Metrics Strip */
  .wf-metrics-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wf-metric-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 6px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    font-size: 11.5px;
    line-height: 1.3;
  }
  .wf-metric-key {
    color: var(--exo-ink-tertiary);
  }
  .wf-metric-val {
    color: var(--exo-ink-primary);
    font-weight: 580;
  }

  /* Preview & Conclude Links Row */
  .wf-run-links {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .wf-split-preview-btn {
    max-width: 100%;
    overflow: hidden;
  }
  .wf-split-preview-btn .wf-preview-sub {
    color: rgba(255, 255, 255, 0.86);
    border-left-color: rgba(255, 255, 255, 0.32);
  }
  .wf-preview-btn {
    max-width: 100%;
    overflow: hidden;
  }
  .wf-preview-sub {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
    padding-left: 5px;
    border-left: 1px solid var(--exo-border-subtle);
  }

  /* Quick Referenced Files Bar */
  .wf-quick-files {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wf-qfile-pill {
    display: inline-flex;
    align-items: stretch;
    border-radius: 7px;
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-canvas);
    overflow: hidden;
    max-width: 100%;
  }
  .wf-qfile-open,
  .wf-qfile-reveal {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--exo-ink-secondary);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    font-family: inherit;
    transition: background var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-qfile-open {
    padding: 4px 8px;
    font-size: 11.5px;
    font-weight: 520;
    line-height: 1.25;
    max-width: 220px;
  }
  .wf-qfile-open span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wf-qfile-reveal {
    padding: 4px 6px;
    border-left: 1px solid var(--exo-border-hairline);
    color: var(--exo-ink-tertiary);
  }
  .wf-qfile-open:hover {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent);
  }
  .wf-qfile-reveal:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }

  /* Clickable Gate Preview Capsule & Inline Question Chips */
  .wf-gate-preview-pill {
    cursor: pointer;
    font-family: inherit;
    border: 1px solid var(--exo-brand-accent);
    background: var(--exo-bg-surface);
    color: var(--exo-brand-accent);
    transition: background var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-gate-preview-pill:hover {
    background: var(--exo-brand-accent);
    color: #FFFFFF;
  }
  .wf-inline-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 6px;
    margin: 0 2px;
    border-radius: 5px;
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-family: inherit;
    font-size: 12px;
    font-weight: 530;
    line-height: 1.45;
    vertical-align: baseline;
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-inline-chip .ic {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
  }
  .wf-inline-preview {
    border-color: var(--exo-brand-accent);
    color: var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
  }
  .wf-inline-preview:hover {
    background: var(--exo-brand-accent);
    color: #FFFFFF;
  }
  .wf-inline-file {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .wf-inline-file:hover {
    border-color: var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent);
  }

  /* Inline Human Gate Panel */
  .wf-gate-box {
    border-radius: 10px;
    background: var(--exo-amber-soft);
    border: 1px solid var(--exo-amber-border);
    border-left: 3px solid var(--exo-amber);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .wf-gate-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .wf-gate-head-left {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .wf-gate-kicker {
    font-size: 12.5px;
    font-weight: 620;
    color: var(--exo-amber);
  }
  .wf-gate-question {
    font-size: 13px;
    line-height: 1.6;
    color: var(--exo-ink-primary);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .wf-gate-input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .wf-gate-input-row .wf-gate-input {
    flex: 1 1 auto;
    min-width: 0;
    width: auto;
  }
  .wf-gate-custom-btn {
    flex-shrink: 0;
    height: 32px;
    padding: 0 12px;
    white-space: nowrap;
  }
  .wf-gate-input {
    width: 100%;
    height: 32px;
    font-size: 12.5px;
    background: var(--exo-bg-surface);
  }
  .wf-gate-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .wf-gate-confirm-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 9px 11px;
    border-radius: 8px;
    background: var(--exo-amber-soft, rgba(217, 119, 6, 0.1));
    border: 1px solid rgba(217, 119, 6, 0.32);
    font-size: 12.5px;
    color: var(--exo-ink-primary);
    line-height: 1.5;
  }
  .wf-gate-confirm-copy {
    flex: 1 1 220px;
  }
  .wf-gate-confirm-btns {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .wf-last-feedback {
    font-size: 12px;
    color: var(--exo-ink-secondary);
    padding: 6px 10px;
    border-radius: 7px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    line-height: 1.5;
  }
  .wf-last-feedback-lbl {
    color: var(--exo-ink-tertiary);
    font-weight: 540;
  }

  /* Historical Rounds & Snapshots Fold */
  .wf-rounds-fold {
    border-top: 1px solid var(--exo-border-hairline);
    padding-top: 9px;
  }
  .wf-rounds-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    list-style: none;
    font-size: 12px;
    font-weight: 540;
    color: var(--exo-ink-secondary);
    user-select: none;
  }
  .wf-rounds-summary::-webkit-details-marker { display: none; }
  .wf-rounds-summary:hover { color: var(--exo-ink-primary); }
  .wf-rounds-fold-hint {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    font-weight: 450;
  }
  .wf-rounds-list {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .wf-round-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    flex-wrap: wrap;
  }
  .wf-round-row.is-rolled-back {
    opacity: 0.72;
  }
  .wf-round-main {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
    flex: 1 1 220px;
  }
  .wf-round-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wf-round-idx {
    font-size: 12px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .wf-round-summary {
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--exo-ink-secondary);
    word-break: break-word;
  }
  .wf-round-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .wf-rb-confirm-group {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  /* Saved Workflow Definition Cards */
  .wf-def-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    gap: 12px;
  }
  .wf-def-card {
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    border-radius: var(--exo-radius-md);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-xs);
    padding: 14px 15px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-def-card:hover {
    border-color: var(--exo-border-strong);
    box-shadow: var(--exo-inset-highlight), var(--exo-shadow-sm);
  }
  .wf-def-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .wf-def-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .wf-def-title {
    margin: 0;
    font-size: 14px;
    font-weight: 610;
    color: var(--exo-ink-primary);
    line-height: 1.35;
  }
  .wf-def-badges {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .wf-def-desc {
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--exo-ink-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .wf-def-files {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .wf-file-chip {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 5px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    color: var(--exo-ink-secondary);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wf-def-steps {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    padding: 7px 9px;
    border-radius: 8px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
  }
  .wf-def-step-pill {
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.35;
  }
  .wf-def-step-pill.is-gate {
    color: var(--exo-amber);
    font-weight: 540;
  }
  .wf-def-step-arrow {
    font-size: 11px;
    color: var(--exo-ink-quaternary);
  }
  .wf-def-stop {
    display: flex;
    align-items: baseline;
    gap: 7px;
    font-size: 12px;
    color: var(--exo-ink-secondary);
    line-height: 1.45;
  }
  .wf-start-form {
    padding: 10px 11px;
    border-radius: 9px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wf-start-input {
    width: 100%;
    height: 31px;
    font-size: 12.5px;
    background: var(--exo-bg-surface);
  }
  .wf-start-form-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wf-launch-group {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .wf-host-select {
    height: 27px;
    padding: 0 22px 0 8px;
    font-size: 11.5px;
    border-radius: 7px;
    background: var(--exo-bg-surface);
  }
  .wf-start-form-hint {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
  }
  .wf-def-foot {
    margin-top: auto;
    padding-top: 8px;
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  /* Empty State & Collab Sub-Section */
  .wf-empty-card {
    background: var(--exo-bg-surface);
    border: 1px dashed var(--exo-border-subtle);
    border-radius: var(--exo-radius-md);
    padding: 18px 16px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
  }
  .wf-empty-title {
    font-size: 13.5px;
    font-weight: 580;
    color: var(--exo-ink-primary);
  }
  .wf-empty-desc {
    line-height: 1.6;
    color: var(--exo-ink-tertiary);
  }
  .wf-collab-sub {
    margin-top: 22px;
    padding-top: 18px;
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .wf-collab-sub-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  /* ==========================================================================
     API Observer & Open-API Settings Cards
     ========================================================================== */
  #settingsModal .modal-card {
    max-width: 640px;
  }
  .api-obs-card,
  .open-api-card {
    margin-top: 12px;
    padding: 13px 14px;
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .api-obs-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .api-obs-head-main {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .api-obs-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    letter-spacing: -0.01em;
  }
  .api-obs-desc {
    margin: 0;
    font-size: 12px;
    line-height: 1.55;
    color: var(--exo-ink-secondary);
  }
  .api-obs-empty {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    padding: 8px 10px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px dashed var(--exo-border-subtle);
  }
  .api-obs-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .api-obs-item,
  .api-obs-running-row {
    padding: 10px 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .api-obs-running-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }
  .api-obs-item-top,
  .api-obs-running-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1 1 200px;
  }
  .api-obs-item-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .api-obs-item-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .api-obs-item-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    min-width: 0;
  }
  .api-obs-item-sep { opacity: 0.5; }
  .api-obs-item-url {
    max-width: 280px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .api-obs-item-actions,
  .api-obs-form-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .api-obs-form {
    padding: 11px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .api-obs-form-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .api-obs-form-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 10px;
  }
  .api-obs-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
    color: var(--exo-ink-secondary);
    min-width: 0;
  }
  .api-obs-field-full {
    grid-column: 1 / -1;
  }
  .api-obs-field input,
  .api-obs-field select,
  .api-obs-field textarea {
    width: 100%;
    padding: 6px 9px;
    border-radius: 7px;
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-canvas);
    color: var(--exo-ink-primary);
    font-size: 12px;
    line-height: 1.45;
  }
  .api-obs-field input:focus,
  .api-obs-field select:focus,
  .api-obs-field textarea:focus {
    border-color: var(--exo-brand-accent);
    background: var(--exo-bg-surface);
  }
  .api-obs-field textarea {
    resize: vertical;
    min-height: 46px;
  }
  .api-obs-test-result {
    padding: 7px 10px;
    border-radius: 7px;
    font-size: 11.5px;
    line-height: 1.5;
  }
  .api-obs-test-result.is-ok {
    background: var(--exo-ok-soft);
    color: var(--exo-ok);
  }
  .api-obs-test-result.is-err {
    background: var(--exo-alert-soft);
    color: var(--exo-alert);
  }
  .api-obs-running-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  .api-obs-subhead {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--exo-ink-secondary);
  }
  .open-api-endpoints {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .open-api-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 7px;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    flex-wrap: wrap;
  }
  .open-api-label {
    font-size: 11.5px;
    font-weight: 560;
    color: var(--exo-ink-secondary);
    flex-shrink: 0;
  }
  .open-api-code {
    font-family: var(--exo-font-mono);
    font-size: 11.5px;
    color: var(--exo-ink-primary);
    word-break: break-all;
  }
  .open-api-link-btn {
    text-decoration: none;
  }

  /* 430px Ultra-Compact Single-Row Sidebar Overhaul (<= 520px, strictly <= 46px header) */
  @media (max-width: 520px) {
    .api-obs-form-grid {
      grid-template-columns: 1fr;
    }
    .wf-header {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .wf-toolbar-actions {
      justify-content: space-between;
    }
    .wf-run-card,
    .wf-def-card {
      padding: 12px;
    }
    .wf-run-head,
    .wf-def-head {
      flex-direction: column;
      align-items: stretch;
      gap: 7px;
    }
    .wf-run-head-left {
      flex: 0 0 auto;
      width: 100%;
    }
    .wf-step-connector {
      display: none;
    }
    .wf-step-node {
      width: 100%;
    }
    .wf-preview-sub {
      max-width: 130px;
    }
    .wf-gate-actions,
    .wf-start-form-actions {
      flex-direction: column;
      align-items: stretch;
    }
    .wf-gate-actions .btn-mini,
    .wf-start-form-actions .btn-mini {
      width: 100%;
    }
    .wf-launch-group {
      width: 100%;
    }
    .wf-launch-group .btn-mini {
      flex: 1 1 auto;
      width: auto;
    }
    .wf-def-grid {
      grid-template-columns: 1fr;
    }
    .topbar {
      height: 44px !important;
      min-height: 44px !important;
      max-height: 44px !important;
      padding: 0 6px !important;
      gap: 4px !important;
    }
    .sentinel-tabs {
      display: none !important;
    }
    .space-tabs-bar {
      display: none !important;
    }
    .brand-chip,
    .ws-switcher-wrap,
    .cmdk-trigger,
    .catalog-trigger-btn,
    #themeToggleBtn,
    .safety-stop-btn {
      display: none !important;
    }
    .narrow-nav-wrap {
      display: inline-flex !important;
    }
    .narrow-view-select {
      width: 100%;
      max-width: 190px;
    }
    .stage-split-shell.is-split {
      flex-direction: column;
    }
    .stage-split-shell.is-split .stage-primary-pane {
      flex: 1 1 50%;
      min-width: 0;
    }
    .split-divider {
      display: none !important;
    }
    .stage-split-pane {
      min-width: 0;
      border-top: 1px solid var(--exo-border-subtle);
    }
    .live-sess-head {
      height: 38px;
      min-height: 38px;
      padding: 0 10px;
    }
    .live-sess-proj-pill {
      display: none;
    }
    .live-sess-feed {
      padding: 12px 12px 16px;
    }
    .live-sess-composer-wrap {
      padding: 8px 10px 10px;
    }
    .preview-thin-bar {
      padding: 4px 8px;
      min-height: 34px;
    }
    .preview-bar-left {
      flex: 1 1 auto;
      width: auto;
    }
    .preview-bar-right {
      flex: 0 0 auto;
      width: auto;
    }
    .preview-bar-right #previewRevertBtn {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
`;
}
