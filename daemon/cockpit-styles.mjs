/**
 * Stylesheet for Exoskeleton Human Cockpit v1 (`daemon/cockpit-styles.mjs`).
 *
 * Zero external CDN, zero colored emoji, unified light/dark system tokens,
 * three-zone collapsible desktop layout, Status Monitor cards, and <640px mobile/side-pane degradation.
 */

export function renderCockpitStyles() {
  return `
  :root {
    --bg: #FFFFFF;
    --surface: #F7F7F8;
    --bg-soft: #F7F7F8;
    --input-bg: #F2F3F5;
    --hover-bg: #ECEEF1;
    --text: #111214;
    --text-sub: #666A73;
    --text-muted: #9398A2;
    --border: #E6E8EC;
    --border-strong: #D5D9E0;
    --btn-primary-bg: #111214;
    --btn-primary-text: #FFFFFF;
    --btn-primary-hover: #26282E;
    --user-bubble-bg: #F2F3F5;
    --green: #22A06B;
    --green-line: #178254;
    --green-text: #16794F;
    --green-soft: rgba(34, 160, 107, 0.10);
    --green-ring: rgba(34, 160, 107, 0.22);
    --blue-accent: #2563EB;
    --amber: #D97706;
    --amber-text: #B45309;
    --amber-soft: rgba(217, 119, 6, 0.11);
    --red: #DC2626;
    --red-text: #B91C1C;
    --red-soft: rgba(220, 38, 38, 0.09);
    --scrim: rgba(17, 18, 20, 0.32);
    --card-shadow: 0 1px 2px rgba(17, 18, 20, 0.03);
    --modal-shadow: 0 22px 64px rgba(17, 18, 20, 0.14), 0 2px 10px rgba(17, 18, 20, 0.06);
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --font-mono: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    /* Classic workbench theme tokens (used only if user opens classic view) */
    --dsw-alias-bg-layer-1: #f5f7fa;
    --dsw-alias-bg-layer-2: #ffffff;
    --dsw-alias-bg-layer-3: #f1f4f9;
    --dsw-alias-label-primary: #1f2329;
    --dsw-alias-label-secondary: #646a73;
    --dsw-alias-label-tertiary: #8f959e;
    --dsw-alias-label-link: #3370ff;
    --dsw-alias-border-l1: rgba(15, 23, 42, .09);
    --dsw-alias-border-l2: rgba(15, 23, 42, .13);
    --dsw-alias-state-success-primary: #16a34a;
    --dsw-alias-state-warn-primary: #d97706;
    --dsw-alias-state-idle-primary: #848587;
    --dsw-alias-state-done-primary: #7c3aed;
    --dsw-specific-menu: rgba(255, 255, 255, .96);
    --dsw-radius-md: 10px;
    --dsw-elevation-panel: 0 6px 20px rgba(15, 23, 42, .08);
  }

  html[data-theme="dark"] {
    --bg: #111215;
    --surface: #181A1F;
    --bg-soft: #181A1F;
    --input-bg: #1F2228;
    --hover-bg: #262A32;
    --text: #F2F3F5;
    --text-sub: #8D93A0;
    --text-muted: #646A76;
    --border: #272B33;
    --border-strong: #363C47;
    --btn-primary-bg: #F2F3F5;
    --btn-primary-text: #111215;
    --btn-primary-hover: #DDE1E8;
    --user-bubble-bg: #1F2228;
    --green: #22A06B;
    --green-line: #32C282;
    --green-text: #3DD696;
    --green-soft: rgba(34, 160, 107, 0.16);
    --green-ring: rgba(50, 194, 130, 0.24);
    --blue-accent: #60A5FA;
    --amber: #D97706;
    --amber-text: #F59E0B;
    --amber-soft: rgba(217, 119, 6, 0.16);
    --red: #DC2626;
    --red-text: #F87171;
    --red-soft: rgba(220, 38, 38, 0.16);
    --scrim: rgba(0, 0, 0, 0.56);
    --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    --modal-shadow: 0 26px 76px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.06);
    --dsw-alias-bg-layer-1: #111318;
    --dsw-alias-bg-layer-2: #161922;
    --dsw-alias-bg-layer-3: #1d2230;
    --dsw-alias-label-primary: #e8ecf4;
    --dsw-alias-label-secondary: #98a2b3;
    --dsw-alias-label-tertiary: #6b7280;
    --dsw-alias-label-link: #6b9bff;
    --dsw-alias-border-l1: rgba(255, 255, 255, .09);
    --dsw-alias-border-l2: rgba(255, 255, 255, .14);
    --dsw-alias-state-success-primary: #22c55e;
    --dsw-alias-state-warn-primary: #f59e0b;
    --dsw-alias-state-idle-primary: #94a3b8;
    --dsw-alias-state-done-primary: #a78bfa;
    --dsw-specific-menu: rgba(26, 30, 40, .96);
    --dsw-elevation-panel: 0 8px 24px rgba(0, 0, 0, .42);
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }

  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    font-family: var(--font-sans);
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
  }

  svg.ic {
    width: 17px;
    height: 17px;
    stroke: currentColor;
    stroke-width: 1.5;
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

  button {
    font-family: inherit;
    font-size: inherit;
    color: inherit;
    background: none;
    border: none;
    cursor: pointer;
    white-space: nowrap;
    outline: none;
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease, transform 0.12s ease;
  }
  button:active:not(:disabled) { transform: scale(0.985); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button:disabled:active { transform: none; }
  input, textarea {
    font-family: inherit;
    color: var(--text);
    background: none;
    border: none;
    outline: none;
  }

  .cockpit-shell {
    width: 100%;
    height: 100vh;
    background: var(--bg);
    display: flex;
    position: relative;
    overflow: hidden;
  }

  .drawer-scrim {
    display: none;
    position: absolute;
    inset: 0;
    background: var(--scrim);
    z-index: 35;
  }
  .drawer-scrim.open { display: block; }

  /* ===== Generic compact controls ===== */
  .icon-btn {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-sub);
    position: relative;
    flex-shrink: 0;
  }
  .icon-btn:hover { background: var(--input-bg); color: var(--text); }
  .icon-btn.active { background: var(--input-bg); color: var(--text); }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--green);
    flex-shrink: 0;
  }
  .status-dot.pulse { box-shadow: 0 0 0 3px var(--green-soft); }
  .status-dot.breathe {
    animation: exo-dot-breathe 2.6s ease-in-out infinite;
  }
  @keyframes exo-dot-breathe {
    0%, 100% { box-shadow: 0 0 0 0 var(--green-ring); opacity: 0.92; }
    50% { box-shadow: 0 0 0 6px rgba(34, 160, 107, 0); opacity: 1; }
  }
  .status-dot.amber { background: var(--amber); }
  .status-dot.amber.breathe-amber {
    animation: exo-dot-breathe-amber 2.2s ease-in-out infinite;
  }
  @keyframes exo-dot-breathe-amber {
    0%, 100% { box-shadow: 0 0 0 0 rgba(217, 119, 6, 0.34); opacity: 0.92; }
    50% { box-shadow: 0 0 0 6px rgba(217, 119, 6, 0); opacity: 1; }
  }
  .status-dot.red { background: var(--red); }
  .status-dot.muted { background: var(--text-muted); }

  .btn-primary {
    height: 32px;
    padding: 0 13px;
    border-radius: 9px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    font-size: 12.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .btn-primary:hover:not(:disabled) { background: var(--btn-primary-hover); }

  .btn-secondary {
    height: 32px;
    padding: 0 12px;
    border-radius: 9px;
    background: var(--bg);
    color: var(--text);
    border: 0.5px solid var(--border-strong);
    font-size: 12.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .btn-secondary:hover:not(:disabled) { background: var(--hover-bg); }

  .btn-ghost-danger {
    height: 32px;
    padding: 0 10px;
    border-radius: 9px;
    background: transparent;
    color: var(--text-sub);
    font-size: 12.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .btn-ghost-danger:hover:not(:disabled) { background: var(--red-soft); color: var(--red-text); }

  .btn-mini {
    height: 26px;
    padding: 0 9px;
    border-radius: 7px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text-sub);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .btn-mini:hover:not(:disabled) { background: var(--hover-bg); color: var(--text); }
  .btn-mini.primary {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-bg);
    color: var(--btn-primary-text);
  }
  .btn-mini.primary:hover:not(:disabled) { background: var(--btn-primary-hover); color: var(--btn-primary-text); }

  /* ===== 1. Left narrow sidebar (240px, collapsible) ===== */
  .sidebar {
    width: 240px;
    flex-shrink: 0;
    background: var(--surface);
    border-right: 0.5px solid var(--border);
    display: flex;
    flex-direction: column;
    transition: width 0.22s ease, opacity 0.18s ease, transform 0.22s ease;
    overflow: hidden;
    z-index: 40;
  }
  .sidebar.collapsed {
    width: 0;
    border-right: none;
    opacity: 0;
    pointer-events: none;
  }

  .sidebar-top {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    flex-shrink: 0;
  }
  .sidebar-brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .btn-new-topic {
    flex: 1;
    height: 34px;
    padding: 0 11px;
    border-radius: 9px;
    background: var(--bg);
    border: 0.5px solid var(--border-strong);
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    box-shadow: var(--card-shadow);
  }
  .btn-new-topic:hover { background: var(--hover-bg); }

  .search-box {
    height: 34px;
    background: var(--input-bg);
    border-radius: 9px;
    padding: 0 10px;
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--text-sub);
    border: 0.5px solid transparent;
  }
  .search-box:focus-within {
    background: var(--bg);
    border-color: var(--border-strong);
  }
  .search-box input {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
  }
  .search-box input::placeholder { color: var(--text-muted); }

  .sidebar-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 4px 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .sidebar-scroll::-webkit-scrollbar,
  .stage-scroll::-webkit-scrollbar,
  .right-scroll::-webkit-scrollbar { width: 4px; }
  .sidebar-scroll::-webkit-scrollbar-thumb,
  .stage-scroll::-webkit-scrollbar-thumb,
  .right-scroll::-webkit-scrollbar-thumb {
    background: var(--border-strong);
    border-radius: 4px;
  }

  .nav-group { display: flex; flex-direction: column; gap: 3px; }
  .nav-group.hidden { display: none; }
  .nav-head {
    padding: 0 6px 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-sub);
  }
  .nav-count-sub {
    font-weight: 400;
    color: var(--text-muted);
  }
  .nav-badge {
    min-width: 18px;
    height: 17px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--amber-soft);
    color: var(--amber-text);
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .nav-empty-hint {
    padding: 8px 9px;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .pending-card {
    padding: 8px 9px;
    border-radius: 10px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: flex-start;
    gap: 8px;
    cursor: pointer;
    text-align: left;
  }
  .pending-card:hover { border-color: var(--border-strong); }
  .pending-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--amber);
    margin-top: 5px;
    flex-shrink: 0;
  }
  .pending-body { flex: 1; min-width: 0; }
  .pending-title {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pending-sub {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 1px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nav-item {
    padding: 7px 9px;
    border-radius: 9px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-sub);
    text-align: left;
    width: 100%;
  }
  .nav-item:hover { background: var(--hover-bg); color: var(--text); }
  .nav-item.active {
    background: var(--bg);
    color: var(--text);
    font-weight: 500;
    border: 0.5px solid var(--border);
    box-shadow: var(--card-shadow);
  }
  .nav-item-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .nav-item-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-item-meta {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .nav-date-sep {
    font-size: 11px;
    color: var(--text-muted);
    padding: 5px 8px 1px;
  }
  .search-hit-card {
    padding: 8px 9px;
    border-radius: 9px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    width: 100%;
    white-space: normal;
  }
  .search-hit-card:hover { border-color: var(--border-strong); }
  .search-hit-title { font-size: 12px; font-weight: 600; color: var(--text); }
  .search-hit-snippet { font-size: 11.5px; color: var(--text-sub); line-height: 1.4; }

  .sidebar-footer {
    padding: 8px 8px;
    border-top: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    flex-shrink: 0;
  }
  .sidebar-footer .icon-btn {
    width: 28px;
    height: 28px;
  }
  .members-btn {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 5px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-sub);
  }
  .members-btn:hover { background: var(--hover-bg); color: var(--text); }
  .members-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ===== 2. Center main stage ===== */
  .center-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    position: relative;
  }
  .center-pane.drag-over::after {
    content: "";
    position: absolute;
    inset: 10px;
    border-radius: 16px;
    border: 1.5px dashed var(--text-muted);
    background: var(--green-soft);
    pointer-events: none;
    z-index: 30;
  }

  /* 44px thin single-row topbar */
  .center-topbar {
    height: 44px;
    padding: 0 16px;
    border-bottom: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .topic-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .btn-stop-top {
    height: 28px;
    padding: 0 10px;
    border-radius: 8px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    display: none;
    align-items: center;
    gap: 5px;
  }
  .btn-stop-top.visible { display: inline-flex; }
  .btn-stop-top:hover { background: var(--red-soft); border-color: var(--red); color: var(--red-text); }

  .icon-btn .mini-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--green);
    border: 1.5px solid var(--bg);
  }
  .icon-btn .mini-dot.degraded { background: var(--red); }
  .icon-btn .mini-count {
    position: absolute;
    top: 3px;
    right: 3px;
    min-width: 14px;
    height: 14px;
    padding: 0 3px;
    border-radius: 999px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    font-size: 9.5px;
    font-weight: 600;
    display: none;
    align-items: center;
    justify-content: center;
  }
  .icon-btn .mini-count.visible { display: inline-flex; }

  .stage-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 22px 28px 24px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  /* === State A: Daily cockpit stream === */
  .cockpit-stream {
    width: 100%;
    max-width: 680px;
    display: none;
    flex-direction: column;
    gap: 16px;
  }
  .cockpit-stream.active { display: flex; }
  .cockpit-stream.is-empty {
    flex: 1 0 auto;
    justify-content: center;
    gap: 0;
  }
  .cockpit-stream.is-empty #streamMessages {
    flex: 1;
    justify-content: center;
    align-items: center;
    width: 100%;
  }

  /* ===== Zelda Great Plateau First-Run & Veteran Silent Companion Empty States ===== */
  .plateau-card {
    width: 100%;
    max-width: 424px;
    margin: 0 auto;
    padding: 28px 16px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 14px;
  }
  .plateau-head {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .plateau-head .status-dot {
    width: 8px;
    height: 8px;
  }
  .plateau-title {
    font-size: 21px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--text);
    line-height: 1.3;
  }
  .plateau-desc {
    font-size: 13.5px;
    color: var(--text-sub);
    line-height: 1.68;
    max-width: 382px;
    text-wrap: balance;
  }
  .plateau-cta {
    margin-top: 6px;
    height: 44px;
    min-height: 44px;
    padding: 0 24px;
    border-radius: 999px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    font-size: 14px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    box-shadow: 0 6px 20px rgba(17, 18, 20, 0.12);
    max-width: 100%;
    white-space: normal;
    text-align: center;
  }
  .plateau-cta:hover:not(:disabled) {
    background: var(--btn-primary-hover);
    transform: translateY(-1px);
  }
  html[data-theme="dark"] .plateau-cta {
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.36);
  }
  .plateau-hint-btn {
    margin-top: 4px;
    min-height: 28px;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 12px;
    color: var(--text-muted);
    white-space: normal;
    line-height: 1.45;
    max-width: 100%;
  }
  .plateau-hint-btn:hover {
    color: var(--text-sub);
    background: var(--surface);
  }

  .veteran-idle-card {
    width: 100%;
    max-width: 420px;
    margin: 0 auto;
    padding: 24px 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 16px;
  }
  .veteran-idle-status {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-sub);
    line-height: 1.55;
    flex-wrap: wrap;
  }
  .veteran-pills {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
    max-width: 100%;
  }
  .veteran-pill {
    height: 32px;
    min-height: 32px;
    padding: 0 14px;
    border-radius: 999px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 12.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    max-width: 100%;
  }
  .veteran-pill:hover {
    background: var(--surface);
    color: var(--text);
    border-color: var(--text-muted);
  }

  /* Live assembled memory card highlight & mobile pair snippet */
  .mag-mem-highlight {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .mag-mem-kicker {
    font-size: 11px;
    font-weight: 600;
    color: var(--green-text);
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .mag-mem-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
    line-height: 1.4;
    word-break: break-word;
  }
  .mag-mem-summary {
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.55;
    word-break: break-word;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .mag-mobile-pair {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 9px 12px;
    border-radius: 10px;
    background: var(--bg);
    border: 0.5px solid var(--border);
  }
  .mag-mobile-pair-code {
    font-family: var(--font-mono);
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 0.16em;
    color: var(--text);
    user-select: all;
  }

  /* Standalone always-on pending decisions card */
  .pending-decisions-card {
    background: var(--surface);
    border: 1px solid var(--amber);
    border-radius: 14px;
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    box-shadow: var(--card-shadow);
  }
  .pending-decisions-card.hidden,
  .remote-host-card.hidden,
  .composer-outer.hidden,
  .shellmind-launch-row.hidden {
    display: none !important;
  }
  html[data-embedded-host] #composerDock {
    display: none !important;
  }

  .msg-user-wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
  }
  .msg-user-bubble {
    max-width: 82%;
    background: var(--user-bubble-bg);
    color: var(--text);
    padding: 11px 15px;
    border-radius: 16px 16px 4px 16px;
    font-size: 14px;
    line-height: 1.55;
    word-break: break-word;
  }
  .file-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: 8px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    font-size: 11.5px;
    color: var(--text-sub);
    margin: 0 6px 6px 0;
  }

  /* Live task bar */
  .live-bar {
    padding: 9px 14px;
    border-radius: 12px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 12.5px;
  }
  .live-bar.visible { display: flex; }
  .live-bar-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .live-bar-title {
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .live-bar-sub { color: var(--text-sub); font-weight: 400; }
  .live-bar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .inline-action {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-sub);
    padding: 3px 7px;
    border-radius: 7px;
  }
  .inline-action:hover { background: var(--input-bg); color: var(--text); }
  .inline-action.danger:hover { background: var(--red-soft); color: var(--red-text); }

  .nudge-box {
    display: none;
    margin-top: -10px;
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--surface);
    border: 0.5px solid var(--border-strong);
    align-items: center;
    gap: 8px;
  }
  .nudge-box.open { display: flex; }
  .nudge-box input { flex: 1; font-size: 13px; padding: 2px 4px; }

  /* Deliverable & Undo card */
  .deliverable-card {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 16px;
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .deliverable-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .deliverable-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
    min-width: 0;
  }
  .deliverable-title span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .deliverable-meta {
    font-size: 12px;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .deliverable-desc {
    font-size: 13px;
    color: var(--text-sub);
    line-height: 1.55;
  }
  .deliverable-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 2px;
  }
  .deliverable-card.undo-idle {
    background: var(--surface);
    border-style: solid;
  }
  .deliverable-status-pill {
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    background: var(--input-bg);
    color: var(--text-sub);
    font-size: 11.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .deliverable-status-pill.ok {
    background: var(--green-soft);
    color: var(--green-text);
  }
  .deliverable-status-pill.warn {
    background: var(--amber-soft);
    color: var(--amber-text);
  }
  .mobile-deck-card {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 16px;
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .mobile-deck-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .mobile-deck-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }
  .mobile-deck-sub {
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.5;
  }
  .mobile-deck-pair {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 9px 12px;
    border-radius: 11px;
    background: var(--bg);
    border: 0.5px solid var(--border);
  }
  .mobile-deck-pair-label {
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .mobile-deck-pair-code {
    font-family: var(--font-mono);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: 0.2em;
    color: var(--text);
    user-select: all;
    margin-top: 2px;
  }
  .mobile-deck-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .proposal-card {
    background: var(--bg);
    border: 0.5px solid var(--amber);
    border-radius: 13px;
    padding: 11px 13px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    box-shadow: var(--card-shadow);
  }
  .proposal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--amber-text);
    font-weight: 600;
  }
  .proposal-body {
    font-size: 12.5px;
    color: var(--text);
    line-height: 1.5;
    word-break: break-word;
  }
  .proposal-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    justify-content: flex-end;
    padding-top: 4px;
    border-top: 0.5px solid var(--border);
  }
  .badge-ok {
    height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    background: var(--green-soft);
    color: var(--green-text);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .badge-reverted {
    height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    background: var(--amber-soft);
    color: var(--amber-text);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  /* Assistant prose + memory footprint */
  .ai-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ai-prose {
    font-size: 14px;
    line-height: 1.65;
    color: var(--text);
    padding: 0 2px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .ai-foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .mem-footprint {
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    color: var(--text-sub);
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .mem-footprint:hover { background: var(--input-bg); color: var(--text); }

  .mem-inline-box {
    display: none;
    flex-direction: column;
    gap: 8px;
    padding: 11px 13px;
    border-radius: 13px;
    background: var(--surface);
    border: 0.5px solid var(--border);
  }
  .mem-inline-box.open { display: flex; }
  .mem-inline-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .mem-inline-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
    font-size: 12.5px;
  }
  .mem-inline-item.obsolete .mem-inline-text {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .mem-inline-text { flex: 1; min-width: 0; }
  .mem-tag-pill {
    font-size: 11px;
    color: var(--text-muted);
    margin-left: 6px;
  }
  .mem-sync-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .mem-sync-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    list-style: none;
  }
  .mem-sync-head::-webkit-details-marker { display: none; }
  .mem-sync-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
  }
  .mem-sync-meta {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.5;
    word-break: break-word;
  }
  .mem-sync-form {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .mem-sync-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .stream-empty {
    padding: 36px 20px 18px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--text-sub);
  }
  .stream-empty-title {
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }
  .stream-empty-sub {
    font-size: 13px;
    color: var(--text-sub);
    max-width: 440px;
    line-height: 1.6;
  }

  /* === State B: First-run 3-minute auto-discovery onboarding === */
  .onboarding-view {
    width: 100%;
    max-width: 680px;
    display: none;
    flex-direction: column;
    gap: 14px;
    padding: 4px 0 8px;
  }
  .onboarding-view.active { display: flex; }

  .onb-hero {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .onb-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 2px;
  }
  .onb-title {
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--text);
  }
  .onb-sub {
    font-size: 13px;
    color: var(--text-sub);
    line-height: 1.55;
  }

  .discovery-card {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 16px;
    padding: 13px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .discovery-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .discovery-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }
  .pill-green {
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    background: var(--green-soft);
    color: var(--green-text);
    font-size: 11.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .pill-neutral {
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    background: var(--input-bg);
    color: var(--text-sub);
    font-size: 11.5px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .discovery-list {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .discovery-row {
    padding: 9px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    cursor: pointer;
  }
  .discovery-row + .discovery-row { border-top: 0.5px solid var(--border); }
  .discovery-row:hover { background: var(--surface); }
  .discovery-row-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .tool-badge {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text);
    flex-shrink: 0;
  }
  .discovery-name-row {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .discovery-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }
  .discovery-tier {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--text-sub);
    background: var(--input-bg);
    padding: 1px 6px;
    border-radius: 5px;
  }
  .discovery-status {
    font-size: 11px;
    color: var(--green-text);
    font-weight: 500;
  }
  .discovery-status.muted { color: var(--text-muted); }
  .discovery-desc {
    font-size: 12px;
    color: var(--text-sub);
    margin-top: 2px;
  }
  .check-box {
    width: 19px;
    height: 19px;
    border-radius: 6px;
    border: 1.5px solid var(--border-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: transparent;
    flex-shrink: 0;
  }
  .discovery-row.checked .check-box {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-bg);
    color: var(--btn-primary-text);
  }

  .starter-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
  }
  .starter-card {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 14px;
    padding: 14px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 6px;
    white-space: normal;
  }
  .starter-card:hover:not(:disabled) {
    background: var(--input-bg);
    border-color: var(--border-strong);
  }
  .starter-card:disabled {
    opacity: 0.62;
    cursor: not-allowed;
  }
  .starter-card-status {
    margin-top: auto;
    padding-top: 4px;
    font-size: 11px;
    color: var(--text-muted);
  }
  .starter-card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    margin-top: 4px;
  }
  .starter-card-desc {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.48;
  }

  /* ===== Bottom one-second drop/paste composer ===== */
  .composer-outer {
    padding: 10px 28px 18px;
    display: flex;
    justify-content: center;
    flex-shrink: 0;
  }
  .composer-box {
    width: 100%;
    max-width: 680px;
    background: var(--surface);
    border: 0.5px solid var(--border-strong);
    border-radius: 16px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .composer-box:focus-within {
    background: var(--bg);
    border-color: var(--text-muted);
  }
  .composer-attachments {
    display: none;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 2px;
  }
  .composer-attachments.has-items { display: flex; }
  .att-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 8px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    font-size: 11.5px;
    color: var(--text-sub);
    max-width: 240px;
  }
  .att-chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .att-chip-rm {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
  }
  .att-chip-rm:hover { background: var(--input-bg); color: var(--text); }
  .composer-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .composer-input {
    flex: 1;
    min-width: 0;
    font-size: 13.5px;
    line-height: 1.45;
  }
  .composer-input::placeholder { color: var(--text-muted); }
  .btn-send {
    width: 32px;
    height: 32px;
    border-radius: 10px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .btn-send:hover { background: var(--btn-primary-hover); }
  .composer-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
    padding: 0 2px;
  }
  .swarm-pill {
    display: none;
    align-items: center;
    gap: 2px;
    background: var(--input-bg);
    padding: 2px;
    border-radius: 7px;
  }
  .swarm-pill.visible { display: inline-flex; }
  .swarm-opt {
    height: 20px;
    padding: 0 7px;
    border-radius: 5px;
    font-size: 11px;
    color: var(--text-sub);
  }
  .swarm-opt.active {
    background: var(--bg);
    color: var(--text);
    font-weight: 500;
  }

  /* ===== 3. Right on-demand canvas (0px hidden <-> 400px expanded) ===== */
  .right-panel {
    width: 400px;
    flex-shrink: 0;
    background: var(--surface);
    border-left: 0.5px solid var(--border);
    display: flex;
    flex-direction: column;
    transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
    overflow: hidden;
    z-index: 40;
  }
  .right-panel.closed {
    width: 0;
    border-left: none;
    opacity: 0;
    pointer-events: none;
  }

  .right-header {
    height: 44px;
    padding: 0 10px 0 12px;
    border-bottom: 0.5px solid var(--border);
    background: var(--bg);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }
  .right-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    background: var(--surface);
    padding: 3px;
    border-radius: 9px;
    border: 0.5px solid var(--border);
  }
  .right-tab {
    height: 26px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-sub);
  }
  .right-tab:hover { color: var(--text); }
  .right-tab.active {
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 1px 2px rgba(17, 18, 20, 0.08);
  }

  .right-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 8px 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .right-view { display: none; flex-direction: column; gap: 7px; }
  .right-view.active { display: flex; }

  /* ===== Right View 1: Status Monitor ===== */
  .sm-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px;
  }
  .sm-toolbar-title {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .sm-card {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 13px;
    padding: 9px 12px;
    box-shadow: var(--card-shadow);
  }

  .sm-hero {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .sm-check-ring {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 1.5px solid var(--green-ring);
    background: var(--green-soft);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .sm-check-ring.degraded {
    border-color: rgba(220, 38, 38, 0.28);
    background: var(--red-soft);
  }
  .sm-check-core {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--green);
    color: #FFFFFF;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .sm-check-ring.degraded .sm-check-core { background: var(--red); }
  .sm-hero-body { flex: 1; min-width: 0; }
  .sm-hero-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 2px;
  }
  .sm-state-tag {
    display: inline-flex;
    align-items: center;
    height: 19px;
    padding: 0 7px;
    border-radius: 6px;
    background: var(--green-soft);
    color: var(--green-text);
    font-size: 11px;
    font-weight: 600;
  }
  .sm-state-tag.degraded { background: var(--red-soft); color: var(--red-text); }
  .sm-hero-right {
    font-size: 12px;
    font-weight: 600;
    color: var(--green-text);
  }
  .sm-hero-right.degraded { color: var(--red-text); }
  .sm-hero-title {
    font-size: 14.5px;
    font-weight: 700;
    color: var(--text);
    letter-spacing: -0.01em;
  }
  .sm-hero-sub {
    font-size: 11.5px;
    color: var(--text-sub);
    margin-top: 2px;
  }

  /* Latency sparkline card */
  .sm-chart-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 6px;
  }
  .sm-card-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-sub);
  }
  .sm-chart-metrics {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: var(--text-sub);
  }
  .sm-chart-metrics b { color: var(--text); font-weight: 600; }
  .sm-spark-wrap {
    width: 100%;
    height: 40px;
    margin: 2px 0 5px;
  }
  .sm-spark-wrap svg { width: 100%; height: 100%; display: block; overflow: visible; }
  .sm-chart-foot {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Heartbeat & local daemon health stack */
  .sm-stack { padding: 0; overflow: hidden; }
  .sm-stack-row {
    padding: 7px 12px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .sm-stack-row + .sm-stack-row { border-top: 0.5px solid var(--border); }
  .sm-stack-row.adv-only { display: none; }
  .sm-stack-row.adv-only.visible { display: flex; }
  .sm-row-kicker {
    font-size: 11.5px;
    color: var(--text-sub);
    margin-bottom: 2px;
  }
  .sm-row-val {
    font-size: 14px;
    font-weight: 700;
    color: var(--text);
    line-height: 1.3;
  }
  .sm-row-sub {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 2px;
    word-break: break-all;
  }
  .sm-row-right {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-sub);
    flex-shrink: 0;
  }
  .sm-row-right.ok { color: var(--green-text); }
  .sm-row-right.warn { color: var(--amber-text); }

  /* Token & Cache card */
  .sm-token-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    gap: 8px;
  }
  .sm-cache-pill {
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    background: var(--green-soft);
    color: var(--green-text);
    font-size: 11.5px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
  }
  .sm-cache-pill.muted {
    background: var(--input-bg);
    color: var(--text-sub);
    font-weight: 500;
  }
  .sm-token-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    margin-bottom: 10px;
  }
  .sm-token-col { padding-right: 8px; }
  .sm-token-col + .sm-token-col {
    padding-left: 10px;
    border-left: 0.5px solid var(--border);
  }
  .sm-token-k { font-size: 11px; color: var(--text-sub); margin-bottom: 2px; }
  .sm-token-v { font-size: 14px; font-weight: 700; color: var(--text); }
  .sm-token-empty {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.55;
    padding: 4px 0 2px;
  }
  .sm-cache-bar {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: var(--input-bg);
    overflow: hidden;
    display: flex;
    margin-bottom: 8px;
  }
  .sm-cache-seg-new { width: 0%; background: var(--blue-accent); transition: width 0.25s ease; }
  .sm-cache-seg-hit { width: 0%; background: var(--green); transition: width 0.25s ease; }
  .sm-token-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-sub);
  }
  .sm-token-detail {
    display: none;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
    font-size: 11.5px;
    color: var(--text-sub);
    flex-direction: column;
    gap: 4px;
  }
  .sm-token-detail.open { display: flex; }
  .sm-detail-line { display: flex; justify-content: space-between; }

  /* Timestamped Event stream */
  .sm-ev-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  .sm-ev-list { display: flex; flex-direction: column; }
  .sm-ev-row {
    padding: 5px 0;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .sm-ev-row + .sm-ev-row { border-top: 0.5px solid var(--border); }
  .sm-ev-left {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }
  .ev-dot-solid {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--green);
    margin-top: 5px;
    flex-shrink: 0;
  }
  .ev-dot-solid.error { background: var(--red); }
  .ev-dot-ring {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.5px solid var(--blue-accent);
    margin-top: 5px;
    flex-shrink: 0;
  }
  .sm-ev-title { font-size: 12px; font-weight: 600; color: var(--text); }
  .sm-ev-sub { font-size: 11px; color: var(--text-muted); margin-top: 1px; word-break: break-word; }
  .sm-ev-time {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .right-footer {
    height: 32px;
    padding: 0 14px;
    border-top: 0.5px solid var(--border);
    background: var(--bg);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  /* ===== Right View 2: Deliverable Preview & Annotation ===== */
  .preview-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .preview-action-btns {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: nowrap;
  }
  .feedback-box {
    display: none;
    background: var(--bg);
    border: 0.5px solid var(--border-strong);
    border-radius: 12px;
    padding: 10px;
    flex-direction: column;
    gap: 8px;
  }
  .feedback-box.open { display: flex; }
  .feedback-box textarea {
    width: 100%;
    min-height: 56px;
    resize: none;
    font-size: 12.5px;
    line-height: 1.5;
  }
  .preview-frame-card {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--card-shadow);
    min-height: 360px;
  }
  .preview-frame-head {
    padding: 10px 13px;
    border-bottom: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .preview-frame-title { font-size: 13px; font-weight: 600; color: var(--text); }
  .preview-frame-sub { font-size: 11px; color: var(--text-muted); }
  .preview-iframe {
    width: 100%;
    height: 360px;
    border: none;
    background: var(--bg);
  }
  .preview-fallback {
    padding: 28px 16px;
    text-align: center;
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.6;
  }
  .preview-note {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 13px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .preview-note-title { font-size: 12.5px; font-weight: 600; color: var(--text); }
  .preview-note-text { font-size: 12px; color: var(--text-sub); line-height: 1.55; }
  .undo-mini-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .undo-row {
    padding: 8px 10px;
    border-radius: 9px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .undo-row-info { min-width: 0; flex: 1; }
  .undo-row-title {
    font-size: 12px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .undo-row-meta { font-size: 11px; color: var(--text-muted); margin-top: 1px; }

  /* ===== Right View 3: Transparent Memory Glass Cabinet ===== */
  .mem-filter-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .filter-chip {
    height: 26px;
    padding: 0 10px;
    border-radius: 999px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    font-size: 11.5px;
    color: var(--text-sub);
  }
  .filter-chip.active {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-bg);
    color: var(--btn-primary-text);
  }
  .cabinet-card {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 13px;
    padding: 12px 13px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: var(--card-shadow);
  }
  .cabinet-card.obsolete { opacity: 0.55; }
  .cabinet-card.obsolete .cabinet-text { text-decoration: line-through; }
  .cabinet-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-muted);
  }
  .cabinet-text {
    font-size: 13px;
    color: var(--text);
    line-height: 1.5;
    word-break: break-word;
  }
  .cabinet-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 6px;
    border-top: 0.5px solid var(--border);
  }
  .cabinet-source {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ===== Lightweight Modals ===== */
  .modal-backdrop {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 60;
  }
  .modal-backdrop.open { display: flex; }
  .modal-card {
    width: 440px;
    max-width: calc(100% - 28px);
    max-height: calc(100vh - 48px);
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--modal-shadow);
  }
  .modal-head {
    height: 46px;
    padding: 0 12px 0 16px;
    border-bottom: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 14px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .modal-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
  }
  .pair-grid {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px;
    border-radius: 13px;
    background: var(--surface);
    border: 0.5px solid var(--border);
  }
  .pair-pass-card,
  .pair-url-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border-radius: 13px;
    background: var(--surface);
    border: 0.5px solid var(--border);
  }
  .pair-card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }
  .pair-card-desc {
    font-size: 12px;
    color: var(--text-sub);
    margin-top: 3px;
    line-height: 1.5;
  }
  .pair-code-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 10px;
    background: var(--bg);
    border: 0.5px solid var(--border);
  }
  .pair-code-digits {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 24px;
    font-weight: 600;
    letter-spacing: 0.22em;
    color: var(--text);
    user-select: all;
  }
  .pair-code-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .pair-pass-meta,
  .pair-url-hint {
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.45;
  }
  .pair-url-hint.error { color: var(--red-text, #dc2626); }
  .pair-url-hint.ok { color: var(--green-text); }
  .pair-url-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pair-url-input {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 0.5px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    outline: none;
  }
  .pair-url-input:focus {
    border-color: var(--border-strong);
  }
  .pair-url-input.invalid {
    border-color: var(--red);
  }
  .pair-mobile-controls {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
  }
  .pair-mobile-sub {
    font-size: 11.5px;
    color: var(--text-sub);
  }
  .pair-mobile-btns {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .qr-mock {
    width: 78px;
    height: 78px;
    border-radius: 10px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .setting-list {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .setting-item {
    padding: 11px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
  }
  .setting-item + .setting-item { border-top: 0.5px solid var(--border); }
  .toggle-pill {
    width: 36px;
    height: 20px;
    border-radius: 999px;
    background: var(--border-strong);
    position: relative;
    transition: background-color 0.16s ease;
    cursor: pointer;
    flex-shrink: 0;
  }
  .toggle-pill::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #FFFFFF;
    transition: transform 0.16s ease;
  }
  .toggle-pill.on { background: var(--green); }
  .toggle-pill.on::after { transform: translateX(16px); }
  .adv-btn {
    width: 100%;
    padding: 10px 13px;
    border-radius: 11px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12.5px;
    color: var(--text-sub);
    white-space: normal;
    text-align: left;
  }
  .adv-panel { display: none; }
  .adv-panel.open { display: block; }

  /* Classic Workbench Overlay (on-demand only) */
  .classic-shell {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: none;
    flex-direction: column;
    background: var(--dsw-alias-bg-layer-2);
    color: var(--dsw-alias-label-primary);
  }
  .classic-shell.open { display: flex; }
  .classic-bar {
    height: 40px;
    padding: 0 12px;
    border-bottom: 0.5px solid var(--border);
    background: var(--surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
  }
  .classic-main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  #exo-input-dock-mount { flex-shrink: 0; width: 100%; }
  #exo-sidebar-mount {
    flex: 1;
    min-height: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .exo-boot-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    color: var(--text-sub);
    font-size: 13px;
    text-align: center;
  }

  /* ===== Magnetic Snap-In Deck & 4-Element Task Glass ===== */
  .deck-anchor { position: relative; display: inline-flex; align-items: center; }
  .safety-stop-btn {
    height: 30px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .safety-stop-btn:hover {
    background: var(--bg-soft);
    color: var(--text);
  }
  .safety-stop-btn.halted {
    border-color: var(--danger, #c9372c);
    color: var(--danger, #c9372c);
    background: rgba(201, 55, 44, 0.08);
    font-weight: 600;
  }
  .mem-assist-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .mem-assist-row .btn-mini.active {
    border-color: var(--text);
    color: var(--text);
    font-weight: 600;
  }
  .mem-assist-status {
    font-size: 11.5px;
    color: var(--text-sub);
    background: var(--bg-soft);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 7px 9px;
    line-height: 1.45;
  }

  .deck-trigger-btn {
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .deck-trigger-btn:hover,
  .deck-trigger-btn.active {
    background: var(--surface);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .open-standalone-btn {
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .open-standalone-btn:hover {
    background: var(--surface);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .exo-bridge-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border-strong);
    color: var(--text);
    font-size: 12.5px;
    line-height: 1.45;
    flex-shrink: 0;
    z-index: 50;
  }
  .exo-bridge-banner-text {
    flex: 1;
    min-width: 0;
    white-space: normal;
  }
  .exo-bridge-banner-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .deck-count {
    min-width: 17px;
    height: 17px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--input-bg);
    color: var(--text);
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .deck-popover {
    display: none;
    position: absolute;
    top: calc(100% + 8px);
    right: -72px;
    width: 316px;
    max-width: calc(100vw - 24px);
    max-height: min(520px, calc(100vh - 88px));
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--modal-shadow);
    padding: 12px;
    z-index: 60;
    flex-direction: column;
    gap: 10px;
  }
  .deck-popover.open { display: flex; }
  .deck-pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .deck-pop-title { font-size: 12.5px; font-weight: 600; color: var(--text); }
  .deck-pop-sub { font-size: 11px; color: var(--text-muted); }
  .deck-sec-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    letter-spacing: 0.01em;
    margin-bottom: 6px;
  }
  .deck-list { display: flex; flex-direction: column; gap: 6px; }
  .deck-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 9px;
    background: var(--surface);
    border: 1px solid var(--border);
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .deck-row.available {
    background: var(--bg);
    border: 1px dashed var(--border-strong);
  }
  .deck-row.available:hover { background: var(--surface); border-color: var(--text-sub); }
  .deck-row.locked {
    background: var(--bg);
    border: 1px dashed var(--border);
    opacity: 0.62;
  }
  .deck-row-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .deck-row-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    display: flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .deck-row-desc {
    font-size: 11px;
    color: var(--text-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .deck-row-btns { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .deck-chip-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 11px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .deck-chip-btn:hover:not(:disabled) {
    background: var(--hover-bg);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .deck-chip-btn.active {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-bg);
    color: var(--btn-primary-text);
  }

  /* Precision Magnetic Snap-In motion (0.30s snap + 0.22s monochrome sheen) */
  @keyframes exo-mag-snap {
    0% { opacity: 0; transform: translateY(-6px) scale(0.975); border-style: dashed; }
    65% { opacity: 1; transform: translateY(0) scale(1); border-style: dashed; }
    100% { opacity: 1; transform: translateY(0) scale(1); border-style: solid; }
  }
  @keyframes exo-mag-sheen {
    0% { transform: translateX(-120%); opacity: 0; }
    35% { opacity: 1; }
    100% { transform: translateX(120%); opacity: 0; }
  }
  .magnetic-deck {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-bottom: 14px;
  }
  .magnetic-deck:empty { display: none; margin-bottom: 0; }
  .mag-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 10px;
  }
  .mag-card {
    position: relative;
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: var(--card-shadow);
  }
  .mag-card.snap-in {
    animation: exo-mag-snap 0.3s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .mag-card.snap-in::after {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(90deg, transparent 0%, rgba(17, 18, 20, 0.055) 50%, transparent 100%);
    animation: exo-mag-sheen 0.22s ease-out 0.1s both;
  }
  html[data-theme="dark"] .mag-card.snap-in::after {
    background: linear-gradient(90deg, transparent 0%, rgba(242, 243, 245, 0.075) 50%, transparent 100%);
  }
  .mag-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .mag-card-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mag-trigger-tag {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--text-muted);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 1px 7px;
  }
  .mag-card-controls { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
  .mag-ctrl-btn {
    height: 24px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .mag-ctrl-btn:hover {
    background: var(--hover-bg);
    border-color: var(--border);
    color: var(--text);
  }
  .mag-ctrl-btn.pinned {
    color: var(--text);
    background: var(--bg);
    border-color: var(--border-strong);
  }
  .mag-card-body { font-size: 12.5px; color: var(--text-sub); line-height: 1.5; }
  .mag-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }

  /* 4-Element Transparent Task Glass */
  .glass-card {
    background: var(--bg);
    border: 1px solid var(--border-strong);
  }
  .glass-card.is-stalled,
  .glass-card.is-need-human {
    border-color: var(--amber);
  }
  .glass-flag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text);
  }
  .glass-flag.hands_off { background: var(--green-soft); border-color: rgba(34, 160, 107, 0.24); color: var(--green-text); }
  .glass-flag.need_human,
  .glass-flag.stalled { background: var(--amber-soft); border-color: rgba(217, 119, 6, 0.3); color: var(--amber-text); }
  .glass-flag.done { background: var(--surface); border-color: var(--border-strong); color: var(--text); }
  .glass-header-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .glass-goal {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--text);
    letter-spacing: -0.01em;
  }
  .glass-pulse {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-sub);
    font-family: var(--font-mono);
  }
  .glass-pulse.stalled { color: var(--amber-text); font-weight: 600; }
  .glass-section-kicker {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    margin-bottom: 5px;
  }
  .glass-steps {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 9px 11px;
    border-radius: 9px;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .glass-step {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-sub);
  }
  .glass-step.done { color: var(--text-sub); }
  .glass-step.in_progress { color: var(--text); font-weight: 600; }
  .glass-step.pending { color: var(--text-muted); }
  .glass-step-left { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
  .glass-step-mark {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .glass-step.done .glass-step-mark {
    background: var(--text);
    border-color: var(--text);
    color: var(--bg);
  }
  .glass-step.in_progress .glass-step-mark {
    border-color: var(--green);
    background: var(--green-soft);
  }
  .glass-step.in_progress .glass-step-mark::after {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--green);
  }
  .glass-step.pending .glass-step-mark { border-style: dashed; }
  .glass-step-meta {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    flex-shrink: 0;
  }
  .glass-lanes { display: flex; flex-direction: column; gap: 5px; }
  .glass-lane {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 2px solid var(--border-strong);
    font-size: 12px;
  }
  .glass-lane.running { border-left-color: var(--green); }
  .glass-lane.waiting,
  .glass-lane.stalled { border-left-color: var(--amber); background: var(--amber-soft); }
  .glass-lane-left { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
  .glass-lane-name { font-weight: 600; color: var(--text); flex-shrink: 0; }
  .glass-lane-step { color: var(--text-sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .glass-lane-tag {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-sub);
    flex-shrink: 0;
  }
  .glass-lane.waiting .glass-lane-tag,
  .glass-lane.stalled .glass-lane-tag { color: var(--amber-text); border-color: rgba(217, 119, 6, 0.3); }
  .glass-artifacts { display: flex; flex-wrap: wrap; gap: 6px; }
  .glass-artifact {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: 7px;
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: 11.5px;
    color: var(--text);
    max-width: 100%;
  }
  .glass-art-kind {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-sub);
  }
  .glass-art-detail { color: var(--text-muted); font-size: 11px; }

  /* ===== Host-Neutral Remote Command & Approval Card ===== */
  .remote-host-card {
    background: var(--surface);
    border: 0.5px solid var(--border);
    border-radius: 16px;
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .remote-host-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .remote-host-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
    min-width: 0;
  }
  .remote-host-desc {
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.5;
  }
  .remote-host-select-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .remote-host-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-sub);
    flex-shrink: 0;
  }
  .host-select {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border-radius: 9px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-family: inherit;
    font-size: 12.5px;
    outline: none;
  }
  .host-select:focus { border-color: var(--text-muted); }
  .remote-host-input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .host-cmd-input {
    flex: 1;
    min-width: 0;
    height: 36px;
    padding: 0 12px;
    border-radius: 9px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
  }
  .host-cmd-input:focus { border-color: var(--text-muted); }
  .host-cmd-input::placeholder { color: var(--text-muted); }
  .remote-approvals-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
  }
  .remote-approvals-box.hidden,
  .remote-host-replies.hidden { display: none; }
  .remote-approvals-kicker {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--amber-text);
  }
  .remote-approval-item {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-left: 2.5px solid var(--amber);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .remote-approval-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }
  .remote-approval-q {
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.5;
    word-break: break-word;
  }
  .remote-approval-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .remote-host-replies {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 0.5px solid var(--border);
  }
  .remote-reply-item {
    background: var(--bg);
    border: 0.5px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .remote-reply-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .remote-reply-host {
    font-weight: 600;
    color: var(--text);
  }
  .remote-reply-prompt {
    font-size: 12px;
    color: var(--text-muted);
    word-break: break-word;
  }
  .remote-reply-text {
    font-size: 13px;
    color: var(--text);
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .shellmind-launch-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  a.shellmind-link-btn {
    width: 100%;
    text-decoration: none;
    justify-content: center;
    box-sizing: border-box;
  }

  /* Toast */
  .toast {
    position: absolute;
    left: 50%;
    bottom: 86px;
    transform: translateX(-50%) translateY(8px);
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease, transform 0.2s ease;
    z-index: 90;
    max-width: calc(100% - 32px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

  /* ===== Responsive drawer & single-column layout (< 960px side-pane / narrow window) ===== */
  @media (max-width: 959px) {
    .sidebar {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 260px;
      box-shadow: var(--modal-shadow);
    }
    .sidebar.collapsed {
      width: 260px;
      transform: translateX(-104%);
      opacity: 0;
      box-shadow: none;
    }
    .right-panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(400px, 100%);
      max-width: 100%;
      box-shadow: var(--modal-shadow);
    }
    .right-panel.closed {
      width: min(400px, 100%);
      transform: translateX(104%);
      opacity: 0;
      box-shadow: none;
    }
    .mag-grid,
    .starter-grid {
      grid-template-columns: 1fr;
    }
    .deck-popover { right: 0; }
  }

  /* ===== Responsive degradation (< 640px embedded side-pane / narrow window) ===== */
  @media (max-width: 640px) {
    .right-panel {
      width: 100%;
      border-left: none;
    }
    .right-panel.closed {
      width: 100%;
    }
    .stage-scroll { padding: 14px 14px 18px; }
    .composer-outer { padding: 8px 12px 12px; }
    .deliverable-top { flex-direction: column; align-items: flex-start; gap: 4px; }
  }

  /* ===== Mobile Portrait Self-Adaptive Layout (<= 600px) ===== */
  @media (max-width: 600px) {
    html, body {
      font-size: 15px;
      overflow-x: hidden;
    }
    .cockpit-shell,
    .center-pane,
    .stage-scroll,
    .cockpit-stream,
    .onboarding-view {
      max-width: 100%;
      overflow-x: hidden;
    }
    .center-topbar {
      height: auto;
      min-height: 54px;
      padding: 6px 10px;
      gap: 6px;
      flex-wrap: wrap;
    }
    .topbar-left {
      gap: 6px;
      flex: 1 1 auto;
      min-width: 120px;
    }
    .topic-title {
      font-size: 15px;
    }
    .topbar-right {
      gap: 4px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .safety-stop-btn {
      min-height: 44px;
      height: 44px;
      padding: 0 10px;
      font-size: 13.5px;
    }
    .icon-btn {
      width: 44px;
      height: 44px;
      min-width: 44px;
      min-height: 44px;
    }
    .deck-trigger-btn,
    .open-standalone-btn {
      min-height: 44px;
      height: 44px;
      padding: 0 10px;
      font-size: 13.5px;
      gap: 4px;
    }
    .deck-popover {
      position: fixed;
      left: 10px;
      right: 10px;
      top: 58px;
      width: auto;
      max-width: none;
    }
    .btn-primary,
    .btn-secondary,
    .btn-ghost-danger,
    .btn-mini,
    .btn-new-topic,
    .right-tab,
    .filter-chip,
    .deck-chip-btn,
    .mag-ctrl-btn,
    a.shellmind-link-btn {
      min-height: 44px;
      height: auto;
      padding: 9px 14px;
      font-size: 14px;
    }
    .btn-send {
      width: 44px;
      height: 44px;
      min-width: 44px;
      min-height: 44px;
    }
    .host-select,
    .host-cmd-input,
    .pair-url-input,
    .search-box {
      min-height: 44px;
      height: 44px;
      font-size: 15px;
    }
    .search-box input,
    .composer-input {
      min-height: 44px;
      font-size: 15px;
    }
    .stage-scroll {
      padding: 12px 12px 16px;
    }
    .cockpit-stream,
    .onboarding-view {
      gap: 12px;
    }
    .remote-host-card {
      order: -1;
    }
    .live-bar {
      order: -2;
    }
    .deliverable-card,
    .mobile-deck-card,
    .remote-host-card,
    .discovery-card,
    .mag-card {
      padding: 14px;
      border-radius: 14px;
    }
    .deliverable-title,
    .mobile-deck-title,
    .remote-host-title,
    .pair-card-title,
    .discovery-title,
    .mag-card-title,
    .starter-card-title {
      font-size: 15px;
    }
    .deliverable-title span,
    .mobile-deck-title span,
    .mag-card-title span {
      white-space: normal;
      word-break: break-word;
    }
    .deliverable-desc,
    .mobile-deck-sub,
    .remote-host-desc,
    .pair-card-desc,
    .discovery-desc,
    .starter-card-desc,
    .mag-card-body,
    .remote-reply-text,
    .remote-approval-q,
    .cabinet-text,
    .ai-prose,
    .msg-user-bubble,
    .onb-sub {
      font-size: 14px;
      line-height: 1.55;
    }
    .remote-host-label,
    .mobile-deck-pair-label,
    .pair-pass-meta,
    .pair-url-hint,
    .composer-meta,
    .deliverable-status-pill,
    .remote-reply-head,
    .remote-reply-prompt,
    .remote-approvals-kicker {
      font-size: 13px;
    }
    .deliverable-status-pill {
      height: auto;
      min-height: 26px;
      padding: 3px 10px;
      white-space: normal;
      max-width: 100%;
    }
    .mag-grid,
    .starter-grid,
    .sm-token-grid {
      grid-template-columns: 1fr;
    }
    .sm-token-col + .sm-token-col {
      padding-left: 0;
      padding-top: 8px;
      border-left: none;
      border-top: 0.5px solid var(--border);
    }
    .deliverable-top,
    .mobile-deck-top,
    .remote-host-head,
    .mag-card-head,
    .discovery-head,
    .sm-chart-head {
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
    }
    .remote-host-select-row,
    .remote-host-input-row,
    .pair-code-row,
    .pair-url-row,
    .mobile-deck-pair,
    .pair-grid {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .deliverable-actions,
    .mobile-deck-actions,
    .pair-code-actions,
    .pair-mobile-btns,
    .remote-approval-actions,
    .mem-sync-actions,
    .mag-card-foot {
      flex-direction: column;
      align-items: stretch;
      width: 100%;
      gap: 8px;
    }
    .deliverable-actions > button,
    .deliverable-actions > a,
    .mobile-deck-actions > button,
    .mobile-deck-actions > a,
    .pair-code-actions > button,
    .pair-code-actions > a,
    .pair-mobile-btns > button,
    .remote-approval-actions > button,
    .mem-sync-actions > button,
    .remote-host-select-row > button,
    .remote-host-input-row > button,
    .mag-card-foot > button,
    .mag-card-foot > div > button {
      width: 100%;
      justify-content: center;
      white-space: normal;
      text-align: center;
    }
    .mem-footprint {
      min-height: 44px;
      height: auto;
      padding: 6px 12px;
    }
    .mag-card-foot > div {
      width: 100%;
      flex-direction: column;
    }
    .right-header {
      height: auto;
      min-height: 54px;
      padding: 6px 8px;
    }
    .right-tabs {
      flex: 1;
      min-width: 0;
    }
    .right-tab {
      flex: 1;
      min-width: 0;
      padding: 0 6px;
      font-size: 13.5px;
    }
    .composer-outer {
      padding: 8px 10px 10px;
    }
    .composer-box {
      padding: 10px;
      border-radius: 14px;
    }
    .composer-meta {
      flex-wrap: wrap;
      gap: 4px;
    }
    .modal-card {
      width: calc(100% - 20px);
      max-width: none;
      max-height: calc(100vh - 24px);
    }
    .modal-body {
      padding: 12px;
    }
    .onb-title {
      font-size: 19px;
    }
    .toast {
      bottom: 96px;
      font-size: 13px;
      white-space: normal;
      text-align: center;
      border-radius: 12px;
    }
  }

  /* ===== Embedded desktop side-pane refinement (440px - 600px, e.g. Antigravity 480px aux pane) ===== */
  @media (max-width: 600px) and (min-width: 440px) {
    html[data-embedded-host],
    html[data-embedded-host] body {
      font-size: 13.5px;
    }
    html[data-embedded-host] .center-topbar {
      height: auto;
      min-height: 44px;
      padding: 6px 10px;
      gap: 6px;
      flex-wrap: nowrap;
    }
    html[data-embedded-host] .topbar-left {
      min-width: 0;
      gap: 6px;
    }
    html[data-embedded-host] .topic-title {
      font-size: 13px;
    }
    html[data-embedded-host] .topbar-right {
      gap: 4px;
      flex-wrap: nowrap;
    }
    html[data-embedded-host] .icon-btn {
      width: 30px;
      height: 30px;
      min-width: 30px;
      min-height: 30px;
    }
    html[data-embedded-host] .safety-stop-btn,
    html[data-embedded-host] .deck-trigger-btn,
    html[data-embedded-host] .open-standalone-btn {
      min-height: 30px;
      height: 30px;
      padding: 0 8px;
      font-size: 11.5px;
    }
    html[data-embedded-host] .btn-primary,
    html[data-embedded-host] .btn-secondary,
    html[data-embedded-host] .btn-ghost-danger,
    html[data-embedded-host] .btn-new-topic,
    html[data-embedded-host] a.shellmind-link-btn {
      min-height: 32px;
      height: 32px;
      padding: 0 11px;
      font-size: 12.5px;
    }
    html[data-embedded-host] .btn-mini,
    html[data-embedded-host] .filter-chip,
    html[data-embedded-host] .deck-chip-btn,
    html[data-embedded-host] .mag-ctrl-btn {
      min-height: 26px;
      height: 26px;
      padding: 0 8px;
      font-size: 11.5px;
    }
    html[data-embedded-host] .right-header {
      height: 44px;
      min-height: 44px;
      padding: 0 8px 0 10px;
    }
    html[data-embedded-host] .right-tab {
      min-height: 28px;
      height: 28px;
      padding: 0 8px;
      font-size: 12px;
    }
    html[data-embedded-host] .btn-send {
      width: 32px;
      height: 32px;
      min-width: 32px;
      min-height: 32px;
    }
    html[data-embedded-host] .host-select,
    html[data-embedded-host] .host-cmd-input,
    html[data-embedded-host] .pair-url-input,
    html[data-embedded-host] .search-box {
      min-height: 34px;
      height: 34px;
      font-size: 12.5px;
    }
    html[data-embedded-host] .search-box input,
    html[data-embedded-host] .composer-input {
      min-height: 32px;
      font-size: 13px;
    }
    html[data-embedded-host] .deliverable-top,
    html[data-embedded-host] .mobile-deck-top,
    html[data-embedded-host] .remote-host-head,
    html[data-embedded-host] .mag-card-head {
      flex-direction: row;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    html[data-embedded-host] .remote-host-select-row,
    html[data-embedded-host] .remote-host-input-row,
    html[data-embedded-host] .pair-url-row {
      flex-direction: row;
      align-items: center;
    }
    html[data-embedded-host] .deliverable-actions,
    html[data-embedded-host] .mobile-deck-actions,
    html[data-embedded-host] .pair-code-actions,
    html[data-embedded-host] .pair-mobile-btns,
    html[data-embedded-host] .remote-approval-actions,
    html[data-embedded-host] .mem-sync-actions,
    html[data-embedded-host] .mag-card-foot {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      width: auto;
    }
    html[data-embedded-host] .deliverable-actions > button,
    html[data-embedded-host] .deliverable-actions > a,
    html[data-embedded-host] .mobile-deck-actions > button,
    html[data-embedded-host] .mobile-deck-actions > a,
    html[data-embedded-host] .pair-code-actions > button,
    html[data-embedded-host] .pair-code-actions > a,
    html[data-embedded-host] .pair-mobile-btns > button,
    html[data-embedded-host] .remote-approval-actions > button,
    html[data-embedded-host] .mem-sync-actions > button,
    html[data-embedded-host] .remote-host-select-row > button,
    html[data-embedded-host] .remote-host-input-row > button,
    html[data-embedded-host] .mag-card-foot > button,
    html[data-embedded-host] .mag-card-foot > div > button {
      width: auto;
    }
    html[data-embedded-host] .mag-card-foot > div {
      width: auto;
      flex-direction: row;
      flex-wrap: wrap;
    }
    html[data-embedded-host] .deliverable-title,
    html[data-embedded-host] .mobile-deck-title,
    html[data-embedded-host] .remote-host-title,
    html[data-embedded-host] .pair-card-title,
    html[data-embedded-host] .discovery-title,
    html[data-embedded-host] .mag-card-title,
    html[data-embedded-host] .starter-card-title {
      font-size: 13.5px;
    }
    html[data-embedded-host] .deliverable-desc,
    html[data-embedded-host] .mobile-deck-sub,
    html[data-embedded-host] .remote-host-desc,
    html[data-embedded-host] .pair-card-desc,
    html[data-embedded-host] .discovery-desc,
    html[data-embedded-host] .starter-card-desc,
    html[data-embedded-host] .mag-card-body,
    html[data-embedded-host] .remote-reply-text,
    html[data-embedded-host] .remote-approval-q,
    html[data-embedded-host] .cabinet-text,
    html[data-embedded-host] .ai-prose,
    html[data-embedded-host] .msg-user-bubble,
    html[data-embedded-host] .onb-sub {
      font-size: 12.5px;
    }
    html[data-embedded-host] .remote-host-label,
    html[data-embedded-host] .mobile-deck-pair-label,
    html[data-embedded-host] .pair-pass-meta,
    html[data-embedded-host] .pair-url-hint,
    html[data-embedded-host] .composer-meta,
    html[data-embedded-host] .deliverable-status-pill,
    html[data-embedded-host] .remote-reply-head,
    html[data-embedded-host] .remote-reply-prompt,
    html[data-embedded-host] .remote-approvals-kicker {
      font-size: 11.5px;
    }
    html[data-embedded-host] .deliverable-status-pill {
      min-height: 22px;
      padding: 0 9px;
    }
    html[data-embedded-host] .mem-footprint {
      min-height: 28px;
      padding: 4px 10px;
    }
    html[data-embedded-host] .plateau-cta {
      height: 42px;
      min-height: 42px;
      font-size: 13.5px;
    }
    html[data-embedded-host] .veteran-pill {
      height: 30px;
      min-height: 30px;
      font-size: 12px;
    }
  }
  @media (max-width: 439px) {
    .plateau-hint-btn,
    .veteran-pill {
      min-height: 44px;
      height: auto;
      padding: 9px 14px;
      font-size: 13.5px;
    }
    .plateau-cta {
      min-height: 46px;
      width: 100%;
      font-size: 14.5px;
    }
  }

  /* ===== Desktop Standalone App Shell & First-Run Auto-Discovery ===== */
  .desktop-win-controls {
    display: none;
    align-items: center;
    gap: 2px;
    margin-left: 4px;
    padding-left: 6px;
    border-left: 0.5px solid var(--border);
  }
  .is-desktop-app .desktop-win-controls { display: inline-flex; }
  .is-desktop-app .center-topbar,
  .is-desktop-app .sidebar-top { -webkit-app-region: drag; }
  .is-desktop-app .center-topbar button,
  .is-desktop-app .center-topbar input,
  .is-desktop-app .center-topbar select,
  .is-desktop-app .center-topbar a,
  .is-desktop-app .sidebar-top button,
  .is-desktop-app .sidebar-top input,
  .is-desktop-app .deck-popover { -webkit-app-region: no-drag; }
  .is-desktop-app .sidebar {
    background: rgba(247, 247, 248, 0.78);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
  }
  html[data-theme="dark"].is-desktop-app .sidebar,
  html[data-theme="dark"] .is-desktop-app .sidebar {
    background: rgba(24, 26, 31, 0.78);
  }
  .desktop-onb-card {
    width: 100%;
    max-width: 500px;
    margin: 0 auto;
    padding: 26px 18px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 14px;
  }
  .desktop-onb-desc {
    font-size: 14px;
    color: var(--text-sub);
    line-height: 1.7;
    max-width: 440px;
  }
  .brain-key-box {
    width: 100%;
    max-width: 420px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 6px 5px 12px;
    border-radius: 12px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
  }
  .brain-key-box:focus-within { border-color: var(--text); }
  .brain-key-input {
    flex: 1;
    min-width: 0;
    height: 34px;
    font-size: 13.5px;
    color: var(--text);
  }
  .brain-sub-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .brain-guide-box {
    width: 100%;
    max-width: 420px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 0.5px solid var(--border);
    background: var(--surface);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-sub);
  }
  .brain-guide-links {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .brain-guide-link {
    display: inline-flex;
    align-items: center;
    height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    text-decoration: none;
    font-size: 12px;
    font-weight: 500;
  }
  .brain-guide-link:hover { background: var(--hover-bg); }
  .icebreaker-grid {
    width: 100%;
    max-width: 520px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
    margin-top: 4px;
  }
  .icebreaker-chip {
    min-height: 52px;
    padding: 11px 13px;
    border-radius: 12px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
    font-size: 13px;
    line-height: 1.45;
    text-align: left;
    white-space: normal;
    display: flex;
    align-items: center;
  }
  .icebreaker-chip:hover {
    background: var(--hover-bg);
    border-color: var(--text-muted);
    transform: translateY(-1px);
  }
  @media (max-width: 520px) {
    .icebreaker-grid { grid-template-columns: 1fr; }
  }
  .desktop-kits-card-btn {
    width: 100%;
    max-width: 460px;
    padding: 12px 15px;
    border-radius: 12px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    text-align: left;
    white-space: normal;
  }
  .desktop-kits-card-btn:hover {
    background: var(--hover-bg);
    border-color: var(--text-muted);
    transform: translateY(-1px);
  }
  .desktop-kits-card-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .desktop-kits-card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    line-height: 1.4;
  }
  .desktop-kits-card-sub {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.45;
  }
  .desktop-kits-card-tag {
    font-size: 11px;
    color: var(--text-sub);
    padding: 2px 8px;
    border-radius: 999px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    flex-shrink: 0;
  }
  .desktop-steps-card {
    width: 100%;
    max-width: 480px;
    padding: 14px 16px;
    border-radius: 14px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .desktop-step-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: 13px;
    color: var(--text);
    line-height: 1.6;
  }
  .desktop-step-num {
    min-width: 46px;
    height: 22px;
    padding: 0 7px;
    border-radius: 999px;
    background: var(--bg);
    border: 0.5px solid var(--border-strong);
    color: var(--text-sub);
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 2px;
  }
  .desktop-step-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .desktop-prompt-box {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 11px;
    border-radius: 10px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
  }
  .desktop-prompt-text {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.55;
    word-break: break-word;
    user-select: all;
  }
  .desktop-action-row {
    width: 100%;
    max-width: 480px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }
  .desktop-status-note {
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.5;
  }
  .desktop-agent-card {
    width: 100%;
    max-width: 520px;
    padding: 15px 16px;
    border-radius: 14px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .desktop-agent-card-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
    line-height: 1.45;
  }
  .desktop-agent-prompt {
    padding: 10px 12px;
    border-radius: 10px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 168px;
    overflow-y: auto;
    user-select: all;
  }
  .desktop-agent-copy-btn {
    width: 100%;
    height: 38px;
    border-radius: 10px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-text);
    font-size: 13px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  .desktop-agent-copy-btn:hover:not(:disabled) {
    background: var(--btn-primary-hover);
  }
  .desktop-agent-hint {
    font-size: 12px;
    color: var(--text-sub);
    line-height: 1.6;
  }
  .desktop-endpoint-details {
    border-top: 0.5px solid var(--border);
    padding-top: 8px;
    font-size: 12px;
    color: var(--text-sub);
  }
  .desktop-endpoint-details summary {
    cursor: pointer;
    font-weight: 500;
    color: var(--text-sub);
    user-select: none;
  }
  .desktop-endpoint-details summary:hover { color: var(--text); }
  .desktop-endpoint-list {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-sub);
    word-break: break-all;
  }
  .desktop-endpoint-row {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 5px 8px;
    border-radius: 7px;
    background: var(--bg);
    border: 0.5px solid var(--border);
  }
  .desktop-endpoint-row b {
    font-family: var(--font-sans);
    font-size: 11px;
    font-weight: 600;
    color: var(--text);
  }
  .desktop-inline-panel {
    width: 100%;
    max-width: 520px;
    padding: 13px 15px;
    border-radius: 12px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .desktop-custom-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .desktop-custom-input {
    flex: 1 1 200px;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border-radius: 9px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
  }
  .desktop-custom-input:focus { border-color: var(--text); }
  .desktop-sub-links {
    width: 100%;
    max-width: 520px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  /* ===== Offline Built-in Kits Entry & Modal (Monochrome Minimal) ===== */
  .deck-divider {
    height: 0.5px;
    background: var(--border);
    margin: 2px 0;
    flex-shrink: 0;
  }
  .deck-kits-btn {
    width: 100%;
    min-height: 34px;
    padding: 7px 10px;
    border-radius: 9px;
    border: 0.5px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 7px;
    text-align: left;
    white-space: normal;
    line-height: 1.35;
  }
  .deck-kits-btn:hover {
    background: var(--hover-bg);
    border-color: var(--border-strong);
  }
  .kits-modal-card {
    width: 780px;
    max-width: calc(100% - 24px);
    max-height: calc(100vh - 36px);
  }
  .kits-head-title-wrap {
    display: inline-flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .kits-head-sub {
    font-size: 11.5px;
    font-weight: 400;
    color: var(--text-muted);
  }
  .kits-modal-body {
    gap: 12px;
    padding: 14px 16px 16px;
  }
  .kits-top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .kits-switcher {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .kits-switch-btn {
    min-height: 30px;
    padding: 4px 12px;
    border-radius: 999px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-sub);
    font-size: 12px;
    font-weight: 500;
    white-space: normal;
    text-align: left;
  }
  .kits-switch-btn:hover {
    background: var(--surface);
    color: var(--text);
  }
  .kits-switch-btn.active {
    background: var(--btn-primary-bg);
    border-color: var(--btn-primary-bg);
    color: var(--btn-primary-text);
  }
  .kits-action-row {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .kits-summary-line {
    font-size: 12.5px;
    color: var(--text-sub);
    line-height: 1.55;
    padding: 8px 11px;
    border-radius: 10px;
    background: var(--surface);
    border: 0.5px solid var(--border);
  }
  .kits-reader-layout {
    display: grid;
    grid-template-columns: 204px minmax(0, 1fr);
    gap: 12px;
    min-height: 220px;
  }
  .kits-doc-nav {
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-content: flex-start;
  }
  .kits-doc-tab {
    width: 100%;
    padding: 8px 10px;
    border-radius: 9px;
    border: 0.5px solid transparent;
    background: transparent;
    color: var(--text-sub);
    font-size: 12px;
    line-height: 1.4;
    text-align: left;
    white-space: normal;
  }
  .kits-doc-tab:hover {
    background: var(--surface);
    color: var(--text);
  }
  .kits-doc-tab.active {
    background: var(--surface);
    border-color: var(--border-strong);
    color: var(--text);
    font-weight: 600;
  }
  .kits-doc-pane {
    min-width: 0;
    border-radius: 12px;
    border: 0.5px solid var(--border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .kits-doc-meta {
    padding: 8px 13px;
    border-bottom: 0.5px solid var(--border);
    background: var(--surface);
    font-size: 11.5px;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .kits-doc-meta-title {
    font-weight: 600;
    color: var(--text);
  }
  .kits-doc-prose {
    padding: 13px 15px;
    max-height: 310px;
    overflow-y: auto;
    font-size: 13px;
    line-height: 1.72;
    color: var(--text);
    word-break: break-word;
  }
  .kits-doc-prose::-webkit-scrollbar { width: 4px; }
  .kits-doc-prose::-webkit-scrollbar-thumb {
    background: var(--border-strong);
    border-radius: 4px;
  }
  .kits-doc-prose h1,
  .kits-doc-prose h2,
  .kits-doc-prose h3 {
    color: var(--text);
    font-weight: 600;
    line-height: 1.4;
    margin: 12px 0 6px;
  }
  .kits-doc-prose h1 { font-size: 15.5px; margin-top: 0; }
  .kits-doc-prose h2 { font-size: 14px; padding-top: 4px; border-top: 0.5px solid var(--border); }
  .kits-doc-prose h3 { font-size: 13px; }
  .kits-doc-prose p { margin: 0 0 8px; color: var(--text); }
  .kits-doc-prose ul,
  .kits-doc-prose ol { margin: 0 0 9px; padding-left: 18px; }
  .kits-doc-prose li { margin: 3px 0; }
  .kits-doc-prose blockquote {
    margin: 6px 0 9px;
    padding: 6px 11px;
    border-left: 2px solid var(--border-strong);
    background: var(--surface);
    color: var(--text-sub);
    border-radius: 0 8px 8px 0;
  }
  .kits-doc-prose code {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--input-bg);
    color: var(--text);
  }
  .kits-doc-prose pre {
    margin: 7px 0 10px;
    padding: 10px 12px;
    border-radius: 9px;
    background: var(--surface);
    border: 0.5px solid var(--border);
    overflow-x: auto;
    font-family: var(--font-mono);
    font-size: 11.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .kits-doc-prose pre code {
    padding: 0;
    background: transparent;
  }
  .kits-slop-card {
    border-radius: 12px;
    border: 0.5px solid var(--border-strong);
    background: var(--surface);
    overflow: hidden;
  }
  .kits-slop-card.hidden { display: none; }
  .kits-slop-head {
    padding: 10px 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }
  .kits-slop-head::-webkit-details-marker { display: none; }
  .kits-slop-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }
  .kits-slop-badge {
    font-size: 11px;
    color: var(--text-sub);
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--bg);
    border: 0.5px solid var(--border);
    flex-shrink: 0;
  }
  .kits-slop-body {
    padding: 0 13px 13px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    border-top: 0.5px solid var(--border);
    padding-top: 10px;
  }
  .kits-slop-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .kits-genre-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .kits-slop-privacy,
  .kits-slop-hint {
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .kits-slop-textarea {
    width: 100%;
    min-height: 86px;
    max-height: 200px;
    resize: vertical;
    padding: 9px 11px;
    border-radius: 10px;
    border: 0.5px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 13px;
    line-height: 1.6;
  }
  .kits-slop-textarea:focus { border-color: var(--text); }
  .kits-slop-textarea::placeholder { color: var(--text-muted); }
  .kits-slop-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .kits-slop-result {
    border-radius: 10px;
    border: 0.5px solid var(--border);
    background: var(--bg);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12.5px;
    line-height: 1.6;
    color: var(--text);
  }
  .kits-slop-result.hidden { display: none; }
  .kits-slop-headline {
    display: flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    color: var(--text);
  }
  .kits-slop-line {
    font-size: 12px;
    color: var(--text-sub);
    padding-left: 14px;
    word-break: break-word;
  }
  @media (max-width: 680px) {
    .kits-reader-layout {
      grid-template-columns: 1fr;
    }
    .kits-doc-nav {
      flex-direction: row;
      flex-wrap: wrap;
      gap: 5px;
    }
    .kits-doc-tab {
      width: auto;
      padding: 5px 10px;
      border-color: var(--border);
      background: var(--bg);
    }
    .kits-doc-prose {
      max-height: 220px;
    }
    .kits-action-row {
      width: 100%;
    }
    .kits-action-row > button {
      flex: 1 1 auto;
    }
  }
`;
}
