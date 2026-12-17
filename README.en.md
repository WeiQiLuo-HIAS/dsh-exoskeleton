# DSH Exoskeleton Workbench (dsh-exoskeleton)

Live interactive demo (no install needed): [https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [简体中文](README.md) · English · [1-Minute Setup](#1-1-minute-setup--getting-started) · [FAQ](#3-faq)

DSH Exoskeleton Workbench is a free, open-source local AI collaboration hub that runs both as a native plugin for desktop [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) and as a standalone single-instance local hub shared across desktop AI apps. Inside DSH, it stays completely invisible (zero pixels) during normal chat and gently opens in the right sidebar whenever a preview or confirmation arrives; starting with `v0.5.0`, it also ships an official Antigravity plugin shell and a self-adapter guide so other desktop AI apps can connect straight to the same local library, preview bench, and ShellMind phone companion without going through DSH.

> New to GitHub? You can install it in one minute. Copy the sentence below and send it to your desktop DeepSeek Harness (DSH) or desktop AI assistant—it will install the plugin and walk you through using it.

```text
Install https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton as a plugin in my desktop DeepSeek Harness (DSH), verify that it is enabled, and explain in plain language how to open the right sidebar and start using it.
```

You can also install from the DSH interface: open **Plugins → Add Plugin** in the left sidebar, paste `https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton`, and click **Install**. Need DSH first? Download the desktop app from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (Windows / macOS / Linux; the mobile DeepSeek App does not support plugins).

![DSH Exoskeleton Workbench UI Preview](docs/assets/preview.png)

*UI preview: chat on the left while the right sidebar shows your plan, task board, local library, preview bench, and live collaboration status.*

---

## 1. 1-Minute Setup & Getting Started

Once installed, there are no commands to memorize—just talk naturally:

1. Pick your models (optional): open **Settings → 外骨骼工作台 (Exoskeleton Workbench)** in DSH to assign your preferred models for planning, execution, and review, and optionally turn on off-peak queuing for heavy batch work.
2. Describe your task in plain language:
   - Small fixes: "Clean up CSV export encoding for Excel and double-check the result before handing it back."
   - Bigger projects: "Build a data report page with trend charts—show me a preview on the right first, and after I approve, split the work across parallel workers and verify the final output."
3. Not sure how something works? Just ask the AI in chat. The plugin ships with a built-in plain-language user guide, so the AI can explain any feature step by step or handle the setup for you.

---

## 2. What It Helps You Do

1. Invisible during normal chat, auto-opens when outputs are ready  
   On newer DSH builds, the workbench takes zero screen space while you chat normally; an entry card sits quietly on the empty right-sidebar guide page, and your first open shows a one-time welcome card with three quick actions (dismiss once and it stays out of the way). As soon as a task produces a preview or needs your confirmation, the right sidebar opens automatically—with a single-line status bar above the input box for quick expand/collapse—without blocking your conversation. On older DSH versions, it automatically falls back to a bottom-right drawer.

2. My Library (local folders, zero repeated explanations)  
   Mount local folders containing project reference cards, working notes, writing guidelines, or template examples in one click. The AI keeps only a lightweight directory card in memory during normal chat, then reads the full document on demand when a matching task comes up.

3. Multi-format preview & feedback bench  
   Beyond live web pages, the right sidebar renders image galleries, page-by-page document renders, markdown drafts, and structured tables—with version switching and side-by-side comparison. Click to approve when it looks right, or type a quick revision note on any item to send feedback straight back to the chat.

4. Two-way phone & desktop pairing  
   Pair with the open-source Android app [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) or scan a temporary QR code directly from your phone browser:
   - On the same Wi-Fi or phone hotspot, either device can discover the other and finish pairing with a single **Allow** tap (symmetric 6-digit temporary codes are also available as a fallback, with automatic reconnect across network changes).
   - Check desktop progress while away, handle approval prompts, submit urgent tasks, or snap a photo on your phone and send it straight into the desktop preview bench for the AI to work on.

5. One local hub, shared across desktop AI apps  
   Starting with `v0.5.0`, the exoskeleton core runs as a standalone single-instance local hub instead of being tied to one host app:
   - In **DSH**, you keep the native right sidebar, zero-pixel input dock, and safety guards while automatically coordinating with the local hub;
   - In **Antigravity**, install the bundled thin plugin shell to open the side pane, search your local library, view previews, and drive ShellMind directly without launching DSH;
   - For Cursor, Claude Code, or any other desktop AI tool, hand it the [Self-Adapter Kit](shells/ADAPTER_KIT.md) so it can connect to the same local hub and phone companion step by step.

6. Reliable handling for long-running work  
   - Small-batch saving: multi-file or multi-page tasks automatically break into small batches, saving and checking each batch on disk so interrupted runs resume cleanly from the next batch.
   - Real activity monitoring: tracks live output and background job activity rather than killing slow jobs on arbitrary timers; if a worker goes quiet, a gentle notice lets you recycle the slot while preserving all edited files on disk.
   - Polite desktop handoff: when the AI helps operate desktop apps, it defaults to polite yield mode—touch your mouse or keyboard and it pauses immediately; when you step away, toggle **Unattended** mode so it can continue uninterrupted.
   - Off-peak savings & fresh-session handoff: hold heavy batch work for off-peak hours while letting urgent tasks cut in anytime, and spin up a clean new planning session whenever a long chat slows down without losing saved plans or progress.

7. No manual to memorize  
   Every module can be toggled on or off independently. Whenever you want to know how a feature works, just ask the AI directly in chat.

---

## 3. FAQ

- **Q: Why do I only see text and folders when opening GitHub on my phone?**  
  **A:** GitHub hosts source files and documentation rather than the running interface. Open the [Live Interactive Demo](https://weiqiluo-hias.github.io/dsh-exoskeleton/) to click through the UI in any desktop or mobile browser.

- **Q: Can I install this inside the official mobile DeepSeek App or web chat?**  
  **A:** No. Mobile apps and public web chat do not support desktop plugins or local folder access. Install it inside desktop DeepSeek Harness (DSH).

- **Q: How do I use my phone once it is running on my computer?**  
  **A:** Open **Mobile Remote** in the workbench to scan a 2-minute QR code from your phone browser, or pair with the open-source Android companion [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) to check progress, send photos, submit urgent tasks, and handle confirmations on the go.

- **Q: Which AI should I send the 1-minute install sentence to?**  
  **A:** Send it to desktop DeepSeek Harness (DSH) or a desktop AI tool that can access your computer (such as Claude Code, Antigravity, or Codex), not a mobile chat app.

- **Q: Does this replace Claude Code, Antigravity, or Codex?**  
  **A:** No—they work together. The exoskeleton runs as a neutral local hub: you can use it inside DSH for planning and parallel delegation, install the official Antigravity plugin shell to reach the same local library, preview bench, and ShellMind phone companion directly, or share the [Self-Adapter Kit](shells/ADAPTER_KIT.md) with other desktop AI tools to connect them too.

---

## 4. Developer Guide, Architecture & References

*The collapsible sections below are for developers, CLI users, and extension authors—everyday users can skip them.*

<details>
<summary>1. Repository Layout, CLI Install, Verification & Engineering Docs</summary>

```text
dsh-exoskeleton/                 # package / DSH plugin ID: dsh-exoskeleton
├── daemon/                      # Standalone single-instance local hub, atomic lock launcher & offline web console
├── shells/                      # Multi-host thin adapter shells
│   ├── antigravity/             # Official Antigravity native plugin shell (MCP App + zero-dep bridge)
│   ├── dsh/                     # DSH L1 native bridge (non-intrusive probe & 6 host capability grants)
│   └── ADAPTER_KIT.md           # Self-adapter kit (L1/L2/L3 protocol) for any desktop AI host
├── loader/                      # Static proxy shell, workspace pool, host event bridge & hot-swap
├── core/                        # Thin chassis (5 contracts, timeline, stream liveness & E2E tests)
├── parts/                       # 16 zero-coupling standalone parts (<= 350 LOC each)
├── examples/parts/              # Single-file drop-ins (mobile-companion.mjs, desktop-cua-guard.mjs)
├── client/index.js              # Prebuilt DSH overlay & native right-sidebar client bundle
├── dist/                        # Prebuilt kernel releases, contracts & boot.py
├── docs/demo/                   # GitHub Pages interactive demo & offline React vendor assets
├── docs/knowledge_base/         # Open-source engineering & design philosophy notes
├── docs/assets/                 # Capability asset card & UI preview image
└── scripts/                     # esbuild pipeline, check:parts, curate-showcase, wb.mjs doctor
```

- Run the standalone local hub directly (single-instance loopback service + zero-CDN browser console):
  ```bash
  npm run daemon
  ```
- Run isolated integration tests for the Antigravity shell plugin:
  ```bash
  node shells/antigravity/test/mcp-server.test.mjs
  ```
- DSH Web / CLI install *(the `desktop` profile is managed exclusively by the Electron app—do not run `dsh plugin --profile desktop` in a terminal)*:
  ```bash
  dsh plugin --profile web add github:WeiQiLuo-HIAS/dsh-exoskeleton
  # Or clone locally first:
  git clone https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton.git
  dsh plugin --profile web add /ABS/PATH/TO/dsh-exoskeleton
  ```
- Local build, tests & host seam checks (Node.js >= 24):
  ```bash
  npm install
  npm run verify                 # tsc --noEmit + check:parts + vitest run + esbuild bundle
  node scripts/wb.mjs doctor     # 14 host seam checks across 7 DSH integration points (--json supported)
  node scripts/curate-showcase.mjs --dry-run
  ```
- Engineering documentation:
  - Multi-host self-adapter kit: [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)
  - Engineering & design philosophy knowledge base: [`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md)
  - Capability asset card: [`docs/assets/00_外骨骼与DSH能力资产卡.md`](docs/assets/00_外骨骼与DSH能力资产卡.md)
  - Evolution roadmap: [`docs/roadmap-v2.md`](docs/roadmap-v2.md)
  - Host seams & recovery SOP: [`docs/HOST-SEAMS.md`](docs/HOST-SEAMS.md)
  - Architecture blueprint & release notes: [`docs/blueprint.md`](docs/blueprint.md) · [`CHANGELOG.md`](CHANGELOG.md)

</details>

<details>
<summary>2. Architecture Principles, Dual-Layer Hot-Swap & 16 Zero-Coupling Parts</summary>

1. Disk-backed state: plans, pending decisions, 4-column tickets, batch checkpoints, and timelines persist as plain files under `.workbench/`, enabling `reuseFrom` slot reuse, `skipQa` fast-track tasks, and clean coordinator handoff.
2. Separation of preview, plan, and board: same-origin `/preview` supports web pages, image galleries, rendered document pages, markdown, and tables with side-by-side comparison; locked plans assemble worker packets mechanically.
3. Role isolation: `tools.restrict` and unbypassable `tools.deny` red lines separate planning, editing, and independent verification.
4. Real liveness tracking & small-batch recovery: subscribes to host `agent/assistant-stream` and `ctx.jobs.events` for zero-polling activity tracking instead of arbitrary timeouts; multi-item tickets support per-batch disk checkpoints.
5. Three-track local library & prompt cache safety: `knowledge-vault` pairs long/short-term memory with local folder mounts (asset cards, knowledge packs, exemplars), injecting only a minimal directory card at startup and reading full files on demand.
6. Modular hot-swap: static `loader/index.js` + stateless `dist/releases/v*/kernel.mjs` (200ms rollback) + CSP-safe `client/index.js` reload, integrating with DSH `0.3.0-rc.2` native right sidebar while falling back gracefully on older hosts.

| Part ID | Responsibility | Part ID | Responsibility |
|---|---|---|---|
| `worktree-isolation` | Git worktree / shadow-dir / shared isolation + safe merge | `dropin-parts` | Hot-loads single-file drop-ins from `.workbench/parts/` |
| `python-runtime` | Persistent session/worktree Python + inline image inspection | `execution-guard` | Kill approval gate, QA source firewall, pre-write syntax check |
| `knowledge-vault` | Plain-text memory, Node 24 SQLite FTS5 & 3-track folder mounts | `overlay-drawer` | Dock layout allocator, pin control & HTTP bridge |
| `temporal-pulse` | Cursor-based `<sync-pulse>` deltas (0 bytes when idle) | `virtual-cursors` | Native right sidebar host, fallback dock, team graph & cursors |
| `role-confinement` | Inheritable role tree, `tools.restrict` & dynamic grants | `external-router` | Generic ACP JSON-RPC 2.0 over stdio model router |
| `blueprint-board` | 3-axis plan, scratchpad, multi-format `/preview` & batch tickets | `client-bridge` | Doorbell `SKILL.md`, technical manual & plain-language user guide |
| `blackbox-qa` | Independent `wb_review`, slip audit & merge-after-verify | `host-reloader` | 0.1s kernel/client hot-swap & Windows silent restart |
| `session-orchestrator` | Session binding, concurrency cap, liveness watch & slot recycle | `remote-commander` | Remote gateway, mobile web UI & `wb_remote` |

Full part metadata lives in [`parts-manifest.json`](parts-manifest.json).

</details>

<details>
<summary>3. External Protocols, Drop-In Extensions & RoleToolGrant</summary>

- External models & clients: configure API-key or compatible gateway models directly in DSH **Settings → Models**; `external-router` focuses on local subscription `acp --stdio` CLIs; external clients can also connect via `wb_bridge` or `node scripts/wb.mjs`.
- Self-describing remote HTTP & MCP: exposes `GET /remote/state?sinceSeq=<n>`, `POST /remote/command`, `POST /remote/ui-ticket` (2-minute one-time QR ticket exchanged for a same-origin `HttpOnly` cookie with CSRF protection), `GET /remote/skill.md`, `POST /remote/mcp` (Streamable HTTP JSON-RPC 2.0), and `GET /api/workbench-v2/remote/ui`.
- Wireless companion drop-in ([`examples/parts/mobile-companion.mjs`](examples/parts/mobile-companion.mjs)): shared `:8952` LAN hub (auto-fallback on port conflict), dedicated ledger `~/.dsh/workbench-v2/mobile-companion.json` with multi-instance anti-hijack ownership, symmetric 1-tap approval pairing and 6-digit timed codes, LAN/hotspot/mDNS/UDP discovery & reverse relay, `wb_mobile`, and `worker.errand`.
- Desktop polite-yield drop-in ([`examples/parts/desktop-cua-guard.mjs`](examples/parts/desktop-cua-guard.mjs)): hooks into DSH `cua/operation-submit` and `cua-activity` events, providing `polite` / `paused` / `unattended` modes, `wb_cua_guard`, and `/cua-guard` routes with zero residue when removed and zero weakening of `execution-guard` red lines.
- Generic `RoleToolGrant` extensions: drop a single `.mjs`/`.ts`/`.py` file into `.workbench/parts/` or `~/.dsh/workbench-v2/parts/` declaring `roleToolGrants` (exact tool names or prefix `*`) to wire custom tools into role confinement and `/preview` (`tools.deny` remains unbypassable).

</details>

---

## Credits

- DeepSeek Harness (DSH) — Plugin host architecture and native host capabilities.
- [2youg1/sprawling-agents](https://github.com/2youg1/sprawling-agents) — Persistent compute environment, append-only ledger patterns, and plain-text memory ideas.
- [mashanglinyu/luanyujia-workbench](https://github.com/mashanglinyu/luanyujia-workbench) — Modular *"Everything is a Part"* philosophy and shell/hot-reload separation.
- Sakana AI · Continuous Thought Machines (CTM) — Inspiration for temporal synchronization across collaborating agents.

## License

MIT
