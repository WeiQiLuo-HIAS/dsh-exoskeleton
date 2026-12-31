/**
 * Live Stage, Attachments, Workflows & API Observer Stylesheet (`daemon/cockpit-styles-live.mjs`).
 *
 * Covers full-window drag-and-drop overlay, composer attachments, warm minimalist refinement,
 * multi-harness live stage, rich markdown/math, split view, 430px compact bar,
 * workflows stage, API Observer settings cards, and reduced-motion guards.
 */

export function renderCockpitLiveStyles() {
  return `  /* ==========================================================================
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
    width: 24px;
    height: 24px;
    min-width: 24px;
    min-height: 24px;
    border-radius: 5px;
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
    min-width: 24px;
    min-height: 24px;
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
  .session-sub-wrap:focus-within .session-sub-split-btn,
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
    padding: 4px 12px 12px;
    border-top: none;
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
    height: 32px;
    max-width: 144px;
    min-width: 82px;
    padding: 0 26px 0 10px;
    border-radius: var(--exo-radius-sm);
    border: 1px solid var(--exo-border-hairline);
    background-color: var(--exo-bg-surface);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2376736A' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 8px center;
    background-size: 12px 12px;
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
    gap: 6px;
    height: 27px;
    max-width: 186px;
    padding: 0 10px;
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
    min-height: 24px;
    height: 24px;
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
    min-height: 24px;
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 520;
    color: var(--exo-ink-secondary);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-hairline);
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out);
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
    min-height: 24px;
    height: 24px;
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
  .live-composer-sharing {
    max-height: min(112px, 20vh);
    overflow-y: auto;
    color: var(--exo-ink-secondary);
    font-size: 12px;
    line-height: 20px;
  }
  .live-composer-sharing > div {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 2px 0;
  }
  .live-composer-sharing span {
    min-width: 0;
    overflow-wrap: anywhere;
    padding: 2px 0;
  }
  .live-composer-sharing button {
    flex: none;
    white-space: nowrap;
    background: transparent;
    border: 0;
    color: var(--exo-brand-accent-ink);
    font: inherit;
    padding: 2px 4px;
    cursor: pointer;
  }
  .live-composer-sharing button::before {
    content: "·";
    color: var(--exo-ink-tertiary);
    margin-right: 6px;
  }
  .live-composer-sharing button:hover { text-decoration: underline; }
  .live-composer-sharing button[aria-disabled="true"] { color: var(--exo-ink-tertiary); cursor: wait; }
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
  .live-composer-input:focus-visible {
    outline-offset: -1px;
    border-radius: 6px;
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
    min-height: 24px;
    height: 24px;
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
    font-variant-numeric: tabular-nums;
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
    font-variant-numeric: tabular-nums;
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

  /* Ordered Visual Step Rail (Borderless surface contrast, prevents 3-level Carditis) */
  .wf-step-rail {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 9px 11px;
    border-radius: 10px;
    background: var(--exo-bg-canvas);
    border: none;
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
    font-variant-numeric: tabular-nums;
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
    font-variant-numeric: tabular-nums;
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
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
    gap: 4px;
    cursor: pointer;
    font-family: inherit;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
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
    min-height: 24px;
    border: 1px solid var(--exo-brand-accent);
    background: var(--exo-bg-surface);
    color: var(--exo-brand-accent);
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
  }
  .wf-gate-preview-pill:hover {
    background: var(--exo-brand-accent);
    color: #FFFFFF;
  }
  .wf-inline-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-height: 24px;
    padding: 2px 7px;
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
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out), color var(--exo-dur-fast) var(--exo-ease-out);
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
    background: var(--exo-bg-surface);
    border: none;
    border-left: 2.5px solid var(--exo-amber);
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
  .wf-wakeup-note {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
    font-size: 12px;
    line-height: 1.45;
    padding: 6px 10px;
    border-radius: 7px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    color: var(--exo-ink-secondary);
  }
  .wf-wakeup-note .status-dot {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
  }
  .wf-wakeup-note.is-ok {
    background: var(--exo-ok-soft);
    border-color: var(--exo-ok-border);
    color: var(--exo-ink-primary);
  }
  .wf-wakeup-note.is-ok .status-dot {
    background: var(--exo-ok);
    box-shadow: 0 0 0 2px var(--exo-ok-soft);
  }
  .wf-wakeup-note.is-warn {
    background: var(--exo-amber-soft);
    border-color: var(--exo-amber-border);
    color: var(--exo-ink-primary);
  }
  .wf-wakeup-text {
    flex: 1 1 auto;
    min-width: 0;
    word-break: break-word;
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
    border: none;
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
  .wf-def-head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    flex-wrap: wrap;
    justify-content: flex-end;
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
  .wf-branch-pill {
    display: inline-block;
    vertical-align: middle;
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
    border: 1px solid var(--exo-ok-border);
    max-width: min(300px, 100%);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  .wf-branch-diff-bar {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px 9px;
    border-radius: 8px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-hairline);
    border-left: 2.5px solid var(--exo-brand-accent);
  }
  .wf-branch-diff-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    flex: 0 0 auto;
  }
  .wf-branch-diff-chip {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: var(--exo-radius-pill);
    font-size: 11px;
    font-weight: 540;
    line-height: 1.4;
    background: var(--exo-brand-accent-soft);
    color: var(--exo-brand-accent-ink);
  }
  .wf-branch-note-text {
    font-size: 12px;
    line-height: 1.45;
    color: var(--exo-ink-secondary);
    word-break: break-word;
    flex: 0 0 auto;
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
  .wf-def-step-pill.is-branched {
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--exo-brand-accent-soft);
    border: 1px solid var(--exo-ok-border);
    color: var(--exo-brand-accent-ink);
    font-weight: 560;
  }
  .wf-def-step-pill.is-gate.is-branched {
    background: var(--exo-amber-soft);
    border-color: var(--exo-amber-border);
    color: var(--exo-amber);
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
  .wf-branch-form {
    padding: 10px 11px;
    border-radius: 9px;
    background: var(--exo-bg-canvas);
    border: 1px solid var(--exo-border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wf-branch-input {
    width: 100%;
    height: 31px;
    font-size: 12.5px;
    background: var(--exo-bg-surface);
    flex: 0 0 auto;
  }
  .wf-branch-step-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    flex: 0 0 auto;
  }
  .wf-branch-step-select {
    flex: 0 1 210px;
    min-width: 0;
    max-width: 100%;
    height: 31px;
    font-size: 12px;
    background: var(--exo-bg-surface);
  }
  .wf-branch-step-title {
    flex: 1 1 160px;
    min-width: 0;
    height: 31px;
    font-size: 12.5px;
    background: var(--exo-bg-surface);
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
    border: none;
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
  .api-obs-item-top {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 0 0 auto;
  }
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
    .wf-def-head-actions {
      width: 100%;
      justify-content: flex-start;
    }
    .wf-def-head-actions .btn-mini {
      flex: 1 1 auto;
    }
    .wf-branch-step-row {
      flex-direction: column;
      align-items: stretch;
    }
    .wf-branch-step-select,
    .wf-branch-step-title {
      flex: 0 0 auto;
      width: 100%;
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
    #themeToggleBtn,
    .safety-stop-btn {
      display: none !important;
    }
    .narrow-nav-wrap {
      display: inline-flex !important;
      flex: 0 1 auto !important;
    }
    .narrow-view-select {
      width: auto;
      max-width: 144px;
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

  .settings-advanced-fold {
    margin-top: 10px;
    border-radius: var(--exo-radius-md);
    border: 1px solid var(--exo-border-hairline);
    background: var(--exo-bg-subtle);
    padding: 9px 12px;
  }
  .settings-advanced-fold[open] {
    background: var(--exo-bg-canvas);
  }
  .settings-advanced-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    user-select: none;
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-secondary);
    list-style: none;
  }
  .settings-advanced-summary::-webkit-details-marker {
    display: none;
  }
  .settings-advanced-summary:hover {
    color: var(--exo-ink-primary);
  }
  .settings-advanced-summary-meta {
    font-size: 11px;
    font-weight: 450;
    color: var(--exo-ink-tertiary);
    flex-shrink: 0;
  }
  .settings-advanced-body {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* P0 Continuity Fixes: Clickable Progress Chips, Ticket Filter Bar, Review Actions, Smart Search & Vault Plugins */
  button.pill-chip-btn {
    min-width: 24px;
    min-height: 24px;
    height: 24px;
    border: 1px solid transparent;
    cursor: pointer;
    transition: border-color var(--exo-dur-fast) var(--exo-ease-out), background-color var(--exo-dur-fast) var(--exo-ease-out), transform var(--exo-dur-fast) var(--exo-ease-out);
  }
  button.pill-chip-btn:hover {
    border-color: var(--exo-border-strong);
    filter: brightness(0.97);
  }
  button.pill-chip-btn:focus-visible {
    outline: 2px solid var(--exo-brand-accent);
    outline-offset: 1px;
  }
  .tk-filter-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 2px;
  }
  .tk-filter-bar .filter-chip {
    min-height: 26px;
    height: 26px;
    padding: 0 10px;
    font-size: 11.5px;
  }
  .tk-item-actions {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .tk-item.is-highlighted {
    background: var(--exo-brand-accent-soft);
    box-shadow: inset 3px 0 0 var(--exo-brand-accent);
  }
  .mem-smart-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: var(--exo-radius-md);
    background: var(--exo-bg-surface);
    border: 1px solid var(--exo-border-subtle);
  }
  .mem-smart-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .mem-smart-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    gap: 8px;
  }
  .mem-smart-item {
    padding: 9px 11px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-bg-canvas);
    border: 1px solid transparent;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: background-color var(--exo-dur-fast) var(--exo-ease-out), box-shadow var(--exo-dur-fast) var(--exo-ease-out);
  }
  .mem-smart-item[data-open-mem-peek] {
    cursor: pointer;
  }
  .mem-smart-item[data-open-mem-peek]:hover {
    background: var(--exo-bg-surface-hover);
    box-shadow: inset 2px 0 0 var(--exo-brand-accent);
  }
  .mem-blind-banner {
    padding: 8px 12px;
    border-radius: var(--exo-radius-sm);
    background: var(--exo-amber-soft);
    color: var(--exo-amber);
    font-size: 12px;
    line-height: 1.5;
  }
  .vault-sub-head {
    font-size: 12.5px;
    font-weight: 560;
    color: var(--exo-ink-secondary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  @media (prefers-reduced-motion: reduce) {
    html {
      scroll-behavior: auto !important;
    }
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
    button:active:not(:disabled),
    .toast {
      transform: none !important;
    }
    .exo-avatar[data-state="active"]::after,
    .exo-avatar[data-state="stalled_auto_nudged"]::before,
    .exo-avatar[data-state="nudged"]::before,
    .session-sub-dot.is-busy,
    .live-thinking-dots span {
      animation: none !important;
    }
  }`;
}
