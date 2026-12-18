#!/usr/bin/env node
/**
 * 去课题化中文科研文本去 AI 味确定性体检与语料基线计算工具
 * 零外部依赖，兼容 Node.js >= 24；支持直接命令行调用，也可作为外骨骼 workflow-loop 指标数据源。
 *
 * 用法:
 *   node check-ai-slop.mjs check <file> [--genre prose|script|record] [--json]
 *   node check-ai-slop.mjs baseline <dir> [--json]
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TIER1_SLOP_WORDS = [
  "赋能",
  "解耦",
  "闭环",
  "壁垒",
  "痛点",
  "抓手",
  "排雷",
  "实锤",
  "铁证",
  "毋庸置疑",
  "显而易见",
  "暴跌",
  "崩塌",
  "弹药库",
  "重武器",
  "里程碑式",
  "教科书级",
];

const TRANSLATIONESE_WORDS = [
  "值得注意的是",
  "令人鼓舞的是",
  "需要留意的是",
  "总而言之",
  "综上所述",
  "总体来看",
  "发挥结构支撑作用",
  "台面稳定",
  "强依赖",
  "高度绑定",
  "正交兼容",
  "正交耐受",
  "展现出",
  "呈现出",
];

const RHYTHM_CONNECTORS = [
  "不过",
  "随后",
  "然而",
  "此外",
  "但是",
  "因此",
  "同时",
  "另外",
  "我们",
  "遗憾的是",
  "令人欣喜的是",
  "有意思的是",
  "构筑",
  "体系",
];

const MECH_PARA_STARTERS = [
  "然而",
  "此外",
  "基于此",
  "为此",
  "与此同时",
  "综上所述",
  "总体来看",
  "值得注意的是",
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function percentile(nums, p) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx];
}

function round(n, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function stripMarkdownFormatting(text) {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`[^`]*`/g, "")
    .replace(/[*_~]+/g, "");
}

function countCjkAndWordChars(text) {
  const cleaned = text.replace(/\s+/g, "");
  return cleaned.length;
}

function splitParagraphsWithLines(rawText) {
  const lines = rawText.split(/\r?\n/);
  const paragraphs = [];
  let inCodeBlock = false;
  let buf = [];
  let startLine = 0;

  const flush = () => {
    if (!buf.length) return;
    const joined = buf.join("").trim();
    if (joined) paragraphs.push({ line: startLine, raw: joined, clean: stripMarkdownFormatting(joined) });
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      flush();
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    if (!trimmed) {
      flush();
      continue;
    }
    // 跳过标题、分割线、纯表格行
    if (/^#{1,6}\s/.test(trimmed) || /^[-*_]{3,}$/.test(trimmed) || /^\|.*\|$/.test(trimmed)) {
      flush();
      continue;
    }
    if (!buf.length) startLine = lineNo;
    // 列表项各自独立成段，避免误判为超长文字墙
    if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
      flush();
      startLine = lineNo;
      buf.push(trimmed.replace(/^([-*+]|\d+\.)\s+/, ""));
      flush();
      continue;
    }
    buf.push(trimmed.replace(/^>\s*/, ""));
  }
  flush();
  return paragraphs;
}

function splitSentences(cleanText) {
  return cleanText
    .split(/[。！？!?]+/)
    .map((s) => s.trim())
    .filter((s) => countCjkAndWordChars(s) >= 4);
}

function splitClauses(sentence) {
  return sentence
    .split(/[，,；;：:]+/)
    .map((c) => c.trim())
    .filter((c) => countCjkAndWordChars(c) >= 2);
}

function findWordHitsWithLines(rawText, words) {
  const lines = rawText.split(/\r?\n/);
  const hits = [];
  let inCodeBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    for (const w of words) {
      let pos = line.indexOf(w);
      while (pos !== -1) {
        hits.push({ word: w, line: i + 1 });
        pos = line.indexOf(w, pos + w.length);
      }
    }
  }
  return hits;
}

