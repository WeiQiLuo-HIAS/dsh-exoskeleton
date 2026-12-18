# 科研论文与答辩讲稿「去 AI 味」教具包（`academic-writing-kit`）

这是一套不绑定具体课题、不用额外装插件的科研写作辅助教具。你可以放在外骨骼里自动留备份、一步步改稿和盲审，也可以直接把整个文件夹拷给同学，在任意 AI 软件里单用。

## 里面有什么

```text
academic-writing-kit/
├── README.md                                  # 你正在看的新手说明
├── guides/
│   ├── 01_academic-prose-de-ai.md             # 写论文、开题/中期报告、综述怎么去掉 AI 味
│   ├── 02_defense-ppt-and-script-de-ai.md     # 答辩 PPT 怎么排逻辑、讲稿和答辩记录怎么写
│   ├── 03_build-your-own-style-baseline.md    # 怎么用你们方向的公开论文算出自己的写作参考
│   └── 04_before-and-after-case-study.md      # 真实对照：本教具初版怎么一步步去掉自身 AI 味
├── scripts/
│   └── check-ai-slop.mjs                      # 纯文字检查脚本（只需本机有 Node.js）
└── my-corpus/                                 # 放你自己方向公开参考论文的文件夹（自动不上传 Git）
```

## 怎么用

### 方式一：配着外骨骼一起用（推荐，自动留底不怕改坏）
把上一级目录里的 [`ACADEMIC_WRITING_KIT.md`](../../ACADEMIC_WRITING_KIT.md) 和草稿路径发给已经接好外骨骼的 AI，让它照着 [`academic-polishing-loop.json`](../workflows/academic-polishing-loop.json) 启动改稿流程就行。每改一轮自动存一份原稿，改歪了点一下就能退回上一版，也能发到手机上确认。

### 方式二：不装外骨骼，直接单独用
1. 打开终端，用电脑里的 Node.js（24 及以上版本）先扫一遍草稿：
   ```bash
   node scripts/check-ai-slop.mjs check 你的草稿.md --genre prose
   ```
   写论文或报告用 `--genre prose`，写答辩讲稿用 `--genre script`，写考核记录用 `--genre record`。后面加 `--json` 可以直接把数据结果喂给 AI。
2. 把脚本报出来的行号清单，连同对应的 `guides/01_*.md` 或 `guides/02_*.md` 一起发给 AI，让它先修掉问题，再另开一个新对话框当审稿人从头挑一次刺。
3. 想让改出来的文风贴合你们自己课题组、不和别人串味，可以看 `guides/03_build-your-own-style-baseline.md`，往 `my-corpus/` 里放几篇你们方向写得好的公开毕业论文纯文本，再跑一句命令算出你们自己的写字习惯：
   ```bash
   node scripts/check-ai-slop.mjs baseline my-corpus
   ```
