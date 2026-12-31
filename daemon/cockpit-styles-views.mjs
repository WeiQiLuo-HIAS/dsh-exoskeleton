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
  .space-item-row:hover .space-item-main,
  .space-item-row:focus-within .space-item-main {
    padding-right: 94px;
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
    gap: 6px;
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

  /* Browser-grade Space Tab Context Menu (light/dark adaptive, viewport-clamped) */
  #exoSpaceTabContextMenu,
  .space-tab-ctx-menu {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 1200;
    min-width: 196px;
    max-width: min(268px, calc(100vw - 16px));
    padding: 5px;
    border-radius: 10px;
    border: 1px solid var(--border, var(--exo-border-subtle));
    background: var(--bg-panel, var(--exo-bg-elevated, var(--exo-bg-surface)));
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    box-shadow: var(--exo-shadow-lg);
    color: var(--text-primary, var(--exo-ink-primary));
    display: flex;
    flex-direction: column;
    gap: 2px;
    opacity: 0;
    transform: translateY(-3px) scale(0.985);
    transform-origin: top left;
    transition: opacity 120ms var(--exo-ease-out), transform 120ms var(--exo-ease-out);
  }
  #exoSpaceTabContextMenu[hidden],
  .space-tab-ctx-menu[hidden] {
    display: none !important;
  }
  #exoSpaceTabContextMenu.is-open,
  .space-tab-ctx-menu.is-open {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
  .space-tab-ctx-item {
    width: 100%;
    min-height: 30px;
    padding: 6px 10px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: var(--text-primary, var(--exo-ink-primary));
    font-size: 12.5px;
    font-weight: 480;
    line-height: 1.3;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 110ms ease, color 110ms ease;
  }
  .space-tab-ctx-item:hover:not(:disabled),
  .space-tab-ctx-item:focus-visible:not(:disabled) {
    background: var(--bg-hover, var(--exo-bg-surface-hover));
    color: var(--text-primary, var(--exo-ink-primary));
  }
  .space-tab-ctx-item:active:not(:disabled) {
    transform: none;
    background: var(--exo-bg-surface-active);
  }
  .space-tab-ctx-item.is-danger:hover:not(:disabled),
  .space-tab-ctx-item.is-danger:focus-visible:not(:disabled) {
    background: var(--exo-alert-soft);
    color: var(--danger, var(--exo-alert));
  }
  .space-tab-ctx-item:disabled,
  .space-tab-ctx-item[aria-disabled="true"] {
    opacity: 0.42;
    color: var(--text-secondary, var(--exo-ink-tertiary));
    cursor: not-allowed;
  }
  .space-tab-ctx-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .space-tab-ctx-hint {
    flex: 0 0 auto;
    font-size: 11px;
    font-weight: 460;
    color: var(--text-secondary, var(--exo-ink-tertiary));
  }
  .space-tab-ctx-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--exo-border-hairline, var(--border));
    flex-shrink: 0;
  }
  .space-tab-ctx-head {
    padding: 5px 10px 4px;
    font-size: 11px;
    font-weight: 560;
    color: var(--exo-ink-tertiary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
  }

  /* Inline Space Tabs Manager Popover (opens right under "添加" button) */
  #exoSpaceTabsManagerPopover,
  .space-tabs-mgr-popover {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 1190;
    width: 276px;
    max-width: calc(100vw - 16px);
    max-height: min(420px, calc(100vh - 24px));
    overflow-y: auto;
    padding: 10px;
    border-radius: 12px;
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-elevated, var(--exo-bg-surface));
    backdrop-filter: var(--exo-blur-overlay);
    -webkit-backdrop-filter: var(--exo-blur-overlay);
    box-shadow: var(--exo-shadow-lg);
    color: var(--exo-ink-primary);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .space-tabs-mgr-popover[hidden] {
    display: none !important;
  }
  .space-tabs-mgr-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }
  .space-tabs-mgr-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .space-tabs-mgr-sub {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
  }
  .space-tabs-mgr-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .space-tabs-mgr-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
  }
  .space-tabs-mgr-row-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }
  .space-tabs-mgr-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--exo-ink-quaternary);
  }
  .space-tabs-mgr-row.is-on .space-tabs-mgr-dot {
    background: var(--exo-ok);
  }
  .space-tabs-mgr-name {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .space-tabs-mgr-row:not(.is-on) .space-tabs-mgr-name {
    color: var(--exo-ink-tertiary);
  }
  .space-tabs-mgr-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--exo-border-hairline);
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

  /* ==========================================================================
     STAGE V4: PURE DYNAMIC ASSEMBLY CANVAS, 60PX LIVE RAIL & UNIFIED TOP ANCHORS
     ========================================================================== */
  .topbar {
    height: 48px;
    min-height: 48px;
    max-height: 48px;
    padding: 0 12px 0 10px;
    gap: 8px;
    background: var(--exo-bg-canvas);
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .ws-switcher-wrap {
    background: transparent;
    border-color: transparent;
    padding: 0 6px;
    border-radius: 8px;
  }
  .ws-switcher-wrap:hover {
    background: var(--exo-bg-subtle);
    border-color: var(--exo-border-hairline);
  }
  .exo-top-pill,
  .catalog-trigger-btn.exo-top-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    font-size: 12.5px;
    font-weight: 540;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .exo-top-pill:hover,
  .catalog-trigger-btn.exo-top-pill:hover {
    background: var(--exo-bg-surface-hover);
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .pending-attention-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 12px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-amber-soft);
    border: 1px solid var(--exo-amber-border);
    color: var(--exo-amber);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pending-attention-pill:hover {
    background: var(--exo-amber);
    color: #FFFFFF;
    border-color: var(--exo-amber);
  }
  .pending-pulse-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
  }
  .host-status-btn {
    border-radius: var(--exo-radius-pill);
    height: 30px;
    padding: 0 11px;
    background: transparent;
    border-color: transparent;
    color: var(--exo-ink-secondary);
  }
  .host-status-btn:hover {
    background: var(--exo-bg-subtle);
    border-color: var(--exo-border-hairline);
    color: var(--exo-ink-primary);
  }
  .safety-stop-btn.is-quiet-hidden {
    display: none !important;
  }
  .space-tabs-bar.is-home-clean-hidden {
    display: none !important;
  }

  /* Refined 60px Live Rail (Discord / macOS Dock visual calm, zero office clutter) */
  .sidebar.is-rail {
    width: 60px !important;
    min-width: 60px;
    background: var(--exo-bg-shell);
  }
  .sidebar.is-rail .sidebar-scroll {
    padding: 12px 0;
    gap: 10px;
    align-items: center;
  }
  .sidebar.is-rail [data-rail-secondary="1"],
  .sidebar.is-rail .session-host-toggle,
  .sidebar.is-rail .sidebar-offline-hosts,
  .sidebar.is-rail .session-host-row > .pill-chip,
  .sidebar.is-rail .session-host-row > span:last-child:not(.session-host-main) {
    display: none !important;
  }
  .sidebar.is-rail .nav-section {
    width: 100%;
    align-items: center;
    gap: 6px;
  }
  .sidebar.is-rail .nav-section + .nav-section {
    padding-top: 8px;
    position: relative;
  }
  .sidebar.is-rail .nav-section + .nav-section::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 16px;
    height: 1px;
    background: var(--exo-border-hairline);
  }
  .sidebar.is-rail .nav-item,
  .sidebar.is-rail .space-item-row,
  .sidebar.is-rail .session-host-row {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    padding: 0;
    justify-content: center;
  }
  .sidebar.is-rail .space-item-main {
    width: 40px;
    height: 40px;
    padding: 0;
    justify-content: center;
  }
  .sidebar.is-rail .space-badge-glyph {
    width: 30px;
    height: 30px;
    border-radius: 10px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .sidebar.is-rail .session-host-head {
    justify-content: center;
  }
  .sidebar.is-rail .session-host-main {
    justify-content: center;
  }
  .sidebar.is-rail .exo-avatar.sm {
    width: 30px;
    height: 30px;
    border-radius: 10px;
    font-size: 12px;
  }
  .sidebar.is-rail .sidebar-footer {
    padding: 10px 0 12px;
    gap: 6px;
  }
  .sidebar.is-rail .sidebar-footer-row {
    border-top: none;
    padding-top: 0;
  }

  /* Pure Dynamic Assembly Home Stage */
  .stage-container.home-stage-v4 {
    max-width: 900px;
    padding: 36px 28px 48px;
    gap: 24px;
  }
  .home-hero-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    width: 100%;
    max-width: 780px;
    margin: 4px auto 2px;
  }
  .home-hero-lead {
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 5px;
    transition: opacity var(--exo-dur-fast) ease;
  }
  .home-hero-lead.is-compact {
    display: none;
  }
  .home-hero-title {
    font-size: 23px;
    font-weight: 620;
    letter-spacing: -0.025em;
    color: var(--exo-ink-primary);
    text-wrap: balance;
  }
  .home-hero-sub {
    font-size: 13px;
    color: var(--exo-ink-tertiary);
  }
  .home-hero-block .home-quick-composer {
    width: 100%;
    border-radius: 16px;
    padding: 9px 10px;
    border: 1px solid var(--exo-border-strong);
    box-shadow: var(--exo-shadow-md);
  }
  .home-hero-block .composer-attach-btn {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--exo-bg-subtle);
  }
  .home-hero-block .home-quick-input {
    height: 34px;
    font-size: 14px;
  }
  .home-recipient-pill {
    display: inline-flex;
    align-items: center;
    height: 30px;
    padding: 0 11px;
    border-radius: 9px;
    background: var(--exo-bg-subtle);
    border: 1px solid var(--exo-border-hairline);
    color: var(--exo-ink-secondary);
    font-size: 12px;
    font-weight: 540;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .home-recipient-pill:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .home-recipient-pill.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .home-send-btn {
    height: 34px;
    padding: 0 15px;
    border-radius: 10px;
    font-size: 13px;
  }
  .home-stage-pills {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .home-stage-pill {
    height: 29px;
    padding: 0 12px;
    border-radius: var(--exo-radius-pill);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    box-shadow: var(--exo-shadow-xs);
    font-size: 12px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
  }
  .home-stage-pill:hover {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
    transform: translateY(-1px);
  }
  .home-stage-pill.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
  }

  /* Recall Side Peek Drawer ("找回") */
  .recall-peek-tabs {
    display: flex;
    gap: 4px;
    padding-bottom: 10px;
    margin-bottom: 10px;
    border-bottom: 1px solid var(--exo-border-hairline);
  }
  .recall-peek-tab {
    height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    white-space: nowrap;
  }
  .recall-peek-tab:hover {
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-primary);
  }
  .recall-peek-tab.is-active {
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    font-weight: 600;
  }
  .recall-peek-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .recall-hint {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    line-height: 1.5;
  }
  .recall-card-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .recall-card-btn {
    width: 100%;
    text-align: left;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .recall-card-btn:hover {
    border-color: var(--exo-brand-accent);
    background: var(--exo-bg-surface-hover);
  }
  .recall-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    color: var(--exo-ink-primary);
  }
  .recall-card-sub {
    font-size: 12px;
    color: var(--exo-ink-secondary);
    line-height: 1.45;
  }
  .recall-panel {
    padding: 11px 12px;
    border-radius: 12px;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
  }
  .recall-panel.is-dashed {
    border-style: dashed;
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-subtle);
  }
  .recall-ext-slot {
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px dashed var(--exo-border-strong);
    background: var(--exo-bg-subtle);
    font-size: 12px;
    color: var(--exo-ink-secondary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .recall-empty {
    padding: 14px 12px;
    border-radius: 12px;
    background: var(--exo-bg-subtle);
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    line-height: 1.55;
  }

  /* Quiet folded settled thoughts so home stage stays crisp */
  .home-settled-thoughts {
    border: 1px solid var(--exo-border-hairline);
    border-radius: 12px;
    background: var(--exo-bg-surface);
    padding: 8px 12px;
  }
  .home-settled-summary {
    cursor: pointer;
    user-select: none;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 540;
    color: var(--exo-ink-secondary);
  }
  .home-settled-summary::-webkit-details-marker { display: none; }

  /* Swarm QA Fixes: Accessibility, Zero Duplicate Titles, Clean Shapes & Zero Card-in-Card */
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .ws-crumb-sep {
    color: var(--exo-ink-quaternary);
    font-size: 12px;
    user-select: none;
  }
  .ws-switcher-wrap.is-same-as-brand {
    display: none !important;
  }
  .exo-top-pill.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
  }
  .safety-stop-btn {
    border-color: var(--exo-alert-border);
    color: var(--exo-alert);
    background: var(--exo-alert-soft);
  }

  /* Left 60px Rail Geometric Shape Distinction: Groups=Bubble, Projects=Rounded Square, AI Hosts=Circle */
  .sidebar.is-rail .space-badge-glyph.is-group-glyph {
    width: 32px;
    height: 30px;
    border-radius: 10px 10px 10px 3px;
    font-size: 10.5px;
    letter-spacing: -0.02em;
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
    color: var(--exo-ink-primary);
  }
  .sidebar.is-rail .is-project-shape .space-badge-glyph {
    width: 32px;
    height: 32px;
    border-radius: 9px;
    font-size: 11px;
    letter-spacing: -0.02em;
  }
  .sidebar.is-rail .exo-avatar.sm {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    font-size: 11.5px;
  }
  /* Hide lone 6px status dot in 60px rail (device pill in topbar carries connection status cleanly) */
  .sidebar.is-rail .sidebar-footer-row {
    display: none !important;
  }

  /* Clean Project Cards (Zero flat top bar clipping, zero 12 duplicate buttons) */
  .ws-card.ws-card-clean {
    cursor: pointer;
    padding: 15px 16px;
    border-radius: 14px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    transition: border-color var(--exo-dur-fast) ease, box-shadow var(--exo-dur-fast) ease, transform var(--exo-dur-fast) ease;
  }
  .ws-card.ws-card-clean:hover {
    border-color: var(--exo-border-strong);
    box-shadow: var(--exo-shadow-sm);
    transform: translateY(-1px);
  }
  .ws-card.ws-card-clean.is-current {
    border-color: var(--exo-ok-border);
  }
  .ws-card.ws-card-clean.has-pending {
    border-color: var(--exo-amber-border);
  }
  .ws-card-foot-clean {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 6px;
  }
  .ws-card-quick-link {
    flex-shrink: 0;
  }

  /* Hero Composer Tail (Recipient ALWAYS glued next to Send button!) */
  .home-quick-tail {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }

  /* Unified Tools Modal: Single Concentric Focus Ring, <=2 Container Nesting, Neutral Secondary Buttons */
  .catalog-search-unified {
    border: 1px solid var(--exo-border-strong) !important;
    border-radius: 10px !important;
    padding: 0 10px !important;
    height: 36px;
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--exo-bg-surface);
  }
  .catalog-search-unified:focus-within {
    border-color: var(--exo-brand-accent) !important;
    box-shadow: 0 0 0 3px var(--exo-brand-accent-soft) !important;
  }
  .catalog-search-unified input,
  .catalog-search-unified input:focus,
  .catalog-search-unified input:focus-visible {
    outline: none !important;
    box-shadow: none !important;
    border: none !important;
    background: transparent !important;
  }
  .modal-close-hit {
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .modal-close-hit:hover {
    background: var(--exo-bg-subtle);
  }
  .catalog-group {
    border: none !important;
    border-top: 1px solid var(--exo-border-hairline) !important;
    border-radius: 0 !important;
    background: transparent !important;
    padding: 8px 0 4px !important;
    box-shadow: none !important;
  }
  .catalog-group:first-child {
    border-top: none !important;
    padding-top: 2px !important;
  }
  .catalog-group-body {
    padding: 8px 0 4px !important;
  }
  .catalog-item-card {
    cursor: pointer;
  }
  .catalog-item-card .btn-mini.is-pinned-subtle {
    color: var(--exo-ink-secondary);
    border-color: var(--exo-border-subtle);
    background: var(--exo-bg-subtle);
  }
  .catalog-modules-fold {
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--exo-border-hairline);
  }
  .catalog-secondary-summary {
    cursor: pointer;
    user-select: none;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 540;
    color: var(--exo-ink-secondary);
  }
  .catalog-secondary-summary::-webkit-details-marker { display: none; }
  .catalog-switch-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
    font-size: 12px;
    color: var(--exo-ink-secondary);
  }
  .catalog-switch-chip.is-on {
    border-color: var(--exo-border-strong);
    color: var(--exo-ink-primary);
  }
  .catalog-switch-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--exo-ink-quaternary);
  }
  .catalog-switch-chip.is-on .catalog-switch-dot {
    background: var(--exo-ok);
  }

  /* Recall Drawer: Visual Thumbnails + Clean Shadow + Never Covers Bottom Status Bar */
  .side-peek {
    box-shadow: var(--exo-peek-shadow);
    border-left: 1px solid var(--exo-border-subtle);
  }
  .recall-card-btn.is-with-thumb {
    flex-direction: row;
    align-items: center;
    gap: 11px;
  }
  .recall-thumb-wrap {
    width: 68px;
    height: 48px;
    border-radius: 8px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-subtle);
    overflow: hidden;
    flex-shrink: 0;
    display: grid;
    place-items: center;
  }
  .recall-thumb-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .recall-thumb-fallback {
    color: var(--exo-ink-tertiary);
    place-items: center;
  }
  .recall-card-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .recall-card-head strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .recall-foot-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    padding-top: 6px;
  }

  /* Readable footer contrast across both Light & Dark themes */
  .bottom-bar {
    background: var(--exo-bg-canvas);
    border-top-color: var(--exo-border-hairline);
    color: var(--exo-ink-tertiary);
  }

  /* 430px Narrow / Mobile Clean Two-Row Composer, Zero Overflow, Touch Targets */
  @media (max-width: 680px) {
    .exo-top-pill .kbd-cap { display: none; }
    .exo-top-pill,
    .catalog-trigger-btn.exo-top-pill { padding: 0 11px; height: 34px; font-size: 12.5px; }
    #topbarInspectorToggleBtn { display: none !important; }
    .narrow-nav-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      flex: 0 1 auto !important;
    }
    .narrow-view-select {
      padding: 0 26px 0 10px !important;
      height: 32px !important;
      width: auto !important;
      min-width: 84px;
      max-width: 144px !important;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2376736A' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 8px center;
      background-size: 12px 12px;
    }
    .host-status-btn {
      padding: 0 !important;
      width: 32px !important;
      height: 32px !important;
      min-width: 32px;
      border-radius: 999px !important;
      border: 1px solid var(--exo-border-hairline) !important;
      background: var(--exo-bg-surface) !important;
      justify-content: center;
    }
    .stage-container.home-stage-v4 { padding: 18px 14px 36px; gap: 18px; }
    .home-hero-title { font-size: 19px; }
    .home-hero-block .home-quick-row {
      display: grid;
      grid-template-columns: auto 1fr;
      grid-template-rows: auto auto;
      gap: 8px;
      align-items: center;
    }
    .home-hero-block .home-quick-input {
      grid-column: 1 / -1;
      grid-row: 1;
      width: 100%;
      height: 38px;
      padding: 0 6px;
    }
    .home-hero-block .composer-attach-btn {
      grid-column: 1;
      grid-row: 2;
      width: 38px;
      height: 38px;
    }
    .home-quick-tail {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
    }
    .home-recipient-pill {
      height: 36px;
      max-width: 185px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .home-send-btn {
      height: 38px;
      padding: 0 16px;
    }
    .home-stage-pills { gap: 8px; }
    .home-stage-pill { height: 36px; padding: 0 14px; }
  }

  /* ===== Engineering Track + Sequential/Parallel Wave Flow (Tasks & Plan) ===== */
  .tk-filter-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .tk-filter-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tk-view-switch {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 9px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-subtle);
    gap: 2px;
  }
  .tk-view-btn {
    height: 26px;
    padding: 0 10px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--exo-ink-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .tk-view-btn.is-active {
    background: var(--exo-bg-surface);
    color: var(--exo-ink-primary);
    box-shadow: var(--exo-shadow-xs);
    font-weight: 560;
  }
  .tk-track {
    border: 1px solid var(--exo-border-hairline);
    border-radius: 14px;
    background: var(--exo-bg-surface);
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .tk-track-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .tk-track-title-wrap {
    flex: 1 1 260px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .tk-track-title {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--exo-ink-primary);
    line-height: 1.35;
  }
  .tk-track-summary {
    font-size: 12px;
    color: var(--exo-ink-tertiary);
    line-height: 1.48;
  }
  .tk-track-head-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tk-track-badges {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .tk-track-bar {
    height: 4px;
    border-radius: 999px;
    background: var(--exo-bg-subtle);
    overflow: hidden;
  }
  .tk-track-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--exo-brand-accent);
    transition: width 220ms ease;
  }
  .tk-wave-flow {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tk-wave-step {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 10px;
  }
  .tk-wave-rail {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding-top: 6px;
  }
  .tk-wave-node {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 2px solid var(--exo-border-strong);
    background: var(--exo-bg-surface);
    flex-shrink: 0;
  }
  .tk-wave-step.is-done .tk-wave-node {
    border-color: var(--exo-ok);
    background: var(--exo-ok);
  }
  .tk-wave-step.is-active .tk-wave-node {
    border-color: var(--exo-amber);
    background: var(--exo-amber-soft);
    box-shadow: 0 0 0 3px var(--exo-amber-soft);
  }
  .tk-wave-line {
    width: 1.5px;
    flex: 1 1 auto;
    min-height: 18px;
    margin-top: 4px;
    background: var(--exo-border-hairline);
  }
  .tk-wave-content {
    padding-bottom: 14px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tk-wave-step:last-child .tk-wave-content {
    padding-bottom: 2px;
  }
  .tk-wave-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tk-wave-head-left {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .tk-wave-step-idx {
    font-size: 11px;
    font-weight: 600;
    color: var(--exo-ink-tertiary);
    background: var(--exo-bg-subtle);
    padding: 1px 7px;
    border-radius: 999px;
  }
  .tk-wave-title {
    font-size: 13px;
    font-weight: 580;
    color: var(--exo-ink-primary);
  }
  .tk-wave-state {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
  }
  .tk-wave-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: 10px;
  }
  .tk-wave-grid.is-single {
    grid-template-columns: minmax(0, 1fr);
  }
  .tk-wave-grid.is-quad {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .tk-item.is-flow-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 13px;
    border-radius: 11px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-canvas);
    transition: border-color 140ms ease, background-color 140ms ease;
  }
  .tk-item.is-flow-card:hover {
    border-color: var(--exo-border-strong);
    background: var(--exo-bg-surface);
  }
  .tk-item.is-flow-card .tk-item-head {
    align-items: flex-start;
  }
  .tk-item.is-flow-card .tk-item-title {
    font-size: 13px;
    line-height: 1.4;
  }
  .tk-item.is-flow-card .tk-item-actions {
    margin-top: auto;
    padding-top: 2px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .tk-flat-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tk-done-tracks-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .tk-done-tracks-label {
    font-size: 12px;
    font-weight: 540;
    color: var(--exo-ink-tertiary);
    padding: 2px 2px 0;
  }
  .tk-track-done {
    border: 1px solid var(--exo-border-hairline);
    border-radius: 11px;
    background: var(--exo-bg-surface);
    padding: 10px 14px;
  }
  .tk-track-done-summary {
    cursor: pointer;
    user-select: none;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .tk-track-done-summary::-webkit-details-marker { display: none; }
  .tk-track-done-left {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .tk-track-done-title {
    font-size: 13px;
    font-weight: 540;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tk-track-done-count {
    font-size: 11.5px;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  @media (max-width: 680px) {
    .tk-track { padding: 12px; }
    .tk-wave-grid { grid-template-columns: 1fr; }
  }

  /* ===== Explicit Rail Edge Expand / Collapse Button (Zero Guesswork Discoverability) ===== */
  #leftPaneResizer {
    position: relative;
    overflow: visible;
  }
  .sidebar-edge-toggle-btn {
    position: absolute;
    top: 22px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 36;
    width: 22px;
    height: 36px;
    padding: 0;
    border-radius: 999px;
    border: 1px solid var(--exo-border-subtle);
    background: var(--exo-bg-surface);
    color: var(--exo-ink-secondary);
    box-shadow: var(--exo-shadow-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    opacity: 0.96;
    transition: opacity 150ms ease, background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 150ms ease;
  }
  .sidebar-edge-toggle-btn:hover,
  .sidebar-edge-toggle-btn:focus-visible {
    opacity: 1;
    border-color: var(--exo-brand-accent);
    color: var(--exo-brand-accent);
    background: var(--exo-bg-surface);
    box-shadow: var(--exo-shadow-md);
  }
  .sidebar-edge-toggle-btn svg {
    transition: transform 180ms var(--exo-ease-out);
  }
  .sidebar-edge-toggle-btn.is-expanded {
    opacity: 0.45;
  }
  .sidebar-edge-toggle-btn.is-expanded svg {
    transform: rotate(180deg);
  }
  .sidebar:hover + #leftPaneResizer .sidebar-edge-toggle-btn.is-expanded,
  #leftPaneResizer:hover .sidebar-edge-toggle-btn.is-expanded,
  .sidebar-edge-toggle-btn.is-expanded:focus-visible {
    opacity: 1;
  }
  #leftPaneResizer.is-hidden .sidebar-edge-toggle-btn {
    display: none !important;
  }

  /* Customizable Left Sidebar Nav & Recipient Caret */
  .sidebar .nav-item.is-user-hidden {
    display: none !important;
  }
  .sidebar-global-nav-head {
    padding: 2px 6px 2px 8px;
  }
  #sidebarNavManageBtn {
    background: transparent;
    border: 1px solid transparent;
    color: var(--exo-ink-tertiary);
    font-weight: 500;
    height: 22px;
    padding: 0 7px;
  }
  #sidebarNavManageBtn:hover {
    background: var(--exo-bg-surface);
    border-color: var(--exo-border-hairline);
    color: var(--exo-ink-primary);
  }
  .sidebar-mgr-dup-tag {
    font-size: 10px;
    line-height: 1;
    padding: 2px 5px;
    border-radius: 999px;
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .home-recipient-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .home-recipient-caret {
    width: 12px;
    height: 12px;
    opacity: 0.65;
    flex-shrink: 0;
  }

  /* Project Topbar Quick Chat & Scoped Sessions Switcher */
  .space-proj-quick-nav {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding-left: 8px;
    padding-right: 8px;
    border-left: 1px solid var(--exo-border-hairline);
    border-right: 1px solid var(--exo-border-hairline);
  }
  .space-proj-quick-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 27px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--exo-ink-secondary);
    font-size: 12px;
    font-weight: 520;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
  }
  .space-proj-quick-btn:hover {
    background: var(--exo-bg-surface);
    border-color: var(--exo-border-hairline);
    color: var(--exo-ink-primary);
  }
  .space-proj-quick-btn.is-active {
    background: var(--exo-brand-accent-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
  }
  .space-proj-quick-btn em {
    font-style: normal;
    font-size: 11px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--exo-bg-subtle);
    color: var(--exo-ink-secondary);
  }
  .space-quick-caret {
    width: 11px;
    height: 11px;
    opacity: 0.65;
  }
  .proj-sess-popover {
    width: 360px !important;
    max-width: calc(100vw - 16px) !important;
  }
  .proj-sess-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 6px;
    border-radius: 9px;
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-surface);
  }
  .proj-sess-row:hover {
    border-color: var(--exo-border-strong);
  }
  .proj-sess-main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    border: none;
    background: transparent;
    padding: 0;
    text-align: left;
    cursor: pointer;
    color: inherit;
  }
  .proj-sess-meta {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .proj-sess-title-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .proj-sess-title {
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .proj-sess-sub {
    font-size: 11px;
    color: var(--exo-ink-tertiary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .proj-sess-others-fold {
    padding-top: 4px;
    border-top: 1px solid var(--exo-border-hairline);
  }

  /* ===== T-0093 W4 Fixes: QA-04 / QA-06 / QA-08 / QA-11 / QA-13 / QA-15 / QA-17 ===== */

  /* QA-08: Compact grouped thought models (natural wrap without clipping buttons or More toggle) */
  .home-quick-model-groups {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    overflow: visible;
  }
  .home-quick-model-more-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
  }
  .thought-model-more-btn {
    border-style: dashed;
    color: var(--exo-brand-accent-ink);
    background: var(--exo-bg-surface);
  }
  .home-quick-model-more-list {
    margin-top: 4px;
    padding: 8px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    max-height: 180px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .thought-host-group-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .thought-host-group-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--exo-ink-tertiary);
  }

  /* QA-04: Thought Topic Detail Drawer inside #sidePeek */
  .thought-peek-question {
    padding: 9px 11px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .thought-peek-conclusion {
    padding: 10px 12px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .thought-peek-conclusion.is-stale {
    background: var(--exo-amber-soft);
    border-color: var(--exo-amber-border);
  }
  .thought-peek-floors {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .thought-peek-floor {
    padding: 9px 11px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .thought-peek-floor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .thought-peek-floor-who {
    font-size: 12px;
    font-weight: 600;
    color: var(--exo-ink-primary);
  }
  .thought-peek-text {
    font-size: 12.5px;
    color: var(--exo-ink-secondary);
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .thought-peek-empty {
    font-size: 12.5px;
    color: var(--exo-ink-tertiary);
    padding: 6px 2px;
    line-height: 1.5;
  }

  /* QA-11: Flex column project sessions popover with fixed header/footer & bounded scroll body */
  #exoProjectSessionsPopover.proj-sess-popover {
    width: 360px !important;
    max-width: calc(100vw - 16px) !important;
    max-height: min(520px, calc(100vh - 24px));
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  #exoProjectSessionsPopover .proj-sess-head {
    flex-shrink: 0;
  }
  #exoProjectSessionsPopover .proj-sess-scroll-body {
    flex: 1 1 auto;
    min-height: 0;
    max-height: min(46vh, 340px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-right: 2px;
    overscroll-behavior: contain;
  }
  #exoProjectSessionsPopover .proj-sess-foot {
    flex-shrink: 0;
  }

  /* QA-06: Top space tabs bar anti-overlap & non-squishing add button */
  #spaceTabsBar.space-tabs-bar {
    overflow: hidden;
    gap: 6px;
  }
  #spaceTabsBar .space-tabs-badge,
  #spaceTabsBar .space-proj-quick-nav,
  #spaceTabsBar .space-tabs-right {
    flex: 0 0 auto;
    flex-shrink: 0;
  }
  #spaceTabsBar .space-tabs-scroll {
    flex: 1 1 0%;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scroll-behavior: smooth;
    padding-right: 4px;
  }
  #spaceTabsBar .space-tab-btn,
  #spaceTabsBar .space-live-tab,
  #spaceTabsBar #spaceTabsAddExtBtn,
  #spaceTabsBar .space-tab-add {
    flex: 0 0 auto;
    flex-shrink: 0;
    min-width: max-content;
  }
  #spaceTabsBar .space-tabs-right {
    background: var(--exo-bg-surface);
    padding-left: 6px;
    position: relative;
    z-index: 3;
  }

  /* QA-13 & QA-15: Generous bottom padding in sidebar scroll so last sessions never clip under footer */
  .sidebar .sidebar-scroll {
    padding-bottom: 36px;
    scroll-padding-bottom: 36px;
  }
  .sidebar.is-rail .sidebar-scroll {
    padding-bottom: 28px;
  }
  #sidebarSessionsBox {
    padding-bottom: 10px;
  }
  .sidebar-offline-hosts {
    padding-bottom: 8px;
  }

  /* QA-17: Long project name pill ellipsis inside live session header */
  .live-sess-head .live-sess-proj-pill {
    display: inline-block;
    max-width: 160px;
    height: 24px;
    line-height: 22px;
    padding: 0 9px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: middle;
    flex-shrink: 0;
  }

  /* QA-13: 640px / 520px / 480px narrow viewport polish (overrides cockpit-styles-live.mjs cleanly) */
  @media (max-width: 640px) {
    html,
    body,
    .cockpit-shell,
    .workspace-body,
    .main-stage {
      max-width: 100vw;
      overflow-x: hidden;
    }
    header.topbar .topbar-right #themeToggleBtn {
      display: inline-flex !important;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
    }
    .main-stage #spaceTabsBar.space-tabs-bar:not(.is-home-clean-hidden) {
      display: flex !important;
      height: 36px;
      min-height: 36px;
      padding: 3px 6px;
      gap: 4px;
    }
    .main-stage #spaceTabsBar .space-tabs-badge {
      display: none !important;
    }
    .main-stage #spaceTabsBar .space-proj-quick-nav {
      padding-left: 0;
      padding-right: 6px;
      border-left: none;
    }
    .main-stage #spaceTabsBar .space-proj-quick-btn {
      height: 26px;
      padding: 0 7px;
      font-size: 11.5px;
    }
    .main-stage #spaceTabsBar #toggleSplitViewBtn {
      display: none !important;
    }
    .main-stage #spaceTabsBar .space-tabs-right {
      display: none !important;
    }
    .main-stage #spaceTabsBar .space-tab {
      height: 26px;
      padding: 0 8px;
      font-size: 11.5px;
      gap: 4px;
    }
    .main-stage #spaceTabsBar .space-tab-add {
      height: 26px;
      padding: 0 7px;
      font-size: 11px;
    }
    .sidebar.mobile-open .sidebar-scroll {
      padding-bottom: 44px;
      scroll-padding-bottom: 44px;
    }
  }
  @media (max-width: 520px) {
    header.topbar .topbar-right #themeToggleBtn {
      display: inline-flex !important;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
    }
    header.topbar .exo-top-pill,
    header.topbar .catalog-trigger-btn.exo-top-pill {
      height: 28px;
      padding: 0 8px;
      font-size: 11.5px;
      gap: 4px;
    }
    header.topbar #cmdkKeycap {
      display: none !important;
    }
    header.topbar .narrow-view-select {
      max-width: 112px;
      font-size: 12px;
    }
    .live-sess-head .live-sess-proj-pill {
      display: none;
    }
  }
  @media (max-width: 480px) {
    header.topbar .topbar-left,
    header.topbar .topbar-right {
      gap: 3px;
    }
    header.topbar .exo-top-pill,
    header.topbar .catalog-trigger-btn.exo-top-pill {
      padding: 0 7px;
    }
    header.topbar .exo-top-pill svg {
      display: none !important;
    }
    header.topbar .narrow-view-select {
      max-width: 96px;
    }
  }
`;
}