function countOccurrences(text, word) {
  let count = 0;
  let pos = text.indexOf(word);
  while (pos !== -1) {
    count++;
    pos = text.indexOf(word, pos + word.length);
  }
  return count;
}

export function analyzeText(rawText, options = {}) {
  const genre = options.genre || "prose"; // prose | script | record
  const paragraphs = splitParagraphsWithLines(rawText);
  const allClean = paragraphs.map((p) => p.clean).join("\n");
  const totalChars = countCjkAndWordChars(allClean);
  const perK = totalChars > 0 ? 1000 / totalChars : 0;

  const paraLens = paragraphs.map((p) => countCjkAndWordChars(p.clean));
  const longParagraphLimit = genre === "script" ? 260 : 380;
  const longParagraphs = paragraphs
    .filter((p) => countCjkAndWordChars(p.clean) >= longParagraphLimit)
    .map((p) => ({ line: p.line, length: countCjkAndWordChars(p.clean) }));

  const sentences = [];
  const longSentences = [];
  const clauseLens = [];
  const longClauseLimit = genre === "script" ? 26 : 30;
  let longClauseCount = 0;

  for (const p of paragraphs) {
    for (const s of splitSentences(p.clean)) {
      const sLen = countCjkAndWordChars(s);
      sentences.push(sLen);
      if (sLen >= 90) {
        longSentences.push({ line: p.line, length: sLen, preview: s.slice(0, 36) + "..." });
      }
      for (const c of splitClauses(s)) {
        const cLen = countCjkAndWordChars(c);
        clauseLens.push(cLen);
        if (cLen >= longClauseLimit) longClauseCount++;
      }
    }
  }

  const lines = rawText.split(/\r?\n/);
  const emDashHits = [];
  const longParenHits = [];
  const degreeSplitHits = [];
  const exclamationHits = [];
  const emojiHits = [];
  let boldCount = 0;
  let inCodeBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (line.includes("——") || line.includes("--")) {
      if (line.includes("——")) emDashHits.push({ line: lineNo });
    }
    // 检出 ≥15 字中文解释括号（排除纯英文字母/引用缩写）
    const parenRe = /[（(]([^）)]{15,})[）)]/g;
    for (const m of line.matchAll(parenRe)) {
      const inner = m[1];
      const cjkCount = (inner.match(/[\u4e00-\u9fff]/g) || []).length;
      if (cjkCount >= 10) {
        longParenHits.push({ line: lineNo, length: inner.length, preview: inner.slice(0, 28) + "..." });
      }
    }
    // 检出 "0 °C" 这种在 Word 易被拆行的温度空格写法（建议使用 ℃ 或不间断空格）
    if (/\d\s+°C\b/.test(line)) {
      degreeSplitHits.push({ line: lineNo });
    }
    if (/[！!]/.test(line) && !line.trim().startsWith("!")) {
      exclamationHits.push({ line: lineNo });
    }
    const emojis = line.match(EMOJI_RE);
    if (emojis) {
      emojiHits.push({ line: lineNo, count: emojis.length });
    }
    const boldMatches = line.match(/\*\*[^*]+\*\*/g);
    if (boldMatches) boldCount += boldMatches.length;
  }

  const tier1SlopHits = findWordHitsWithLines(rawText, TIER1_SLOP_WORDS);
  const translationeseHits = findWordHitsWithLines(rawText, TRANSLATIONESE_WORDS);

  const mechStarterHits = paragraphs
    .filter((p) => MECH_PARA_STARTERS.some((st) => p.clean.startsWith(st)))
    .map((p) => ({ line: p.line, starter: MECH_PARA_STARTERS.find((st) => p.clean.startsWith(st)) }));

  const connectorStats = {};
  for (const w of RHYTHM_CONNECTORS) {
    const count = countOccurrences(allClean, w);
    connectorStats[w] = { count, perThousand: round(count * perK, 2) };
  }

  const rhythmWarnings = [];
  if (totalChars >= 400) {
    if (connectorStats["不过"].perThousand > 0.8 && connectorStats["不过"].count >= 3) {
      rhythmWarnings.push(`"不过" 出现偏密（${connectorStats["不过"].count} 次，${connectorStats["不过"].perThousand}/千字），注意看看是不是换掉了“然而”后全改成了“不过”`);
    }
    if (connectorStats["随后"].perThousand > 0.6 && connectorStats["随后"].count >= 3) {
      rhythmWarnings.push(`"随后" 密度偏高（${connectorStats["随后"].count} 次，${connectorStats["随后"].perThousand}/千字），建议改用主语或具体操作起句`);
    }
    if (connectorStats["构筑"].count >= 3) {
      rhythmWarnings.push(`"构筑" 出现 ${connectorStats["构筑"].count} 次，科研论文建议多用“构建/合成/制备”`);
    }
    const emotionCount =
      connectorStats["遗憾的是"].count +
      connectorStats["令人欣喜的是"].count +
      connectorStats["有意思的是"].count;
    if (emotionCount * perK > 1.5 && emotionCount >= 3) {
      rhythmWarnings.push(`情绪过渡词（遗憾的是/令人欣喜的是/有意思的是）出现 ${emotionCount} 次，建议仅保留在关键转折处`);
    }
  }

  const boldDensityPerK = round(boldCount * perK, 2);
  const boldOverload = genre === "prose" && boldCount >= 8 && boldDensityPerK > 12;

  const avgSentenceLen = sentences.length
    ? round(sentences.reduce((a, b) => a + b, 0) / sentences.length, 1)
    : 0;
  const medianSentenceLen = round(median(sentences), 1);
  const p75SentenceLen = round(percentile(sentences, 75), 1);
  const longSentenceRatio = sentences.length ? round((longSentences.length / sentences.length) * 100, 1) : 0;
  const medianClauseLen = round(median(clauseLens), 1);
  const longClauseRatio = clauseLens.length ? round((longClauseCount / clauseLens.length) * 100, 1) : 0;

  const issueCount =
    tier1SlopHits.length +
    translationeseHits.length +
    emDashHits.length +
    longParenHits.length +
    degreeSplitHits.length +
    emojiHits.length +
    (genre === "prose" ? exclamationHits.length : 0) +
    longParagraphs.length +
    longSentences.length +
    rhythmWarnings.length +
    (boldOverload ? 1 : 0);

  return {
    genre,
    metrics: {
      issueCount,
      totalChars,
      paragraphCount: paragraphs.length,
      medianParagraphLen: round(median(paraLens), 1),
      avgSentenceLen,
      medianSentenceLen,
      p75SentenceLen,
      longSentenceRatio,
      medianClauseLen,
      longClauseRatio,
      emDashCount: emDashHits.length,
      longParenCount: longParenHits.length,
      tier1SlopCount: tier1SlopHits.length,
      translationeseCount: translationeseHits.length,
      degreeSplitCount: degreeSplitHits.length,
      exclamationCount: exclamationHits.length,
      emojiCount: emojiHits.reduce((a, b) => a + b.count, 0),
      boldDensityPerK,
    },
    findings: {
      tier1SlopHits,
      translationeseHits,
      emDashHits,
      longParenHits,
      degreeSplitHits,
      exclamationHits: genre === "prose" ? exclamationHits : [],
      emojiHits,
      longParagraphs,
      longSentences,
      mechStarterHits,
      rhythmWarnings,
      boldOverload,
    },
    connectors: connectorStats,
  };
}

