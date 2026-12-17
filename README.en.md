# DSH Exoskeleton Workbench (dsh-exoskeleton)

Live interactive demo (no install needed): [https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [简体中文](README.md) · English · [1-Minute Setup](#1-1-minute-setup--getting-started) · [FAQ](#3-faq)

DSH Exoskeleton Workbench is a free, open-source local AI collaboration hub with a standalone desktop cockpit and native plugin shells for desktop [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) and Antigravity, letting your desktop AI apps share one local memory folder, reference library, preview bench, and [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) phone companion. **Not sure how to use something? Just ask the AI directly in chat**—it will walk you through every step in plain language or handle it for you.

> New to GitHub? You can install it in one minute. Copy the sentence below and send it to your desktop DeepSeek Harness (DSH) or desktop AI assistant—it will install the plugin and walk you through using it.

```text
Install https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton as a plugin in my desktop DeepSeek Harness (DSH), verify that it is enabled, and explain in plain language how to open the right sidebar and start using it.
```

You can also install from the DSH interface: open **Plugins → Add Plugin** in the left sidebar, paste `https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton`, and click **Install**. Need DSH first? Download the desktop app from [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (Windows / macOS / Linux; the mobile DeepSeek App does not support plugins).

![DSH Exoskeleton Workbench UI Preview](docs/assets/preview.png)

*UI preview: chat on the left while the right sidebar shows your plan, task board, local memory & library, preview bench, and live collaboration status.*

---

## 1. 1-Minute Setup & Getting Started

Once installed, there are no commands or jargon to memorize—just talk naturally:

1. Pick your models (optional): open **Settings → 外骨骼工作台 (Exoskeleton Workbench)** in DSH to assign your preferred models for planning, execution, and review, and optionally turn on off-peak queuing for heavy batch work. Or open the standalone desktop cockpit and follow the 3-step onboarding guide to connect your installed desktop AI tools and phone.
2. Describe what you need in plain language:
   - Save long-term preferences: "Remember my working style: give conclusions and next steps first, and keep clean version snapshots before editing files."
   - Small fixes: "Clean up CSV export encoding for Excel and double-check the result before handing it back."
   - Bigger projects: "Build a data report page with trend charts—show me a preview on the right first, and after I approve, split the work across parallel workers and verify the final output."
3. Stuck on anything? Just ask the AI in chat. The workbench ships with a built-in plain-language user guide, so the AI can explain how to view or archive memories, mount local folders, pair your phone, or set up remote access step by step.

---

## 2. What It Helps You Do

1. Local plain-text memory & millisecond exact search (Exocortex)  
   Your personal preferences, writing guidelines, project knowledge, and reference notes live in one clean plain-text folder on your own computer, shared across every connected AI app so you never have to re-explain your background when switching tools.
   - **Pure local, no heavy model downloads**: three-track non-vector local search finds exact lines in milliseconds without downloading embedding model weights or needing a GPU. Only lightweight directory cards stay in context until full lines are needed.
   - **Approval-first & reversible**: important long-term memories can require your confirmation before being written; open the Memory Cabinet anytime to search in everyday words, mark outdated notes as stale/archived, or roll back unwanted changes.

2. Clean standalone desktop cockpit  
   In addition to running inside DSH and Antigravity, the hub includes its own lightweight desktop cockpit that works independently of any single chat app:
   - **Distraction-free layout & 3-step onboarding**: starts with a clean workspace and a narrow sidebar, auto-detecting local AI apps and paired devices in 3 quick steps without manual configuration.
   - **Real status & latency monitoring**: the on-demand right panel displays live link latency, action heartbeats, running status, and timestamped events so you can tell at a glance whether a task is making progress.
   - **Review & safe undo**: preview generated pages, charts, and phone captures side by side, approve or leave revision notes, inspect recent version snapshots, and undo changes safely in one click.

3. Two-way memory sync with ShellMind 4.0 + zero-server remote relay  
   Pair with the open-source Android app [ShellMind 4.0](https://github.com/WeiQiLuo-HIAS/ShellMind) or scan a temporary QR code directly from your phone browser:
   - **Direct two-way sync at home**: on the same Wi-Fi, phone hotspot, or USB connection, tap **Allow** (or use a 6-digit temporary code) to pair. Check desktop progress, send photos straight to the preview bench, and **sync memory cards both ways**—desktop preferences travel with you on your phone, and quick mobile notes merge back when you return.
   - **Zero-server remote callback on 4G/5G**: away from home without buying a cloud server or setting up tunnels? Follow the [Zero-Server Remote Relay Guide](shells/REMOTE_RELAY_KIT.md) to reuse your AI tool's official remote web page, allowing your home desktop AI to safely call back to your pocket phone via a strict local read-only allowlist (sensitive actions are always blocked locally and handed back to you).

4. Invisible during normal chat in DSH, auto-opens when outputs are ready  
   On newer DSH builds, the workbench takes zero screen space while you chat normally; an entry card sits quietly on the empty right-sidebar guide page, and your first open shows a one-time welcome card with three quick actions. As soon as a task produces a preview or needs your confirmation, the right sidebar opens automatically—with a single-line status bar above the input box for quick expand/collapse—without blocking your conversation. On older DSH versions, it automatically falls back to a bottom-right drawer.

5. My Library & multi-format preview bench  
   - **My Library**: mount local folders containing project reference cards, working notes, writing guidelines, or template examples in one click so the AI reads full documents on demand.
   - **Multi-format preview bench**: inspect live web pages, image galleries, page-by-page document renders, markdown drafts, and structured tables—with version switching, side-by-side comparison, one-click approval, and inline revision notes.

6. One local hub, shared across desktop AI apps  
   The exoskeleton core runs as a neutral single-instance local hub instead of being tied to one host app:
   - In **DSH**, you keep the native right sidebar, zero-pixel input dock, and safety guards while automatically coordinating with the local hub;
   - In **Antigravity**, install the bundled thin plugin shell to open the side pane, search your local Exocortex memory & library, view previews, and drive ShellMind directly without launching DSH;
   - For Cursor, Claude Code, or any other desktop AI tool, hand it the [Self-Adapter Kit](shells/ADAPTER_KIT.md) so it can connect to the same local hub, memory, and phone companion step by step.

7. Reliable handling for long-running work  
   - **Small-batch saving**: multi-file or multi-page tasks break into small batches, saving and checking each batch on disk so interrupted runs resume cleanly.
   - **Real activity monitoring**: tracks live output and background job activity rather than killing slow jobs on arbitrary timers; recycle a stuck slot anytime while keeping all edited files intact.
   - **Polite desktop handoff**: defaults to polite yield mode when operating desktop apps—touch your mouse or keyboard and it pauses immediately; toggle **Unattended** mode when stepping away.
   - **Off-peak savings & fresh-session handoff**: queue heavy batch work for off-peak hours while letting urgent tasks cut in anytime, and spin up a fresh coordinator session whenever a long chat slows down without losing plans, progress, or memory.

---

## 3. FAQ

- **Q: Why do I only see text and folders when opening GitHub on my phone?**  
  **A:** GitHub hosts source files and documentation rather than the running interface. Open the [Live Interactive Demo](https://weiqiluo-hias.github.io/dsh-exoskeleton/) to click through the UI in any desktop or mobile browser.

- **Q: Does local memory require downloading extra embedding models, a GPU, or a cloud account?**  
  **A:** No. All memories are stored as plain text on your own computer and searched locally in milliseconds with zero extra model downloads and zero cloud lock-in. You can back them up to any sync folder or private repository you choose.

- **Q: Can I install this inside the official mobile DeepSeek App or web chat?**  
  **A:** No. Mobile apps and public web chat do not support desktop plugins or local folder access. Install it inside desktop DeepSeek Harness (DSH) or run the standalone desktop cockpit on your computer.

- **Q: How does phone pairing work at home vs. away on cellular data?**  
  **A:** At home on the same Wi-Fi or hotspot, pair with [ShellMind 4.0](https://github.com/WeiQiLuo-HIAS/ShellMind) with a single **Allow** tap or 6-digit code (or scan a 2-minute QR code in your mobile browser) to monitor work, send photos, and sync memory cards both ways. On 4G/5G away from home, follow the [Zero-Server Remote Relay Guide](shells/REMOTE_RELAY_KIT.md) to connect via your AI tool's official remote web page without renting a server.

- **Q: Which AI should I send the 1-minute install sentence to?**  
  **A:** Send it to desktop DeepSeek Harness (DSH) or a desktop AI tool that can access your computer (such as Antigravity, Claude Code, or Codex), not a mobile chat app.

- **Q: Does this replace Claude Code, Antigravity, or Codex?**  
  **A:** No—they work together. The exoskeleton runs as a neutral local hub uniting your memory, library, preview bench, and phone companion across DSH, Antigravity, and any other desktop AI tool connected via the [Self-Adapter Kit](shells/ADAPTER_KIT.md).

---

## 4. Developer Guide, Architecture & References

*The collapsible sections below are for developers, CLI users, and extension authors—everyday users can skip them.*

<details>
<summary>1. Repository Layout, CLI Install, Verification & Engineering Docs</summary>

```text
dsh-exoskeleton/                 # package / DSH plugin ID: dsh-exoskeleton
├── cortex/                      # Plain-text Exocortex memory, 3-track non-vector search (FTS5 + tree + graph PPR) & sync
├── daemon/                      # Single-instance local hub, Human Cockpit v1, vitals/undo routes & Exocortex REST API
├── shells/                      # Multi-host thin adapter shells & remote guides
│   ├── antigravity/             # Official Antigravity native plugin shell (MCP App + zero-dep bridge)
│   ├── dsh/                     # DSH L1 native bridge (non-intrusive probe & 6 host capability grants)
│   ├── ADAPTER_KIT.md           # Self-adapter kit (L1/L2/L3 protocol) for any desktop AI host
│   └── REMOTE_RELAY_KIT.md      # Zero-server remote relay & two-way mobile callback beacon guide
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

- Run the standalone local hub directly (single-instance loopback service + Human Cockpit v1):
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
  - Multi-host self-adapter & remote relay guides: [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md) · [`shells/REMOTE_RELAY_KIT.md`](shells/REMOTE_RELAY_KIT.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)
  - Engineering & design philosophy knowledge base: [`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md)
  - Capability asset card: [`docs/assets/00_外骨骼与DSH能力资产卡.md`](docs/assets/00_外骨骼与DSH能力资产卡.md)
  - Evolution roadmap: [`docs/roadmap-v2.md`](docs/roadmap-v2.md)
  - Host seams & recovery SOP: [`docs/HOST-SEAMS.md`](docs/HOST-SEAMS.md)
  - Architecture blueprint & release notes: [`docs/blueprint.md`](docs/blueprint.md) · [`CHANGELOG.md`](CHANGELOG.md)

</details>

<details>
<summary>2. Architecture Principles, Exocortex 3-Track Retrieval & 16 Zero-Coupling Parts</summary>

1. Exocortex & three-track non-vector retrieval: `cortex/` stores plain-text Markdown (`canon/`, `domains/`, `playbooks/`, `archive/`) and append-only `tape/` logs under `~/.exoskeleton/`, fusing Node 24 built-in SQLite FTS5 lexical recall, hierarchical tree drill-down, and concept-graph PPR ranking—with exact line-range reads, human-confirmed `canon/` proposal gates, explicit `mark_stale` archiving, and local-dir/private-Git backup & restore.
2. Standalone Human Cockpit v1: `daemon/standalone-ui.mjs` + `cockpit-*.mjs` + `vitals-routes.mjs` serves a zero-CDN, light/dark standalone console featuring 3-step auto-discovery onboarding, `/api/exoskeleton/vitals` latency/heartbeat/token telemetry, same-origin preview review, lossless `git revert` undo history, and an on-demand classic workbench view.
3. Disk-backed state & three-layer separation: plans, pending decisions, 4-column tickets, batch checkpoints, and timelines persist as plain files under `.workbench/`; same-origin `/preview` renders web pages, image galleries, rendered document pages, markdown, and tables with side-by-side comparison.
4. Role isolation: `tools.restrict` and unbypassable `tools.deny` red lines separate planning, editing, and independent verification.
5. Real liveness tracking & small-batch recovery: subscribes to host `agent/assistant-stream` and `ctx.jobs.events` for zero-polling activity tracking instead of arbitrary timeouts; multi-item tickets support per-batch disk checkpoints.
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

- Exocortex & Cockpit REST API (loopback-only): exposes `/api/exoskeleton/memory/{search,read,tree,propose,mark-stale,cards,sync}`, `/api/exoskeleton/tape/*`, `/api/exoskeleton/vitals`, `/api/exoskeleton/onboarding/detect`, and `/api/exoskeleton/undo/{list,revert}`.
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
