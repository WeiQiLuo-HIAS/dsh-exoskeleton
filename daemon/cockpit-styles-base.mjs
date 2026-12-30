/**
 * Base & Shell Stylesheet for Exoskeleton Hub & Artifact Workbench (`daemon/cockpit-styles-base.mjs`).
 *
 * Covers reset, typography, button/badge primitives, adaptive topbar, 420px sentinel bar,
 * and three-pane workspace layout.
 */

export function renderCockpitBaseStyles() {
  return `  /* ==========================================================================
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
  a,
  [role="button"],
  [role="menuitem"],
  [role="treeitem"],
  [role="tab"] {
    transition-property: background-color, border-color, color, box-shadow, opacity, transform;
    transition-duration: var(--exo-dur-fast);
    transition-timing-function: var(--exo-ease-out);
  }
  input,
  textarea,
  select {
    transition-property: border-color, background-color, color, box-shadow, opacity;
    transition-duration: var(--exo-dur-fast);
    transition-timing-function: var(--exo-ease-out);
  }
  button {
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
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
  button:focus:not(:focus-visible),
  a:focus:not(:focus-visible),
  input:focus:not(:focus-visible),
  textarea:focus:not(:focus-visible),
  select:focus:not(:focus-visible),
  summary:focus:not(:focus-visible),
  [tabindex]:focus:not(:focus-visible),
  [role="button"]:focus:not(:focus-visible),
  [role="tab"]:focus:not(:focus-visible),
  [role="menuitem"]:focus:not(:focus-visible),
  [role="treeitem"]:focus:not(:focus-visible) {
    outline: none;
  }
  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible,
  summary:focus-visible,
  [tabindex]:focus-visible,
  [role="button"]:focus-visible,
  [role="tab"]:focus-visible,
  [role="menuitem"]:focus-visible,
  [role="treeitem"]:focus-visible {
    outline: 2px solid var(--exo-brand-accent);
    outline-offset: 1px;
  }
  button,
  a,
  input,
  select,
  textarea,
  summary,
  [tabindex],
  [role="button"],
  [role="tab"],
  [role="menuitem"],
  [role="treeitem"] {
    scroll-margin-top: 56px;
  }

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
    min-width: 24px;
    min-height: 26px;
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
    min-width: 24px;
    min-height: 24px;
    border-radius: var(--exo-radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--exo-ink-secondary);
    position: relative;
    flex-shrink: 0;
  }
  .icon-btn-compact {
    width: 26px;
    height: 26px;
    min-width: 26px;
    min-height: 26px;
    border-radius: 6px;
  }
  .icon-btn:hover:not(:disabled) { background: var(--exo-bg-subtle); color: var(--exo-ink-primary); }
  .icon-btn.active,
  .icon-btn.is-active { background: var(--exo-bg-surface-active); color: var(--exo-ink-primary); }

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
  button.pill-chip,
  .pill-chip[role="button"] {
    min-width: 24px;
    min-height: 24px;
    height: 24px;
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
    width: 100%;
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

  /* Visible Pseudo-Search Command Trigger (Zero Icon/KBD Overlap, Adaptive Width) */
  .cmdk-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 7px;
    width: 232px;
    min-width: 156px;
    max-width: 244px;
    height: 29px;
    min-height: 28px;
    padding: 0 6px 0 10px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    box-shadow: var(--exo-shadow-xs);
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    white-space: nowrap;
    flex: 0 1 232px;
    overflow: hidden;
  }
  .cmdk-trigger:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .cmdk-trigger-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
    overflow: hidden;
  }
  .cmdk-trigger .cmdk-label,
  .cmdk-trigger .cmdk-placeholder {
    flex: 1 1 auto;
    min-width: 0;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--exo-ink-tertiary);
    font-weight: 450;
  }
  .cmdk-trigger:hover .cmdk-label,
  .cmdk-trigger:hover .cmdk-placeholder {
    color: var(--exo-ink-secondary);
  }
  .kbd-cap {
    font-family: var(--exo-font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    font-weight: 550;
    line-height: 1.2;
    color: var(--exo-ink-tertiary);
    padding: 2px 5px;
    border-radius: 5px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: inset 0 -1px 0 var(--exo-border-hairline);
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
    min-height: 24px;
    height: 24px;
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
    text-wrap: balance;
  }
  .section-sub {
    font-size: 12.5px;
    color: var(--exo-ink-tertiary);
  }
`;
}