export function computeCorpusBaseline(dirPath) {
  const absDir = resolve(dirPath);
  const entries = readdirSync(absDir);
  const files = entries
    .filter((name) => {
      const lower = name.toLowerCase();
      if (lower === "readme.md" || lower.startsWith(".")) return false;
      const ext = extname(lower);
      if (ext !== ".md" && ext !== ".txt") return false;
      return statSync(join(absDir, name)).isFile();
    })
    .map((name) => join(absDir, name));

  if (!files.length) {
    return {
      dir: absDir,
      fileCount: 0,
      message: "未找到可统计的 .md 或 .txt 语料文件（已自动忽略 README.md）。请放入本方向公开论文纯文本后重试。",
    };
  }

  let totalChars = 0;
  const allParaLens = [];
  const allSentenceLens = [];
  const allClauseLens = [];
  let totalEmDash = 0;
  let totalLongParen = 0;
  const connectorTotals = Object.fromEntries(RHYTHM_CONNECTORS.map((w) => [w, 0]));

  for (const f of files) {
    const raw = readFileSync(f, "utf8");
    const paras = splitParagraphsWithLines(raw);
    const clean = paras.map((p) => p.clean).join("\n");
    totalChars += countCjkAndWordChars(clean);
    for (const p of paras) {
      allParaLens.push(countCjkAndWordChars(p.clean));
      for (const s of splitSentences(p.clean)) {
        allSentenceLens.push(countCjkAndWordChars(s));
        for (const c of splitClauses(s)) {
          allClauseLens.push(countCjkAndWordChars(c));
        }
      }
    }
    const r = analyzeText(raw, { genre: "prose" });
    totalEmDash += r.metrics.emDashCount;
    totalLongParen += r.metrics.longParenCount;
    for (const w of RHYTHM_CONNECTORS) {
      connectorTotals[w] += r.connectors[w].count;
    }
  }

  const perK = totalChars > 0 ? 1000 / totalChars : 0;
  const longSentCount = allSentenceLens.filter((n) => n >= 90).length;
  const longClauseCount = allClauseLens.filter((n) => n >= 30).length;
  const connectorDensity = {};
  for (const w of RHYTHM_CONNECTORS) {
    connectorDensity[w] = {
      count: connectorTotals[w],
      perThousand: round(connectorTotals[w] * perK, 2),
    };
  }

  return {
    dir: absDir,
    fileCount: files.length,
    totalChars,
    paragraphMedian: round(median(allParaLens), 1),
    paragraphP75: round(percentile(allParaLens, 75), 1),
    sentenceMedian: round(median(allSentenceLens), 1),
    sentenceP75: round(percentile(allSentenceLens, 75), 1),
    longSentenceRatio: allSentenceLens.length ? round((longSentCount / allSentenceLens.length) * 100, 1) : 0,
    clauseMedian: round(median(allClauseLens), 1),
    longClauseRatio: allClauseLens.length ? round((longClauseCount / allClauseLens.length) * 100, 1) : 0,
    emDashTotal: totalEmDash,
    longParenTotal: totalLongParen,
    connectors: connectorDensity,
  };
}

