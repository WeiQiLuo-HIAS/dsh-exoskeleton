# Exoskeleton (dsh-exoskeleton) — v0.7.0

Live interactive demo (no install needed): [https://weiqiluo-hias.github.io/dsh-exoskeleton/](https://weiqiluo-hias.github.io/dsh-exoskeleton/) · [简体中文](README.md) · English · [AI Assistant Navigation (`AGENTS.md`)](AGENTS.md)

**Exoskeleton** is a free, open-source, host-neutral local collaboration hub that runs directly on your own computer. It lets every desktop AI app you use (Gemini, Antigravity, DeepSeek Harness, Claude Code, Cursor, etc.) share one local plain-text memory folder, connect securely to your phone via [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind), borrow tools across apps, and turn repetitive trial-and-error tasks (such as room acoustic tuning, long-form editing, or parameter sweeps) into structured workflows with automatic backups and one-click rollback.

> Even if you never touch a terminal, you can get started in 1 minute—just copy one of the prompts below and send it to the desktop AI app you already use.

**1. Have your desktop AI install and connect Exoskeleton for you:**
```text
Read AGENTS.md in https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton, install Exoskeleton locally, connect it to the AI app I am currently using, run the self-checks, and explain in plain language how to start using it.
```

**2. Turn a repetitive workflow into a backed-up, rollback-ready loop (e.g. acoustic tuning or parameter tuning):**
```text
Using AGENTS.md and shells/WORKFLOW_KIT.md in https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton, turn my room acoustic tuning (or another iterative task) into an Exoskeleton workflow loop: auto-backup before every round, push before/after comparisons to my phone for approval, let me roll back to any earlier round in one click, and save only the final confirmed result into long-term memory.
```

**3. Connect your Android phone with [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind):**
```text
Open my local Exoskeleton phone pairing page, generate an all-in-one pairing link, and walk me through pasting it into ShellMind on my phone.
```

**4. De-AI-ify academic papers, midterm reports, or defense slides/scripts (topic-agnostic kit with local checker, rollback & blind review):**
```text
Read AGENTS.md and shells/ACADEMIC_WRITING_KIT.md in https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton, run the included check-ai-slop script on my draft to locate sentence/clause bloat, translationese, connector spikes and formatting issues, polish it by genre, run a second blind-review pass with old context shielded, auto-backup every round, and ask for my approval.
```

![Exoskeleton UI Preview](docs/assets/preview.png)

---

## 1. What It Helps You Do

1. **Calm, uncluttered side pane with hands-on AI onboarding**  
   Open **Exoskeleton** beside your desktop AI and the pane stays clean and quiet—no cluttered toolbars or inactive buttons. On your first visit, click **Let the AI on the left walk me through once** (or just ask in chat): your current AI asks what you use AI for most, completes one real first task on the spot, and lights up that exact live card in the side pane. After that, keep chatting normally—cards appear only when there is memory to sync, a phone to pair, changes to undo, or a decision waiting, and fade back into quiet standby when idle. Power users can also pick any card anytime from the top-right **Panel** menu.

2. **Keep your own plain-text memory across every AI app**  
   Your personal habits, writing style, room acoustic measurements, and project context live as transparent plain-text Markdown files on your own computer. Switch freely between Gemini, DeepSeek, Antigravity, Claude, or Cursor without re-explaining your background. Local search runs in milliseconds with zero extra embedding-model downloads or GPU requirements. Mark outdated notes as stale in one click, and back up or migrate everything via your own sync folder or private Git repository.

3. **Turn repetitive trial-and-error into repeatable, rollback-safe loops**  
   For tasks that follow a *"try → check → adjust"* cycle—such as room acoustic calibration, multi-round academic polishing, or experimental parameter tuning—the built-in iterative workflow engine backs up target files before every round, sends clear before/after summaries to your desktop or phone for sign-off, lets you roll back to any previous round cleanly, and stores only the final approved parameters in long-term memory so failed drafts never clutter future chats. Two ready-to-share public templates are included: the [Room Acoustic Tuning Loop Template](shells/examples/workflows/acoustic-tuning-loop.json) and the topic-agnostic [Academic De-AI Writing & Defense Kit](shells/ACADEMIC_WRITING_KIT.md) (with a zero-dependency Node.js checker and isolated personal corpus slot—usable both inside Exoskeleton and standalone).

4. **Stay fast in long sessions, stop instantly, and undo safely**  
   Oversized logs and command outputs are automatically offloaded to disk instead of bloating your chat window, and every cross-app reply shows which memory entries it referenced so you can inspect or archive stale notes on the spot. Toggle **Shield Old Context** (`blindReview`) whenever you want an AI to audit a problem objectively without old drafts biasing it, use **Organize Recent Notes** for read-only distillation, hit the top-bar **Emergency Stop** to freeze automated actions within a second, or click **Undo Changes** to restore files without knowing Git commands.

5. **Encrypted native phone control and seamless multi-app switching**  
   Pair with the open-source Android companion [ShellMind](https://github.com/WeiQiLuo-HIAS/ShellMind) or open the responsive mobile portrait console:
   - **At home or on a phone hotspot**: connect via USB, same Wi-Fi, or personal hotspot with zero manual IP setup—an all-in-one pairing link or ready-to-use 6-digit code syncs everything in one step.
   - **Away on 4G/5G**: encrypted remote channels (Tailscale, IPv6, or a one-click free encrypted tunnel) keep traffic end-to-end encrypted without storing your conversations on third-party servers. You can switch between online desktop AI apps, send commands, approve pending decisions, and launch ShellMind directly from the panel.

6. **Borrow tools across desktop AI apps and local scripts**  
   Already have local scripts, measurement tools, or browser/desktop capabilities inside another AI app? Connect them through the local tool-borrowing bus or the zero-dependency bridge template so every AI app on your computer—and your phone—can reuse them immediately.

7. **Parallel isolated execution & multi-format preview bench**  
   For larger edits, Exoskeleton isolates work in separate copies before verifying and merging, and displays web prototypes, image galleries, markdown documents, and structured tables side by side for quick approval or revision.

---

## 2. FAQ

- **Q: I do not use DeepSeek Harness (DSH)—I mostly use Gemini, Antigravity, Cursor, or Claude. Can I still use Exoskeleton?**  
  **A:** Yes. Exoskeleton runs as a standalone, host-neutral local service on your computer. Any AI app that supports plugins, MCP, or CLI commands can connect to it—just send Prompt 1 above to your preferred desktop AI.

- **Q: Are my chats, memories, or calibration parameters uploaded to someone else's server?**  
  **A:** No. All memory files and workflow logs stay in folders on your own computer. Remote mobile access uses end-to-end encryption directly to your home machine, and backups go only to the local sync folder or private Git repository you choose.

- **Q: Why do I only see source files when opening GitHub on my phone?**  
  **A:** GitHub hosts source code and documentation rather than the live interface. Open the [Live Interactive Demo](https://weiqiluo-hias.github.io/dsh-exoskeleton/) to preview the UI in any browser, or grab the Android `.apk` from [ShellMind Releases](https://github.com/WeiQiLuo-HIAS/ShellMind/releases/latest).

- **Q: How can I share a workflow setup with a non-technical friend?**  
  **A:** Send them this repository link and a workflow template (such as `shells/examples/workflows/acoustic-tuning-loop.json`), and ask them to paste the first two prompts at the top of this page into their desktop AI. Their AI will handle installation, local tool wiring, and walkthroughs automatically.

---

## 3. Reference Index for AI Assistants & Developers

*Everyday users can stop here. The links and collapsible guide below are written for AI assistants, CLI users, and extension authors.*

- **One-Page AI Assistant Entry**: [`AGENTS.md`](AGENTS.md)
- **Iterative Workflow Guide & Public Templates**: [`shells/WORKFLOW_KIT.md`](shells/WORKFLOW_KIT.md) · [`shells/examples/workflows/acoustic-tuning-loop.json`](shells/examples/workflows/acoustic-tuning-loop.json) · [`shells/examples/workflows/academic-polishing-loop.json`](shells/examples/workflows/academic-polishing-loop.json)
- **Topic-Agnostic Academic De-AI Writing & Defense Kit**: [`shells/ACADEMIC_WRITING_KIT.md`](shells/ACADEMIC_WRITING_KIT.md) · [`shells/examples/academic-writing-kit/`](shells/examples/academic-writing-kit/README.md)
- **New AI Host Adapter Guide (L1 / L2 / L3)**: [`shells/ADAPTER_KIT.md`](shells/ADAPTER_KIT.md)
- **Ecosystem Reuse & Local Bridge Template**: [`shells/ECOSYSTEM_REUSE_KIT.md`](shells/ECOSYSTEM_REUSE_KIT.md) · [`shells/examples/borrow-bridge-template.mjs`](shells/examples/borrow-bridge-template.mjs)
- **One-Page Architecture Map**: [`docs/ARCHITECTURE_MAP.md`](docs/ARCHITECTURE_MAP.md)

<details>
<summary>Repository layout, CLI quickstart, verification & engineering docs</summary>

```text
dsh-exoskeleton/
├── AGENTS.md                    # One-page entry guide for external AI assistants
├── bin/exo.mjs                  # L3 zero-dependency CLI (exo status / memory / bus / pair)
├── cortex/                      # Plain-text local memory, FTS5+tree+PPR search, context hygiene, compiler & blind-review probe
├── daemon/                      # Single-instance local core, responsive standalone UI, E2EE remote, borrow bus, safety & HTTP MCP
├── organs/                      # Hot-pluggable organs (war-room, adaptive-swarm, workflow-loop)
├── shells/                      # Thin host shells, local bridge template & practical AI kits
│   ├── antigravity/             # Antigravity native thin shell plugin (allowlisted daemon_http + 4 core primitives)
│   ├── dsh/                     # DSH L1 native bridge shell
│   ├── examples/                # borrow-bridge-template.mjs, workflows/ templates & academic-writing-kit/
│   ├── ACADEMIC_WRITING_KIT.md  # Topic-agnostic academic de-AI writing & defense polishing kit guide
│   ├── ADAPTER_KIT.md           # New host adapter protocol guide
│   ├── ECOSYSTEM_REUSE_KIT.md   # Plugin reuse, cross-host borrowing & mobile integration guide
│   └── WORKFLOW_KIT.md          # Iterative workflow design guide
├── core/ & parts/ & loader/     # Kernel chassis, 16 zero-coupling parts & DSH-compatible loader
├── scripts/mcp-bridge.mjs       # Thin L2 stdio MCP bridge forwarding directly to core POST /api/exoskeleton/mcp
└── docs/                        # ARCHITECTURE_MAP.md, interactive GitHub Pages demo & open-source knowledge base
```

- Start the standalone local core daemon (Node.js >= 24):
  ```bash
  npm install
  npm run daemon
  ```
- Quick CLI & full verification suite:
  ```bash
  node bin/exo.mjs status
  npm run typecheck
  npm run check:parts
  npx vitest run --maxWorkers=2 --testTimeout=20000
  npm run build
  node shells/antigravity/test/mcp-server.test.mjs
  node shells/antigravity/test/ui-render-verify.mjs
  ```
- More documentation: [`CHANGELOG.md`](CHANGELOG.md) · [`docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md`](docs/knowledge_base/00_外骨骼双端工程与设计哲学知识库_总览.md) · [`shells/antigravity/README.md`](shells/antigravity/README.md) · [`shells/dsh/README.md`](shells/dsh/README.md)

</details>

---

## Credits & License

Inspired by DeepSeek Harness (DSH), [2youg1/sprawling-agents](https://github.com/2youg1/sprawling-agents), [mashanglinyu/luanyujia-workbench](https://github.com/mashanglinyu/luanyujia-workbench), and Sakana AI's Continuous Thought Machines (CTM). Released under the [MIT License](LICENSE).
