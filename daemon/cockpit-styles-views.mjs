/**
 * Views, Modals & Modular Desk Stylesheet for Exoskeleton Workbench (`daemon/cockpit-styles-views.mjs`).
 *
 * Covers Views 1-6 (Home, Blueprint, Preview Canvas, Multi-AI, Memory, Snapshots/Extensions),
 * right Side Peek inspector, status footer, dialogs/modals, responsive breakpoints,
 * and next-gen modular desk / compare arena / capability toolbox.
 */

export function renderCockpitViewsStyles() {
  return `  /* ==========================================================================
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
  .home-quick-input:focus-visible {
    outline-offset: -1px;
    border-radius: 6px;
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
    border: none;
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
  /* Blueprint & Tasks Segmented Subtabs & Long-Horizon Progress Strip */
  .bp-subtabs-bar {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: 10px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    width: fit-content;
    max-width: 100%;
    flex-wrap: wrap;
  }
  .bp-subtab-btn,
  .bp-subtabs-bar button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 24px;
    min-height: 28px;
    height: 28px;
    padding: 0 12px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .bp-subtab-btn:hover,
  .bp-subtabs-bar button:hover {
    color: var(--exo-ink-primary);
    background: var(--exo-bg-surface-hover);
  }
  .bp-subtab-btn.is-active,
  .bp-subtabs-bar button.is-active,
  .bp-subtabs-bar button[aria-selected="true"] {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    font-weight: 600;
    box-shadow: var(--exo-shadow-xs);
  }
  .bp-subtab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 17px;
    padding: 0 5px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-canvas);
    color: var(--exo-ink-tertiary);
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .bp-subtab-btn.is-active .bp-subtab-count,
  .bp-subtabs-bar button[aria-selected="true"] .bp-subtab-count {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
  }
  .bp-outline-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .bp-subpanel {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }
  .bp-subpanel.hidden {
    display: none;
  }
  .long-horizon-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    min-width: 0;
    max-width: 100%;
  }
  .long-horizon-main {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1 1 220px;
    min-width: 0;
  }
  .long-horizon-label {
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .long-horizon-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    flex-shrink: 0;
    font-size: 12px;
    color: var(--exo-ink-secondary);
    font-variant-numeric: tabular-nums;
  }
  .tk-progress-bar {
    flex: 1 1 120px;
    min-width: 72px;
    max-width: 280px;
    height: 6px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    overflow: hidden;
    position: relative;
  }
  .tk-progress-fill {
    height: 100%;
    width: 0%;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-brand-accent);
    transition: width var(--exo-dur-base) var(--exo-ease-out);
  }
  .tk-progress-fill.is-warn { background: var(--exo-amber); }
  .tk-progress-fill.is-alert { background: var(--exo-alert); }
  .tk-progress-num {
    font-size: 12px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .bp-sort-btn {
    min-height: 24px;
    height: 24px;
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
    min-height: 26px;
    height: 26px;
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
    box-shadow: none;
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
    background: var(--exo-bg-subtle);
    border: none;
    line-height: 1.6;
  }
  .bp-tree {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .bp-node {
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    border: none;
    background: var(--exo-bg-canvas);
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .bp-node.is-collapsed {
    gap: 0;
    padding: 8px 12px;
  }
  .bp-node.is-collapsed:hover {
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
    background: var(--exo-bg-subtle);
    border: none;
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
  .bp-drafts-col.bp-drafts-full {
    position: static;
    width: 100%;
    max-height: none;
    overflow: visible;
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
    box-shadow: none;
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

  /* Ticket List integrated cleanly below Blueprint (Anti-Carditis flat rows) */
  .tk-card {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: none;
    padding: 15px 18px;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .tk-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tk-item {
    padding: 11px 13px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid transparent;
    display: flex;
    flex-direction: column;
    gap: 7px;
    cursor: pointer;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), border-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .tk-item:hover {
    background: var(--exo-bg-surface-hover);
  }
  .tk-item.is-selected {
    background: var(--exo-brand-accent-soft);
    box-shadow: inset 3px 0 0 var(--exo-brand-accent);
  }
  .tk-item-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tk-item-head-left {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1 1 200px;
  }
  .tk-item-id {
    font-family: var(--exo-font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    font-weight: 600;
    color: var(--exo-ink-tertiary);
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--exo-bg-subtle);
    flex-shrink: 0;
  }
  .tk-item-title {
    font-size: 13px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    line-height: 1.4;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .tk-item-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .tk-item-meta-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tk-item-summary {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.5;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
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
  .mem-search-wrap input:focus-visible { outline-offset: -1px; border-radius: 5px; }

  /* Playbook & Role Cards Hub inside Memory (Flat Light-Bordered, Zero Carditis) */
  .playbook-hub {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .playbook-hub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .playbook-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    gap: 10px;
  }
  .playbook-card {
    padding: 13px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .playbook-card:hover {
    border-color: var(--exo-border-strong);
  }
  .playbook-card.is-active {
    border-color: var(--exo-ok-border);
    background: color-mix(in srgb, var(--exo-brand-accent-soft) 42%, var(--exo-bg-surface));
  }
  .playbook-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .playbook-card-title {
    font-size: 13.5px;
    font-weight: 580;
    color: var(--exo-ink-primary);
    line-height: 1.38;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .playbook-card-desc {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.52;
    overflow-wrap: anywhere;
  }
  .playbook-card-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .playbook-card-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: auto;
    padding-top: 6px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  .playbook-form {
    padding: 13px 15px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .scope-preset-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .scope-preset-row button {
    min-height: 26px;
  }

  .mem-compartments {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
    gap: 14px;
    align-items: start;
  }
  .mem-cabin,
  .mem-compartment {
    border-radius: var(--exo-radius-lg);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: none;
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .mem-cabin.is-ephemeral,
  .mem-compartment.is-ephemeral {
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
    border: 1px solid transparent;
    display: flex;
    flex-direction: column;
    gap: 6px;
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .mem-entry:hover {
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
  .pref-scope-editor {
    margin-top: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .pref-scope-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .pref-scope-chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    height: 24px;
    padding: 0 9px;
    border-radius: var(--exo-radius-pill);
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-surface);
    color: var(--exo-ink-secondary);
    font-size: 11px;
    font-weight: 500;
    white-space: nowrap;
  }
  .pref-scope-chip:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .pref-scope-chip.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .pref-scope-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .pref-scope-input {
    flex: 1 1 160px;
    min-width: 140px;
    height: 28px;
    font-size: 12px;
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
    box-shadow: none;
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
    border: none;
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
    border: none;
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

  /* Notion-Style Ticket Detail Drawer Inside Side Peek */
  .peek-ticket-meta-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 10px;
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    min-width: 0;
  }
  .peek-ticket-meta-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .peek-ticket-meta-label {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
  }
  .peek-ticket-meta-val {
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .peek-ticket-section {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 10px;
    border-top: 1px solid var(--exo-border-hairline);
    min-width: 0;
  }
  .peek-ticket-section:first-child {
    padding-top: 0;
    border-top: none;
  }
  .peek-ticket-section-title {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--exo-ink-tertiary);
    letter-spacing: 0.015em;
  }
  .peek-deliverables-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .peek-deliverables-list li,
  .peek-deliverable-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 9px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    font-size: 12px;
    color: var(--exo-ink-primary);
    font-family: var(--exo-font-mono);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .peek-direction-callout {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 10px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-amber-soft);
    border: none;
    border-left: 3px solid var(--exo-amber);
    color: var(--exo-ink-primary);
    font-size: 12.5px;
    line-height: 1.55;
    min-width: 0;
  }
  .peek-direction-callout-head,
  .peek-direction-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--exo-amber);
  }
  .peek-direction-body,
  .peek-direction-callout p {
    margin: 0;
    color: var(--exo-ink-primary);
    overflow-wrap: anywhere;
  }
  .peek-direction-meta {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
  }
  .peek-ticket-md {
    font-size: 13px;
    line-height: 1.65;
    color: var(--exo-ink-secondary);
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .peek-ticket-md h1,
  .peek-ticket-md h2,
  .peek-ticket-md h3,
  .peek-ticket-md h4 {
    margin: 4px 0 0;
    font-weight: 600;
    color: var(--exo-ink-primary);
    line-height: 1.38;
  }
  .peek-ticket-md h1 { font-size: 15px; }
  .peek-ticket-md h2 { font-size: 14px; }
  .peek-ticket-md h3,
  .peek-ticket-md h4 { font-size: 13px; }
  .peek-ticket-md p { margin: 0; }
  .peek-ticket-md strong { color: var(--exo-ink-primary); font-weight: 600; }
  .peek-ticket-md ul,
  .peek-ticket-md ol {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .peek-ticket-md code {
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--exo-bg-code);
    font-family: var(--exo-font-mono);
    font-size: 12px;
    color: var(--exo-ink-primary);
  }
  .peek-ticket-md pre {
    margin: 2px 0;
    padding: 9px 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-code);
    overflow-x: auto;
    font-family: var(--exo-font-mono);
    font-size: 12px;
    line-height: 1.55;
    color: var(--exo-ink-primary);
  }
  .peek-ticket-md pre code {
    padding: 0;
    background: transparent;
  }
  .peek-ticket-md blockquote {
    margin: 2px 0;
    padding: 6px 10px;
    border-left: 2.5px solid var(--exo-brand-accent);
    background: var(--exo-brand-accent-soft);
    border-radius: 0 7px 7px 0;
    color: var(--exo-ink-primary);
    font-size: 12.5px;
  }
  .peek-sticky-footer {
    position: sticky;
    bottom: 0;
    z-index: 6;
    flex-shrink: 0;
    padding: 11px 15px;
    background: var(--exo-bg-elevated);
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    border-top: 1px solid var(--exo-border-hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .peek-body > .peek-sticky-footer {
    bottom: -20px;
    margin: auto -15px -20px;
    padding-bottom: 14px;
    background: var(--exo-bg-surface);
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
  .modal-card.cmdk-card {
    max-width: 560px;
    align-self: flex-start;
    margin-top: 8vh;
    border-radius: var(--exo-radius-md);
  }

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
    border: none;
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

  /* Command Palette (Concentric Radius: outer 12px - padding 4px = inner 8px) */
  .cmdk-input-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .cmdk-input {
    flex: 1;
    border: none;
    background: transparent;
    font-size: 14px;
    color: var(--exo-ink-primary);
    min-width: 0;
  }
  .cmdk-input:focus-visible {
    outline-offset: -1px;
    border-radius: 6px;
  }
  .cmdk-list {
    max-height: 380px;
    overflow-y: auto;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cmdk-group-label {
    font-size: 11px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    padding: 8px 10px 4px;
    letter-spacing: 0.015em;
  }
  .cmdk-item {
    width: 100%;
    min-height: 36px;
    padding: 7px 10px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    color: var(--exo-ink-primary);
    text-align: left;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .cmdk-item:hover {
    background: var(--exo-bg-surface-hover);
  }
  .cmdk-item.is-selected {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-ink-primary);
  }
  .cmdk-item-main,
  .cmdk-item-left {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1 1 auto;
  }
  .cmdk-item-title {
    font-size: 13px;
    font-weight: 520;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cmdk-item-sub {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cmdk-item-right,
  .cmdk-item-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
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
    width: 40px;
    height: 24px;
    min-width: 40px;
    min-height: 24px;
    border-radius: 99px;
    background: var(--exo-border-strong);
    position: relative;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .toggle-pill::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #FFFFFF;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
    transition: transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  .toggle-pill.on { background: var(--exo-ok); }
  .toggle-pill.on::after { transform: translateX(16px); }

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
    min-width: 24px;
    min-height: 26px;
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
    .cmdk-trigger { width: 176px; min-width: 124px; flex: 0 1 176px; }
  }

  @media (max-width: 960px) {
    .cmdk-label,
    .cmdk-placeholder { display: none; }
    .cmdk-trigger {
      width: auto;
      min-width: 28px;
      flex: 0 0 auto;
      padding: 0 8px;
      gap: 5px;
      justify-content: center;
    }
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
      min-width: 28px;
      height: 28px;
      padding: 0;
      justify-content: center;
    }
    .cmdk-trigger .cmdk-label,
    .cmdk-trigger .cmdk-placeholder,
    .cmdk-trigger .kbd-cap { display: none !important; }
    .catalog-trigger-btn {
      height: 28px;
      padding: 0 8px;
      font-size: 11.5px;
      gap: 0;
    }
    .catalog-trigger-btn svg { display: none !important; }
    #themeToggleBtn,
    #topbarInspectorToggleBtn {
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
  .sidebar.is-rail .tree-group-head,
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
  .sidebar.is-rail .tree-group-body {
    padding-left: 0;
    align-items: center;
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

  /* Left Sidebar: Collapsible 2-Level Tree & My Spaces */
  .sidebar-tree-group {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .tree-group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 0 2px;
    min-width: 0;
  }
  .tree-group-toggle {
    flex: 1 1 auto;
    min-width: 24px;
    min-height: 26px;
    height: 26px;
    padding: 0 6px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    letter-spacing: 0.01em;
    text-align: left;
  }
  .tree-group-toggle:hover {
    background: var(--exo-bg-surface-hover);
    color: var(--exo-ink-primary);
  }
  .tree-chevron {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
    color: var(--exo-ink-quaternary);
    transition: transform var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .tree-group-toggle:hover .tree-chevron {
    color: var(--exo-ink-secondary);
  }
  .sidebar-tree-group:not(.is-collapsed) .tree-chevron,
  .sidebar-tree-group.is-open .tree-chevron,
  .tree-group-toggle[aria-expanded="true"] .tree-chevron {
    transform: rotate(90deg);
  }
  .sidebar-tree-group.is-collapsed .tree-chevron,
  .tree-group-toggle[aria-expanded="false"] .tree-chevron {
    transform: rotate(0deg);
  }
  .tree-group-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .tree-group-count {
    margin-left: auto;
    font-size: 10.5px;
    font-weight: 560;
    line-height: 1;
    padding: 2px 6px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-tertiary);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .tree-group-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .tree-group-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: 4px;
    min-width: 0;
  }
  .sidebar-tree-group.is-collapsed > .tree-group-body,
  .tree-group-body.is-collapsed,
  .tree-group-body.hidden,
  .tree-group-body[hidden] {
    display: none;
  }

  .sidebar-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-height: 24px;
    height: 24px;
    padding: 0 8px;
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
    position: relative;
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
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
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
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
    display: none;
    align-items: center;
    gap: 2px;
    padding-left: 6px;
    border-radius: 6px;
    background: var(--exo-bg-surface-hover);
    box-shadow: -8px 0 10px var(--exo-bg-surface-hover);
    z-index: 2;
  }
  .space-item-row:hover .space-item-actions,
  .space-item-row:focus-within .space-item-actions {
    display: inline-flex;
  }
  .space-item-row.is-active .space-item-actions {
    background: var(--exo-bg-surface);
    box-shadow: -8px 0 10px var(--exo-bg-surface);
  }
  .space-mini-icon-btn {
    min-width: 24px;
    min-height: 24px;
    height: 24px;
    padding: 0 4px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .space-mini-icon-btn:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }

  /* Per-Space Equal-Rights Stage View Tabs Bar (Strict single-row, zero wrap) */
  .space-tabs-bar {
    height: 40px;
    min-height: 40px;
    flex-shrink: 0;
    padding: 4px 12px;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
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
    gap: 4px;
    flex-wrap: nowrap;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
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
  .space-tab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 17px;
    height: 17px;
    padding: 0 5px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  .space-tab-btn.is-active .space-tab-count {
    background: var(--exo-bg-surface);
    color: var(--exo-brand-accent-ink);
  }
  .space-tab-close {
    width: 24px;
    height: 24px;
    min-width: 24px;
    min-height: 24px;
    border-radius: 50%;
    display: inline-grid;
    place-items: center;
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    margin-left: 1px;
    margin-right: -5px;
    flex-shrink: 0;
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
    flex-shrink: 0;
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
    min-width: 24px;
    min-height: 24px;
    height: 24px;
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
    border: none;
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
    #themeToggleBtn,
    #topbarInspectorToggleBtn {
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
`;
}
