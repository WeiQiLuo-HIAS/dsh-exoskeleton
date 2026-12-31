# Exoskeleton (dsh-exoskeleton) — v0.8.2

[Download Windows Installer (v0.8.1)](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest) · [Live Interactive Demo](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [Android Companion: ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) · [简体中文](README.md) · [AI Assistant Guide](AGENTS.md)

**Exoskeleton** is a free, open-source local collaboration workbench that sits alongside the AI apps you already use (Antigravity, Codex, DSH, browser web AIs, and more). It does not replace your existing tools or force new habits. **If you run into any setup, pairing, or configuration question, just paste it along with this repo link to the AI you already have open and let it handle it for you.**

![Exoskeleton Workbench v0.8.2 Preview: 6-item primary navigation, Task Board landing, History & third-party extension slots, and right-hand Side Peek ticket drawer](docs/assets/preview.png)

---

## 1. What It Helps You Do (v0.8.2)

1. **Clean modern desktop workspace — standalone app or native Antigravity side pane**  
   Install the standalone Windows app in two clicks (bundled runtime, edge quick-chat tab, system tray, and stacked non-overlapping alerts—no Node.js required), or open the identical unified interface inside Antigravity's native side pane or DSH's right sidebar. Navigation stays clean with 6 primary entries (**All Projects**, **Tasks**, **Workflows**, **AI Rooms**, **Team Swarm**, **Knowledge & Memory**), a 2-level collapsible tree for pinned rooms and project spaces (hover to reveal quick Task / Preview actions), Warm Paper / Deep Ink Night themes, a collapsible right inspector, and an OS-aware `Ctrl+K` / `⌘K` command palette with natural-language search. Resolved confirmations fade away automatically across devices so stale alerts never linger.

2. **Task Board first, Notion-style Side Peek drawer & workflow branching**  
   Opening **Tasks** lands directly on the segmented **Task Board | Outline | Drafts** view with a project completion bar and status filters. Clicking any ticket slides out a Side Peek drawer showing recent chapter decisions, copyable deliverables, and folded original requirements; if project direction changed after delivery, the approval button automatically steps down to a neutral secondary style to prevent accidental sign-offs. Inside **Workflows**, you can fork an isolated tuning branch from any round, merge it back only when satisfied, and let approved checkpoints auto-wake the next round.

3. **Instant 0ms AI rooms, private-thread discussions, multi-vendor API Observer & E2EE team rooms**  
   Bring Antigravity, Codex, DSH, or logged-in browser web AIs into shared rooms that open in 0ms from local cache, or **invite a teammate straight from any line of an existing private chat**—keeping original Q&A intact, searchable back to mid-thread revisions, with an always-visible composer bar to **stop sharing a single thread** without losing unsent drafts or blocking in-flight replies. Attach read-only **API Observers** (DeepSeek, GLM, Kimi, Qwen, OpenRouter, OpenAI, or compatible endpoints) on separate API quotas, or open end-to-end encrypted **Team Swarm** rooms where human chat costs zero AI quota until you `@mention` an assistant.

4. **Unified read-only local knowledge bases, playbooks, plain-text memory & offline kits**  
   In **Knowledge & Memory**, scan and mount existing local folders of notes, skills, or rules as strictly **read-only** search sources—nothing is copied or modified. Save reusable procedures and reviewer personas as **Playbooks & Role Cards**, edit cross-project preference scopes inline, archive or restore entries in one click, and toggle **Shield Old Context** whenever you want a clean second opinion. The Windows installer also bundles offline teaching kits—including an academic de-AI writing guide, a local offline text checker, and a room acoustic tuning template—that work completely without internet access.

5. **One-click pre-edit backup without Git, zero-mod third-party extensions & Emergency Stop**  
   Whether you are editing a Git repository or an ordinary folder of manuscripts, slides, and spreadsheets, Exoskeleton creates lossless local snapshots before edits—completely **without Git** and without cluttering your folder. Restore any earlier state in one click (your current files are backed up first so even undo is reversible). Prefer your own local file manager, canvas, or research tool? Hot-plug any local web tool or MCP App into Exoskeleton with zero upstream code changes, replace built-in views like History & Files or Preview in one click, and restore the built-in view anytime.

6. **Encrypted 5G mobile access to live PC sessions, remote new-session launch, inline `.md`/PDF reading & dual side drawers**  
   Pair with the open-source Android app [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind). On home Wi-Fi, hotspot, or USB it connects automatically; away on 4G/5G it uses end-to-end encryption to message live PC AI sessions, **start brand-new PC AI conversations right from your phone** (choosing workspace and model), send photos, and inspect full-resolution images. Desktop PDFs, Markdown (`.md`) notes, PPTX decks, and high-res images open directly from chat bubbles with inline feedback, and swiping left or right inside any chat slides out symmetric side drawers for instant session switching, Tasks, Desktop Reports, Offline Replies, and Desktop Files without leaving the conversation.

---

## 2. Get Started in 3 Minutes

### Option 1: Windows One-Click Installer (Recommended)

1. **Download & install**: Grab `Exoskeleton-Setup-0.8.1.exe` (or the portable `.zip`) from [GitHub Releases](https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/releases/latest). Avoid the green "Code -> Download ZIP" source archive.
2. **Auto-discover local AI apps**: Launch **Exoskeleton**; it automatically detects installed desktop AI apps for one-click wiring. Even without other desktop AI apps installed, you can immediately use the bundled offline teaching kits, local writing checker, or your own API Observer.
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

- **Q: Are my drafts, local knowledge folders, or project files uploaded to a third-party server?**  
  **A:** No. Mounted local knowledge folders are read-only and stay untouched, while memories, local backups, and offline tools remain strictly on your own hard drive. Remote mobile access and multi-person team rooms use end-to-end encryption so any optional self-hosted relay only sees ciphertext.

- **Q: What if I get stuck installing, pairing, or configuring something?**  
  **A:** Share your error or goal with the AI you already have open along with `AGENTS.md` from this repo—it is written specifically so AI assistants can diagnose and wire everything for you.

---

## 4. Technical Reference for AI Assistants & Developers

*Everyday users can stop here. Expand below for repository structure, Open-API catalog, CLI startup, verification commands, and relay setup.*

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
├── bin/exo.mjs                  # Lightweight CLI (status / memory / ticket / bus / pair)
├── cortex/                      # Plain-text memory, read-only external knowledge sources, playbooks, search & blind review
├── daemon/                      # Single-instance local core, unified UI, non-Git snapshots, E2EE, Open-API catalog & HTTP MCP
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