function formatCheckReport(filePath, res) {
  const m = res.metrics;
  const f = res.findings;
  const out = [];
  out.push(`=== 文字与排版去 AI 味检查报告 (${res.genre}) ===`);
  out.push(`目标文件: ${filePath}`);
  out.push(
    `总字数: ${m.totalChars} | 段落数: ${m.paragraphCount} (中位 ${m.medianParagraphLen} 字) | 待改问题数 issueCount: ${m.issueCount}`
  );
  out.push(
    `句长: 均值 ${m.avgSentenceLen} 字 / 中位 ${m.medianSentenceLen} 字 / P75 ${m.p75SentenceLen} 字 / ≥90字占比 ${m.longSentenceRatio}%`
  );
  out.push(`逗号之间长度: 中位 ${m.medianClauseLen} 字 / 长分句占比 ${m.longClauseRatio}%`);

  if (f.tier1SlopHits.length) {
    out.push(`[网络词/官腔词] (${f.tier1SlopHits.length} 处): ` + f.tier1SlopHits.map((h) => `L${h.line}:${h.word}`).join(", "));
  }
  if (f.translationeseHits.length) {
    out.push(`[翻译腔/生硬直译词] (${f.translationeseHits.length} 处): ` + f.translationeseHits.map((h) => `L${h.line}:${h.word}`).join(", "));
  }
  if (f.emDashHits.length) {
    out.push(`[双破折号] (${f.emDashHits.length} 处): ` + f.emDashHits.map((h) => `L${h.line}`).join(", "));
  }
  if (f.longParenHits.length) {
    out.push(
      `[长中文解释括号] (${f.longParenHits.length} 处): ` +
        f.longParenHits.map((h) => `L${h.line}(${h.length}字:${h.preview})`).join("; ")
    );
  }
  if (f.degreeSplitHits.length) {
    out.push(`[温度单位断行风险 "0 °C"] (${f.degreeSplitHits.length} 处): ` + f.degreeSplitHits.map((h) => `L${h.line}`).join(", "));
  }
  if (f.exclamationHits.length) {
    out.push(`[正文感叹号] (${f.exclamationHits.length} 处): ` + f.exclamationHits.map((h) => `L${h.line}`).join(", "));
  }
  if (f.emojiHits.length) {
    out.push(`[表情符号] (${m.emojiCount} 个): ` + f.emojiHits.map((h) => `L${h.line}`).join(", "));
  }
  if (f.longParagraphs.length) {
    out.push(`[超长文字墙] (${f.longParagraphs.length} 段): ` + f.longParagraphs.map((h) => `L${h.line}(${h.length}字)`).join(", "));
  }
  if (f.longSentences.length) {
    out.push(
      `[≥90字超长句] (${f.longSentences.length} 句): ` +
        f.longSentences.map((h) => `L${h.line}(${h.length}字:${h.preview})`).join("; ")
    );
  }
  for (const w of f.rhythmWarnings) {
    out.push(`[连接词密度提醒] ${w}`);
  }
  if (f.boldOverload) {
    out.push(`[加粗偏多] 加粗密度 ${m.boldDensityPerK}/千字，学术正文建议减少加粗`);
  }
  if (m.issueCount === 0) {
    out.push("结果: 未检出明显字面和排版毛病，可以进入换眼光复查和默念终检。");
  }
  return out.join("\n");
}

