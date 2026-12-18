# 3 步算出你们课题组方向的真实写作风格

不同学科、甚至同一个实验室里不同小方向，写论文的习惯和常用词差别很大。为了避免用别人的例子改出串味的文章，按下面 3 步就能给自己的方向算出一份专属参考。

## 第 1 步：找 3 到 10 篇你们方向写得好的公开论文

1. 从公开学位论文库，或者你们组里已经公开通过答辩的师兄师姐论文、高水平中文综述里，挑 3 到 10 篇写得最顺畅、逻辑最清楚的。
2. 只把绪论和实验讨论的正文复制成纯文本，去掉目录、参考文献列表、致谢和谱图解析数据，存成 `.txt` 或 `.md` 文件。
3. 把这些文件放进目录 `shells/examples/academic-writing-kit/my-corpus/`。这个文件夹已经配好了 `.gitignore`，不会把你的文件传到网上。

## 第 2 步：跑一行命令，让电脑自动算风格参考

不用额外装包，只要电脑有 Node.js，在仓库根目录运行下面这行命令就行：

```bash
node shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs baseline shells/examples/academic-writing-kit/my-corpus
```

如果要直接把结果喂给 AI 看，在命令末尾加上 `--json` 就行：

```bash
node shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs baseline shells/examples/academic-writing-kit/my-corpus --json
```

不到 1 秒，脚本就会把这几篇好论文的真实写字习惯算出来：
- 每段大概写多少字。
- 每句话大概写多少字，超过 90 字的长句占多少。
- 逗号之间大概多少字，超过 30 字不好换气的分句占多少。
- 破折号和长中文括号一共用了几次。
- 常用连接词平均每千字大概出现几次，包括因此、同时、但是、然而、此外、另外、随后、不过和我们。

## 第 3 步：顺手记 10 个本方向常被翻错的词

1. 花几分钟记下 10 到 20 个你们方向最容易被 AI 翻错或乱叫的词，左边写 AI 爱犯的错写法，右边写你们论文里的标准叫法。
2. 把第 2 步算出来的数据和这份词表合在一起，存成 `my-corpus/my-style-baseline.md`。如果用了外骨骼，直接让 AI 记进你电脑里的长期记忆 `cortex/domains/academic-writing.md`。
3. 以后每写完一节，先跑一遍 `check-ai-slop.mjs check` 找字面毛病，再让 AI 对着你这份专属参考改稿并屏蔽旧思路复查一遍。这样改出来的稿子既没有 AI 味，又和你们自己课题组的文风一致，不会串味。
