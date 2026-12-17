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
  button:active { transform: scale(0.985); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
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
  .status-dot.amber { background: var(--amber); }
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
  .btn-primary:hover { background: var(--btn-primary-hover); }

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
  .btn-secondary:hover { background: var(--hover-bg); }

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
  .btn-ghost-danger:hover { background: var(--red-soft); color: var(--red-text); }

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
  .btn-mini:hover { background: var(--hover-bg); color: var(--text); }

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
  .starter-card:hover {
    background: var(--input-bg);
    border-color: var(--border-strong);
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

  /* ===== Responsive degradation (< 640px embedded side-pane / narrow window) ===== */
  @media (max-width: 640px) {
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
      opacity: 1;
    }
    .right-panel {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 100%;
      max-width: 100%;
      border-left: none;
    }
    .right-panel.closed {
      width: 100%;
      transform: translateX(104%);
      opacity: 0;
    }
    .stage-scroll { padding: 14px 14px 18px; }
    .composer-outer { padding: 8px 12px 12px; }
    .starter-grid { grid-template-columns: 1fr; }
    .deliverable-top { flex-direction: column; align-items: flex-start; gap: 4px; }
  }
`;
}
