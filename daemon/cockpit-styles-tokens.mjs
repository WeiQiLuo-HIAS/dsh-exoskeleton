/**
 * Exoskeleton Design Tokens v3.0 (`daemon/cockpit-styles-tokens.mjs`).
 *
 * Light: 暖纸白 (#F8F7F4 / #FFFFFF / #F2F0EB)  |  Dark: 深墨夜 (#141513 / #1C1E1B / #232622)
 * Accent: 森林青 (#1E6B52 / #2C8C6D) — restrained strictly to core screen CTA.
 * Zero-CDN offline ready, 4px spacing grid, concentric radius (4/8/12/16), hairline borders.
 */

export function renderCockpitTokenStyles() {
  return `
  :root,
  html[data-theme="light"] {
    color-scheme: light;

    /* 1. Surface Elevation Ladder (暖纸白) */
    --exo-bg-shell: #F2F0EB;
    --exo-bg-canvas: #F8F7F4;
    --exo-bg-glass-room: #F5F3EE;
    --exo-bg-surface: #FFFFFF;
    --exo-bg-surface-hover: #F5F3EE;
    --exo-bg-surface-active: #ECEAE3;
    --exo-bg-subtle: #F2F0EB;
    --exo-bg-topbar: #F6F5F1;
    --exo-bg-elevated: rgba(255, 255, 255, 0.96);
    --exo-bg-code: #F2F0EB;
    --exo-bg-scrim: rgba(28, 27, 24, 0.28);

    /* 2. Warm Ink Hierarchy */
    --exo-ink-primary: #1C1B18;
    --exo-ink-secondary: #53514A;
    --exo-ink-tertiary: #76736A;
    --exo-ink-quaternary: #9B988F;
    --exo-ink-inverse: #FFFFFF;

    /* 3. Hairline Borders & Subtle Highlights */
    --exo-border-hairline: rgba(28, 27, 24, 0.09);
    --exo-border-subtle: rgba(28, 27, 24, 0.12);
    --exo-border-strong: rgba(28, 27, 24, 0.16);
    --exo-border-focus: rgba(30, 107, 82, 0.45);
    --exo-inset-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.85);

    /* 4. Restrained Forest Teal Primary Accent */
    --exo-action-primary-bg: #1E6B52;
    --exo-action-primary-hover: #175742;
    --exo-action-primary-ink: #FFFFFF;
    --exo-brand-accent: #1E6B52;
    --exo-brand-accent-hover: #175742;
    --exo-brand-accent-soft: rgba(30, 107, 82, 0.10);
    --exo-brand-accent-ink: #175742;
    --exo-brand-glow: rgba(30, 107, 82, 0.18);

    /* 5. Soft Semantic Status Palette */
    --exo-ok: #1E6B52;
    --exo-ok-soft: rgba(30, 107, 82, 0.10);
    --exo-ok-border: rgba(30, 107, 82, 0.24);
    --exo-amber: #B4690E;
    --exo-amber-soft: rgba(180, 105, 14, 0.10);
    --exo-amber-border: rgba(180, 105, 14, 0.26);
    --exo-alert: #C43E35;
    --exo-alert-soft: rgba(196, 62, 53, 0.09);
    --exo-alert-border: rgba(196, 62, 53, 0.24);
    --exo-idle: #8A867D;
    --exo-idle-soft: rgba(138, 134, 125, 0.10);

    /* 6. Multi-AI Low-Saturation Identity Palette */
    --exo-role-host: #43538C;
    --exo-role-host-soft: rgba(67, 83, 140, 0.09);
    --exo-role-host-border: rgba(67, 83, 140, 0.24);
    --exo-role-host-grad: linear-gradient(135deg, #4F619B 0%, #3A487A 100%);

    --exo-role-fast: #1D7B6E;
    --exo-role-fast-soft: rgba(29, 123, 110, 0.09);
    --exo-role-fast-border: rgba(29, 123, 110, 0.24);
    --exo-role-fast-grad: linear-gradient(135deg, #289385 0%, #16655A 100%);

    --exo-role-critic: #834794;
    --exo-role-critic-soft: rgba(131, 71, 148, 0.09);
    --exo-role-critic-border: rgba(131, 71, 148, 0.24);
    --exo-role-critic-grad: linear-gradient(135deg, #9B5AAD 0%, #6D377D 100%);

    --exo-role-mobile: #BD5F3E;
    --exo-role-mobile-soft: rgba(189, 95, 62, 0.09);
    --exo-role-mobile-border: rgba(189, 95, 62, 0.24);
    --exo-role-mobile-grad: linear-gradient(135deg, #D17352 0%, #A44C2D 100%);

    --exo-role-webai: #1E6B52;
    --exo-role-webai-soft: rgba(30, 107, 82, 0.10);
    --exo-role-webai-grad: linear-gradient(135deg, #298467 0%, #175742 100%);

    --exo-role-tool: #535C6A;
    --exo-role-tool-soft: rgba(83, 92, 106, 0.09);
    --exo-role-tool-border: rgba(83, 92, 106, 0.22);
    --exo-role-tool-grad: linear-gradient(135deg, #677284 0%, #464E5B 100%);

    --exo-role-master: #8F5234;
    --exo-role-master-bg: rgba(189, 95, 62, 0.06);
    --exo-role-master-border: rgba(189, 95, 62, 0.22);

    /* 6.5 Multi-Harness Live Session & Rich Reader Surfaces */
    --exo-bubble-user-bg: #EBF4F0;
    --exo-bubble-user-border: rgba(30, 107, 82, 0.16);
    --exo-bubble-user-ink: #17332A;
    --exo-relay-bg: #F3F1EC;
    --exo-relay-border: rgba(28, 27, 24, 0.10);
    --exo-relay-accent: #5A67B8;
    --exo-code-head-bg: #EAE7E0;
    --exo-table-head-bg: #F3F1EC;
    --exo-math-bg: rgba(28, 27, 24, 0.035);

    /* 7. Layered Soft Shadows */
    --exo-shadow-xs:
      0 1px 2px rgba(28, 27, 24, 0.03);
    --exo-shadow-sm:
      0 1px 2px rgba(28, 27, 24, 0.03),
      0 4px 12px -3px rgba(28, 27, 24, 0.045);
    --exo-shadow-md:
      0 2px 4px rgba(28, 27, 24, 0.04),
      0 10px 24px -6px rgba(28, 27, 24, 0.08);
    --exo-shadow-lg:
      0 4px 10px rgba(28, 27, 24, 0.05),
      0 18px 40px -10px rgba(28, 27, 24, 0.12);
    --exo-peek-shadow: -10px 0 28px -8px rgba(28, 27, 24, 0.08);

    /* 8. Concentric Geometry (4px Grid: 4 / 8 / 12 / 16) */
    --exo-blur-topbar: none;
    --exo-blur-overlay: blur(18px) saturate(150%);

    --exo-radius-xs: 4px;
    --exo-radius-sm: 8px;
    --exo-radius-md: 12px;
    --exo-radius-lg: 16px;
    --exo-radius-xl: 16px;
    --exo-radius-pill: 9999px;

    /* 9. Offline Native Font Stacks */
    --exo-font-sans:
      -apple-system, BlinkMacSystemFont, "SF Pro Text",
      "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI",
      "PingFang SC", "HarmonyOS Sans SC", "Hiragino Sans GB",
      "Microsoft YaHei UI", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif;
    --exo-font-display:
      -apple-system, BlinkMacSystemFont, "SF Pro Display",
      "Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI",
      "PingFang SC", "HarmonyOS Sans SC",
      "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
    --exo-font-mono:
      "SFMono-Regular", ui-monospace, "Cascadia Mono", "Cascadia Code",
      Consolas, "JetBrains Mono", Menlo, monospace;

    /* 10. Motion Curves */
    --exo-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
    --exo-ease-spring: cubic-bezier(0.16, 1, 0.3, 1);
    --exo-ease-gentle: cubic-bezier(0.4, 0, 0.2, 1);
    --exo-dur-fast: 140ms;
    --exo-dur-base: 190ms;
    --exo-dur-stage: 240ms;

    /* Semantic aliases */
    --bg: var(--exo-bg-canvas);
    --surface: var(--exo-bg-shell);
    --bg-soft: var(--exo-bg-subtle);
    --input-bg: var(--exo-bg-subtle);
    --hover-bg: var(--exo-bg-surface-hover);
    --text: var(--exo-ink-primary);
    --text-sub: var(--exo-ink-secondary);
    --text-muted: var(--exo-ink-tertiary);
    --border: var(--exo-border-subtle);
    --border-strong: var(--exo-border-strong);
    --green: var(--exo-ok);
    --green-line: var(--exo-ok);
    --green-text: var(--exo-ok);
    --green-soft: var(--exo-ok-soft);
    --amber: var(--exo-amber);
    --amber-text: var(--exo-amber);
    --amber-soft: var(--exo-amber-soft);
    --red: var(--exo-alert);
    --red-text: var(--exo-alert);
    --red-soft: var(--exo-alert-soft);
    --font-sans: var(--exo-font-sans);
    --font-mono: var(--exo-font-mono);

    /* Classic workbench compatibility tokens */
    --dsw-alias-bg-layer-1: #F2F0EB;
    --dsw-alias-bg-layer-2: #FFFFFF;
    --dsw-alias-bg-layer-3: #F8F7F4;
    --dsw-alias-label-primary: #1C1B18;
    --dsw-alias-label-secondary: #53514A;
    --dsw-alias-label-tertiary: #76736A;
    --dsw-alias-label-link: #1E6B52;
    --dsw-alias-border-l1: rgba(28, 27, 24, 0.09);
    --dsw-alias-border-l2: rgba(28, 27, 24, 0.16);
    --dsw-alias-state-success-primary: #1E6B52;
    --dsw-alias-state-warn-primary: #B4690E;
    --dsw-alias-state-idle-primary: #8A867D;
    --dsw-alias-state-done-primary: #834794;
    --dsw-specific-menu: rgba(255, 255, 255, 0.96);
    --dsw-radius-md: 12px;
    --dsw-elevation-panel: 0 6px 20px rgba(28, 27, 24, 0.08);
  }

  html[data-theme="dark"] {
    color-scheme: dark;

    /* 1. Surface Elevation Ladder (深墨夜 · WCAG AA 4.5:1 Calibrated) */
    --exo-bg-shell: #171916;
    --exo-bg-canvas: #121311;
    --exo-bg-glass-room: #181A17;
    --exo-bg-surface: #1E201D;
    --exo-bg-surface-hover: #262925;
    --exo-bg-surface-active: #2E322D;
    --exo-bg-subtle: #252824;
    --exo-bg-topbar: #171916;
    --exo-bg-elevated: rgba(30, 32, 29, 0.97);
    --exo-bg-code: #10110F;
    --exo-bg-scrim: rgba(4, 5, 4, 0.62);

    /* 2. Warm Ink Hierarchy (Dark · Meets AA >= 4.5:1 across all body/meta labels) */
    --exo-ink-primary: #F1EFEA;
    --exo-ink-secondary: #C0BDB5;
    --exo-ink-tertiary: #9E9B92;
    --exo-ink-quaternary: #87847C;
    --exo-ink-inverse: #121311;

    /* 3. Hairlines & Top Inset Highlight */
    --exo-border-hairline: rgba(240, 239, 234, 0.11);
    --exo-border-subtle: rgba(240, 239, 234, 0.16);
    --exo-border-strong: rgba(240, 239, 234, 0.22);
    --exo-border-focus: rgba(44, 140, 109, 0.56);
    --exo-inset-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.06);

    /* 4. Restrained Forest Teal Accent (Dark) */
    --exo-action-primary-bg: #2C8C6D;
    --exo-action-primary-hover: #35A07D;
    --exo-action-primary-ink: #FFFFFF;
    --exo-brand-accent: #2C8C6D;
    --exo-brand-accent-hover: #35A07D;
    --exo-brand-accent-soft: rgba(44, 140, 109, 0.18);
    --exo-brand-accent-ink: #7EE4CA;
    --exo-brand-glow: rgba(44, 140, 109, 0.26);

    /* 5. Soft Semantic Status Palette */
    --exo-ok: #66D1A2;
    --exo-ok-soft: rgba(102, 209, 162, 0.16);
    --exo-ok-border: rgba(102, 209, 162, 0.30);
    --exo-amber: #F0B866;
    --exo-amber-soft: rgba(240, 184, 102, 0.16);
    --exo-amber-border: rgba(240, 184, 102, 0.32);
    --exo-alert: #F28E84;
    --exo-alert-soft: rgba(242, 142, 132, 0.18);
    --exo-alert-border: rgba(242, 142, 132, 0.34);
    --exo-idle: #9A9C96;
    --exo-idle-soft: rgba(154, 156, 150, 0.16);

    /* 6. Multi-AI Identity Palette (Dark · Restrained 90/10 Harmony) */
    --exo-role-host: #8EA4C8;
    --exo-role-host-soft: rgba(142, 164, 200, 0.14);
    --exo-role-host-border: rgba(142, 164, 200, 0.28);
    --exo-role-host-grad: linear-gradient(135deg, #4B607D 0%, #34445B 100%);

    --exo-role-fast: #54C9B8;
    --exo-role-fast-soft: rgba(84, 201, 184, 0.12);
    --exo-role-fast-border: rgba(84, 201, 184, 0.27);
    --exo-role-fast-grad: linear-gradient(135deg, #3EB3A2 0%, #217A6E 100%);

    --exo-role-critic: #CB92DE;
    --exo-role-critic-soft: rgba(203, 146, 222, 0.12);
    --exo-role-critic-border: rgba(203, 146, 222, 0.27);
    --exo-role-critic-grad: linear-gradient(135deg, #B477C8 0%, #7B468E 100%);

    --exo-role-mobile: #EC9374;
    --exo-role-mobile-soft: rgba(236, 147, 116, 0.12);
    --exo-role-mobile-border: rgba(236, 147, 116, 0.27);
    --exo-role-mobile-grad: linear-gradient(135deg, #DE7E5D 0%, #A64F33 100%);

    --exo-role-webai: #68D3B8;
    --exo-role-webai-soft: rgba(44, 140, 109, 0.16);
    --exo-role-webai-grad: linear-gradient(135deg, #35A07D 0%, #1E6B52 100%);

    --exo-role-tool: #9BA5B6;
    --exo-role-tool-soft: rgba(155, 165, 182, 0.12);
    --exo-role-tool-border: rgba(155, 165, 182, 0.24);
    --exo-role-tool-grad: linear-gradient(135deg, #758094 0%, #4A5363 100%);

    --exo-role-master: #E49A7B;
    --exo-role-master-bg: rgba(224, 134, 102, 0.085);
    --exo-role-master-border: rgba(224, 134, 102, 0.26);

    /* 6.5 Multi-Harness Live Session & Rich Reader Surfaces (Dark) */
    --exo-bubble-user-bg: rgba(44, 140, 109, 0.16);
    --exo-bubble-user-border: rgba(89, 196, 150, 0.24);
    --exo-bubble-user-ink: #EAF4EF;
    --exo-relay-bg: #1F221E;
    --exo-relay-border: rgba(240, 239, 234, 0.11);
    --exo-relay-accent: #8C98FF;
    --exo-code-head-bg: #1B1D19;
    --exo-table-head-bg: #20231F;
    --exo-math-bg: rgba(240, 239, 234, 0.045);

    /* 7. Dark Composite Shadows */
    --exo-shadow-xs:
      inset 0 1px 0 rgba(255, 255, 255, 0.04),
      0 1px 2px rgba(0, 0, 0, 0.30);
    --exo-shadow-sm:
      inset 0 1px 0 rgba(255, 255, 255, 0.05),
      0 4px 12px -2px rgba(0, 0, 0, 0.44);
    --exo-shadow-md:
      inset 0 1px 0 rgba(255, 255, 255, 0.06),
      0 10px 24px -4px rgba(0, 0, 0, 0.52);
    --exo-shadow-lg:
      inset 0 1px 0 rgba(255, 255, 255, 0.08),
      0 18px 40px -8px rgba(0, 0, 0, 0.64);
    --exo-peek-shadow: -12px 0 36px -8px rgba(0, 0, 0, 0.52);

    --exo-blur-topbar: none;
    --exo-blur-overlay: blur(20px) saturate(165%);

    --dsw-alias-bg-layer-1: #181A17;
    --dsw-alias-bg-layer-2: #1C1E1B;
    --dsw-alias-bg-layer-3: #232622;
    --dsw-alias-label-primary: #ECEAE4;
    --dsw-alias-label-secondary: #A6A39B;
    --dsw-alias-label-tertiary: #7F7D76;
    --dsw-alias-label-link: #72DEC4;
    --dsw-alias-border-l1: rgba(240, 239, 234, 0.10);
    --dsw-alias-border-l2: rgba(240, 239, 234, 0.18);
    --dsw-alias-state-success-primary: #59C496;
    --dsw-alias-state-warn-primary: #E8AB54;
    --dsw-alias-state-idle-primary: #8E908A;
    --dsw-alias-state-done-primary: #CB92DE;
    --dsw-specific-menu: rgba(28, 30, 27, 0.96);
    --dsw-elevation-panel: 0 8px 24px rgba(0, 0, 0, 0.44);
  }
`;
}
