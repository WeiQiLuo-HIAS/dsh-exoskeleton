# 科研论文与答辩讲稿「去 AI 味」教具指南（`ACADEMIC_WRITING_KIT.md`）

## 1. 给新手同学的一句话用法

写毕业论文、开题或中期报告、答辩 PPT 讲稿，或者整理答辩问答记录时，AI 写出来的东西经常带着翻译腔、官腔套话、自己生造的怪词，或者念起来像“报菜名”。

把这一页发给你电脑里正在用的 AI 软件（比如 DSH、Antigravity、Cursor、Claude Code、Gemini CLI），再把草稿给它，直接说下面这句话就行：

> 读一下外骨骼里的 `shells/ACADEMIC_WRITING_KIT.md`，用里面的写作指南和检查脚本帮我改这份草稿。先跑脚本标出长句、生硬翻译词、自造怪词和排版毛病，再按对应的文章类型改写，改完屏蔽之前的思路从头挑一次刺。每改一轮自动留好备份，改完发给我确认。

如果暂时没装外骨骼后台，也可以直接把 `shells/examples/academic-writing-kit/` 这个文件夹拷走单独用。里面有现成的写作指南和一个不用装任何插件的检查脚本，只要电脑装了 Node.js 就能跑。

## 2. 为什么这套教具不带具体课题例子，也不会串味

很多人直接拿网上的写作提示词改论文，里面常带着别人课题的例子。模型读了之后，很容易把别人的专业词和写法顺手带进你的文章里，越改越串味。

这套教具把“通用写法”和“你自己的参考论文”完全分开：

- 教具本身只写大家都用得上的避坑方法、真实论文的常见句长范围，以及文字检查脚本。里面只用最基础的短句举例，不带任何特定课题的未发表内容，不同方向的同学都能放心用。
- 教具里的 `shells/examples/academic-writing-kit/my-corpus/` 是专门留给你放参考论文的文件夹。你可以把你们方向写得好的 3 到 10 篇公开学位论文或综述（纯文本）放进去。这个文件夹自带 `.gitignore`，不会把你的文件传到网上。让脚本先统计这几篇论文的写字习惯，AI 再照着你们课题组的真实文风改稿，就不会串味。

## 3. 写什么内容，看哪一份指南

论文正文、答辩讲稿、考核表格这三种东西的语气完全不同。拿论文的写法去念讲稿会很拗口，拿讲稿的写法去写论文又太随意。动手前只按当前任务看对应的那 1 份指南：

| 你现在要改什么 | 看哪一份指南 | 检查脚本参数 |
| :--- | :--- | :--- |
| 学位论文、开题或中期报告、文献综述、实验讨论 | [`guides/01_academic-prose-de-ai.md`](examples/academic-writing-kit/guides/01_academic-prose-de-ai.md) | `--genre prose` |
| 答辩 PPT 逻辑调整、15 分钟答辩口述讲稿 | [`guides/02_defense-ppt-and-script-de-ai.md`](examples/academic-writing-kit/guides/02_defense-ppt-and-script-de-ai.md) | `--genre script` |
| 考核登记表摘要、个人小结、答辩问答记录 | [`guides/01_academic-prose-de-ai.md`](examples/academic-writing-kit/guides/01_academic-prose-de-ai.md) 和 [`guides/02_defense-ppt-and-script-de-ai.md`](examples/academic-writing-kit/guides/02_defense-ppt-and-script-de-ai.md) 末节 | `--genre record` |
| 第一次按你们课题组的公开论文算出专属参考风格 | [`guides/03_build-your-own-style-baseline.md`](examples/academic-writing-kit/guides/03_build-your-own-style-baseline.md) | `baseline <目录>` |
| 看真实洗稿例子，直观了解 AI 味长什么样 | [`guides/04_before-and-after-case-study.md`](examples/academic-writing-kit/guides/04_before-and-after-case-study.md) | 直接通读对照 |

## 4. 给 AI 助手的操作步骤

这套教具不改动外骨骼本身的功能，直接配合外骨骼自带的循环备份流程（`workflow-loop`）和“屏蔽旧思路”（`exo_memory` `blindReview: true`），按 5 步走完：

### 第 1 步：建好流程并备份原稿
先读模板 [`shells/examples/workflows/academic-polishing-loop.json`](examples/workflows/academic-polishing-loop.json)，通过 `exo_organ` 调用 `workflow-loop` 的 `define` 存好模板，再调用 `start` 传入草稿所在目录 `workspaceDir` 和文件名 `targetFiles`。外骨骼会在动第一笔之前保留第 0 版原稿，后面随时可以调用 `rollback` 退回改前原样。

### 第 2 步：先用脚本找出字面和排版毛病
改稿之前先跑一遍本地检查脚本，拿明确的行号做依据：
```bash
node shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs check "<草稿路径>" --genre prose --json
```
脚本会按行号报出总问题数 `issueCount`，包括太长的句子、逗号之间不换气的长分句、塞满解释的长括号、双破折号、网络官腔词、生硬翻译词、扎堆出现的转折词，以及容易在 Word 行尾拆开的温度空格写法。

### 第 3 步：按指南改写，说正常人话
如果用户已经在 `my-corpus/` 里算过自己方向的参考习惯，先看这份结果，再对照对应指南逐段修改。改写时注意两条底线：

- **不自造词，不写正常人不说的话**：每写一个新词或简称，先问自己教材、中文学位论文和课题组组会里到底有没有这个叫法，没有就换成大白话或规范术语。
- **防反弹**：删掉破折号后不要把解释全塞进括号；删掉生硬过渡词后不要满篇都换成“不过”或“随后”；一段话把事实说完就自然结束，不用每段末尾硬补一句总结。

### 第 4 步：忘掉旧思路，换审稿人眼光复查
调用 `exo_memory({ op: "search", query: "<当前主题>", blindReview: true })`，或者换一个没看过前文草稿的新视角，把自己当成答辩现场准备追问的老师通读全文：

- 检查有没有把不充分的旁证说满、有没有颠倒实验先后的因果顺序、前后章节的数据口径对不对得上、放出来的文献有没有讲清出处。
- 把改完的段落默念一遍，凡是当面给导师或同门汇报时自己都说不出口的别扭句子，直接重写。
- 改完再跑一遍 `check-ai-slop.mjs check`，确认问题数确实降下来了。

### 第 5 步：发给作者确认，只记下好习惯
调用 `workflow-loop` 的 `run_round`（传 `skipBorrow: true`、脚本算出的 `metrics` 以及 `requestHumanGate: true`）。外骨骼会自动存好这一版快照，把修改前后的变化推到电脑面板或手机 ShellMind 让作者拍板。满意后调用 `conclude` 收尾，只把最终确认的好写法和风格参考记进 `cortex/domains/academic-writing.md`，不把改坏的废稿和反面禁用词表留进长期记忆。