function formatBaselineReport(res) {
  if (res.fileCount === 0) return res.message;
  const out = [];
  out.push(`=== 个人课题语料风格基线 ===`);
  out.push(`目录: ${res.dir}`);
  out.push(`统计文件数: ${res.fileCount} 篇 | 有效总字数: ${res.totalChars} 字`);
  out.push(`段落长度: 中位 ${res.paragraphMedian} 字 / P75 ${res.paragraphP75} 字`);
  out.push(`句子长度: 中位 ${res.sentenceMedian} 字 / P75 ${res.sentenceP75} 字 / ≥90字占比 ${res.longSentenceRatio}%`);
  out.push(`逗号分句: 中位 ${res.clauseMedian} 字 / ≥30字占比 ${res.longClauseRatio}%`);
  out.push(`双破折号总计: ${res.emDashTotal} 次 | 长中文括号总计: ${res.longParenTotal} 处`);
  out.push(`常用连接词千字密度:`);
  for (const [word, stat] of Object.entries(res.connectors)) {
    if (stat.count > 0) out.push(`  - ${word}: ${stat.count} 次 (${stat.perThousand}/千字)`);
  }
  return out.join("\n");
}

function runCli(argv) {
  const args = argv.slice(2);
  const cmd = args[0];
  const jsonFlag = args.includes("--json");
  const genreIdx = args.indexOf("--genre");
  const genre = genreIdx !== -1 && args[genreIdx + 1] ? args[genreIdx + 1] : "prose";

  if (cmd === "check" && args[1]) {
    const target = resolve(args[1]);
    const raw = readFileSync(target, "utf8");
    const res = analyzeText(raw, { genre });
    console.log(jsonFlag ? JSON.stringify(res, null, 2) : formatCheckReport(target, res));
    return;
  }
  if (cmd === "baseline" && args[1]) {
    const res = computeCorpusBaseline(args[1]);
    console.log(jsonFlag ? JSON.stringify(res, null, 2) : formatBaselineReport(res));
    return;
  }
  console.error(
    "用法:\n  node check-ai-slop.mjs check <file.md|.txt> [--genre prose|script|record] [--json]\n  node check-ai-slop.mjs baseline <corpus-dir> [--json]"
  );
  process.exit(1);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli(process.argv);
}
