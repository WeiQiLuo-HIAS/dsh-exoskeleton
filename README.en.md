# Exoskeleton (dsh-exoskeleton) — v0.8.1

[Download Windows Installer (v0.8.1)](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest) · [Live Interactive Demo](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [Android Companion: ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) · [简体中文](README.md) · [AI Assistant Guide](AGENTS.md)

**Exoskeleton** is a free, open-source local collaboration workbench that sits alongside the AI apps you already use (Antigravity, Codex, DSH, browser web AIs, and more). It does not replace your existing tools or force new habits. **If anything looks unfamiliar during setup, just paste your question and this repo link to the AI you are already using.**

![Exoskeleton Workbench UI Preview](docs/assets/preview.png)

---

## 1. What It Helps You Do (v0.8.1)

1. **Native side-pane inside Antigravity, or a standalone desktop app**  
   Install the standalone Windows app in two clicks (bundled runtime, edge quick-chat tab, system tray, and bottom-right gentle alerts—no Node.js required), or open the identical unified interface directly inside Antigravity's native side pane or DSH's right sidebar. The screen stays quiet when nothing needs your attention and only surfaces real decisions or finished results.

2. **Multi-AI group chat, multi-person team rooms & open pluggable bridges**  
   Bring multiple AI apps running on your computer (Antigravity, Codex, DSH, or logged-in browser web AIs) into the all-hands room or custom project rooms to split tasks and cross-check work without copy-pasting back and forth. Rooms feature clean human-readable names (zero raw UUID/hex noise, collapsed routine transfer logs, and expandable technical details), member management, live status indicators, 3-line catchup summaries with jump-to-original anchors, honest delivery badges with real mid-run injection (including multi-instance transparent mux steering, instant long-session resume, and dual PreToolUse/PostToolUse hooks), workflow progress overview, resizable columns, and automatic draft persistence. When collaborating with teammates across computers, open **Team Swarm** (or cryptographically upgrade a private room with a fresh E2EE key so prior private messages stay strictly isolated), deploy the single-port unified encrypted relay in one click, or plug in any community transport/IM bridge (SSH, frp, Cloudflare, OneBot QQ, generic webhooks for Feishu/DingTalk/Discord/Telegram—with explicit trust & plaintext boundary notices): free human chat costs zero AI tokens, and mentioning any bound AI (or `@all`) packages all missed discussion and injects it directly into that teammate's real local session alongside a collapsible task & GitHub PR cross-review board. When two models disagree, Exoskeleton lays out both sides and their evidence side by side so you make the final call.

3. **One-click pre-edit backup and undo — even without Git**  
   Whether you are working inside a Git code repo or a regular folder of papers, slides, and spreadsheets, Exoskeleton automatically takes lossless local snapshots before edits—completely **without Git** and without cluttering your folder. Restore an earlier copy in one click (your current copy is backed up first so even undo is reversible), or hit the top-bar Emergency Stop at any time.

4. **Encrypted 5G mobile access to live PC sessions & Desktop Files**  
   Pair with the open-source Android app [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind). On home Wi-Fi, hotspot, or USB it connects automatically; away on 4G/5G it uses end-to-end encryption to message your live PC AI sessions, send photos, and inspect full-resolution multimodal images right in the thread. Open **Desktop Files** from the phone composer to browse recent PC images, PDFs (with built-in page viewer and offline caching of the latest 15 files), and documents.

5. **Shared plain-text memory, Shield Old Context & offline teaching kits**  
   Keep your personal preferences, writing style, and project background as transparent plain-text files on your own hard drive so every AI app shares the same context. Turn on Shield Old Context whenever you want an objective second opinion free from earlier assumptions. The Windows installer also bundles offline teaching kits—including a full academic writing de-AI guide, a local offline slop checker, and a room acoustic tuning workflow—that work with zero internet access.

6. **Automatic discovery of local AI apps, auto-launch & native zero-hands UX**  
   On launch, Exoskeleton detects installed desktop AI apps (including Antigravity, Codex, and DSH) for one-click wiring, offers one-click auto-launch toggles in Settings and the system tray, native OS file/folder pickers, one-click restore for archived memories, and one-click encrypted 5G relay auto-deploy without manual third-party downloads. Existing local scripts or web panels also plug straight into the workbench so every AI app and your phone can reuse them.

---

## 2. Get Started in 3 Minutes

### Option 1: Windows One-Click Installer (Recommended)

1. **Download & install**: Grab `Exoskeleton-Setup-0.8.1.exe` (or the portable `.zip`) from [GitHub Releases](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest). Avoid the green "Code -> Download ZIP" source archive.
2. **Auto-discover local AI apps**: Launch **Exoskeleton**; it automatically detects installed desktop AI apps for one-click connection. Even without any desktop AI installed, you can open the bundled offline kits and local writing checker right away.
3. **Optional phone pairing**: Install the Android `.apk` from [ShellMind Releases](https://github.com/WeiQiLuo-HIAS/ShellMind/releases/latest), open phone pairing on your PC, and scan the QR code or paste the pairing link.

### Option 2: Let Your Current Desktop AI Install It

Paste the message below into Antigravity, Codex, DSH, Cursor, Claude Code, or Gemini CLI (browser-only web chats cannot access local files directly):

```text
Read AGENTS.md in https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton, install Exoskeleton locally, connect it to the AI app I am currently using, run the self-checks, and explain in plain language how to start using it.
```

---

## 3. FAQ

- **Q: I don't use DSH—I only use Antigravity, Codex, Cursor, Claude, or web AIs. Will this work for me?**  
  **A:** Yes. Exoskeleton runs as a host-neutral local desktop app and service on your machine and connects to whichever AI tools you already prefer.

- **Q: Are my drafts, notes, or files uploaded to a third-party server?**  
  **A:** No. Memories, local backups, and offline tools stay strictly on your own disk. Remote mobile connections use end-to-end encryption so even an optional self-hosted relay only forwards ciphertext.

- **Q: What if I get stuck configuring something?**  
  **A:** Share your error or goal with the AI you are already using along with `AGENTS.md` from this repo—it is written specifically so AI assistants can diagnose and wire everything for you.

---

## 4. Technical Reference for AI Assistants & Developers

*Everyday users can stop here. Expand below for repository structure, CLI startup, verification commands, and relay setup.*

<details>
<summary>Expand: Architecture, directory layout, manual build/start, Codex team collaboration & relay guide</summary>

### Documentation Index

- **AI Assistant Entry**: [`AGENTS.md`](AGENTS.md)
- **Architecture Map**: [`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md)
- **Host Adapter Kit (L1 / L2 / L3)**: [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)
- **Workflow & Academic Writing Kits**: [`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md) · [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md) · [`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json)
- **Ecosystem Reuse & Extension Slots**: [`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md) · [`shells/EXTENSION_KIT.md`](shells/EXTENSION_KIT.md)
- **Optional Self-Hosted Relay Guide (`frp`)**: [`docs/FRP_ALIYUN_SETUP.md`](docs/FRP_ALIYUN_SETUP.md)
- **Multi-Person E2EE Swarm Relay & QQ Bridge Guide**: [`docs/SWARM_RELAY_SETUP.md`](docs/SWARM_RELAY_SETUP.md)
- **Codex & Antigravity Shared Project Setup**: [`docs/design/codex-shell/start.md`](docs/design/codex-shell/start.md) · [`docs/design/codex-shell/contract.md`](docs/design/codex-shell/contract.md) · [`docs/design/verified-session-open.md`](docs/design/verified-session-open.md)
- **Changelog**: [`CHANGELOG.md`](CHANGELOG.md)

### Directory Layout

```text
dsh-exoskeleton/
├── AGENTS.md                    # One-page entry guide for external AI assistants
├── apps/desktop/                # Windows Electron desktop app (window, edge tab, tray, bundled Node runtime)
├── bin/exo.mjs                  # Lightweight CLI (status / memory / bus / pair)
├── cortex/                      # Plain-text memory, FTS5+tree+PPR search, context hygiene & blind review
├── daemon/                      # Single-instance local core, unified UI, non-Git snapshots, E2EE & HTTP MCP
├── organs/                      # Pluggable organs (project-team / war-room / adaptive-swarm / workflow-loop)
├── shells/                      # Thin host shells (antigravity / codex / dsh), bridge templates & kits
├── core/ & parts/ & loader/     # Kernel chassis, decoupled parts & DSH loader
├── scripts/                     # Build scripts, L2 stdio MCP bridge & collaboration utilities
└── docs/                        # Architecture map, GitHub Pages demo, relay setup & design contracts
```

### Run & Auto-Install Plugins From Source (Node.js >= 24)

After cloning the repository, run one command to register your clone path, automatically back up & install plugins for detected local AI apps (Antigravity, Codex, DSH, Cursor, Claude), and start the single-instance background core (no `npm install` required for runtime):

```bash
node scripts/bootstrap.mjs
# Same as `npm run setup` or `npm start`; pass `--check` for read-only check or `--sync` to refresh plugins
```

> Use `npm run daemon` only when debugging the core daemon directly (it does not install host plugins). For local development and tests, run `npm install && npm run build`.

Verification suite:

```bash
npm run typecheck
npm run check:parts
npx vitest run
node bin/exo.mjs status
```

</details>

---

## Credits & License

Inspired by DeepSeek Harness (DSH), [2youg1/sprawling-agents](https://github.com/2youg1/sprawling-agents), [mashanglinyu/luanyujia-workbench](https://github.com/mashanglinyu/luanyujia-workbench), and Continuous Thought Machines (CTM). Released under the [MIT License](LICENSE).
