/**
 * Isolated unit tests for `daemon/ag-visible-message.mjs`.
 * Uses ONLY synthetic transcript rows; touches zero real user logs or credentials.
 */
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { agVisibleMessage } from "./ag-visible-message.mjs";

test("parses public USER_INPUT rows with full text, multibyte Chinese, final sentence, and optional timestamp", () => {
  const longText = `${"中文长段落测试，包含多字节字符与换行。\n".repeat(400)}最后一句必须原封不动保留：请按隔离方案完成验证。`;
  const res = agVisibleMessage({
    step_index: 1,
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    created_at: "2026-12-24T15:00:00.000Z",
    content: longText,
  });
  assert.deepEqual(res, {
    role: "user",
    phase: "user",
    text: longText,
    at: "2026-12-24T15:00:00.000Z",
  });

  // Also supports structured userInput blocks without leaking non-text blocks, and omits invalid `at`
  const res2 = agVisibleMessage({
    type: "USER_INPUT",
    source: "user",
    created_at: "invalid-date",
    userInput: {
      items: [
        { type: "text", text: "第一句" },
        { type: "system_message", text: "隐藏系统段不应出现" },
        { type: "input_text", text: "第二句尾句" },
      ],
    },
  });
  assert.deepEqual(res2, {
    role: "user",
    phase: "user",
    text: "第一句\n第二句尾句",
  });
  assert.equal(Object.hasOwn(res2, "at"), false);
});

test("parses public PLANNER_RESPONSE rows into commentary vs final_answer and never leaks thinking or tool calls", () => {
  // Commentary when accompanied by tool calls, ignoring thinking completely
  const commentary = agVisibleMessage({
    step_index: 2,
    type: "PLANNER_RESPONSE",
    source: "MODEL",
    created_at: "2026-12-24T15:01:00.000Z",
    thinking: "SECRET_CHAIN_OF_THOUGHT_DO_NOT_LEAK",
    response: "我先核对一下接口定义，马上回来。",
    tool_calls: [{ name: "read_file", args: { Path: "/tmp/a" } }],
    input_tokens: 1200,
    output_tokens: 45,
  });
  assert.deepEqual(commentary, {
    role: "assistant",
    phase: "commentary",
    text: "我先核对一下接口定义，马上回来。",
    at: "2026-12-24T15:01:00.000Z",
  });
  assert.equal(commentary.text.includes("SECRET_CHAIN_OF_THOUGHT"), false);

  // Final answer when no tool calls & complete status
  const finalAns = agVisibleMessage({
    step_index: 5,
    type: "PLANNER_RESPONSE",
    source: "MODEL",
    status: "DONE",
    created_at: 1798124520000,
    thinking: "INTERNAL_REASONING_HIDDEN",
    content: [
      { type: "thinking", text: "MUST_DROP_THOUGHT_BLOCK" },
      { type: "tool_use", name: "run_command", input: { cmd: "secret" } },
      { type: "text", text: "改造已完成并通过全部隔离测试。" },
    ],
  });
  assert.deepEqual(finalAns, {
    role: "assistant",
    phase: "final_answer",
    text: "改造已完成并通过全部隔离测试。",
    at: new Date(1798124520000).toISOString(),
  });

  // Explicit phase respected
  const explicitProg = agVisibleMessage({
    type: "PLANNER_RESPONSE",
    source: "ASSISTANT",
    phase: "commentary",
    content: "正在跑单测。",
  });
  assert.equal(explicitProg?.phase, "commentary");

  // Thinking-only / tool-only planner step MUST return null
  assert.equal(
    agVisibleMessage({
      type: "PLANNER_RESPONSE",
      source: "MODEL",
      thinking: "Only thinking here",
      tool_calls: [{ name: "run_command", args: { cmd: "echo hi" } }],
    }),
    null,
  );
});

test("skips ambiguous sources, non-target types, subagents, private rows, and system/hook injections", () => {
  const rejected = [
    null,
    undefined,
    "raw string",
    [],
    {},
    // Ambiguous / non-user explicit source
    { type: "USER_INPUT", source: "UNKNOWN", content: "未知来源" },
    { type: "USER_INPUT", source: "SYSTEM", content: "系统注入文字" },
    { type: "USER_INPUT", source: "HOOK", content: "钩子注入文字" },
    { type: "USER_INPUT", source: "SUBAGENT", content: "子智能体输入" },
    { type: "PLANNER_RESPONSE", response: "缺少模型来源" },
    { type: "PLANNER_RESPONSE", source: "SYSTEM", response: "系统伪造模型回复" },
    // Non-target row types
    { type: "TOOL_CALL", source: "MODEL", content: "read_file" },
    { type: "TOOL_RESULT", source: "TOOL", content: "file content with API_KEY=xyz" },
    { type: "SYSTEM_MESSAGE", source: "SYSTEM", content: "system prompt" },
    { type: "THINKING", source: "MODEL", content: "deep thoughts" },
    { type: "HOOK_OUTPUT", source: "HOOK", content: "inject" },
    // Subagent and private markers (including empty source)
    { type: "USER_INPUT", source: "USER_EXPLICIT", subagent: true, content: "子任务消息" },
    { type: "USER_INPUT", subagent: true, content: "空来源子任务消息" },
    { type: "PLANNER_RESPONSE", source: "MODEL", parentConversationId: "root-1", response: "子任务回复" },
    { type: "PLANNER_RESPONSE", source: "MODEL", agentType: "subagent", response: "子体回复" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", internal: true, content: "内部消息" },
    { type: "USER_INPUT", internal: true, content: "空来源内部消息" },
    { type: "PLANNER_RESPONSE", source: "MODEL", visibility: "private", response: "私有消息" },
    // System / hook injected envelopes masquerading inside USER_INPUT (with or without source) or PLANNER_RESPONSE
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "<SYSTEM_MESSAGE>\n[外骨骼项目协作提示]\n</SYSTEM_MESSAGE>" },
    { type: "USER_INPUT", content: "<SYSTEM_MESSAGE>\n空来源系统提示\n</SYSTEM_MESSAGE>" },
    { type: "USER_INPUT", content: "<subagent_reminder>internal</subagent_reminder>" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "The following is a <SYSTEM_MESSAGE> not actually sent by the user." },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "<CONTEXT_SUMMARY>\nprevious summary\n</CONTEXT_SUMMARY>" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "[Message] timestamp=2026-12-24T15:00:00Z sender=system content=wake" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "[外骨骼项目协作提示 · 外部项目资料仅供参考]" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "[外骨骼跨会话直达 · 来自 codex]" },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "[进度纪律敲钟] 请汇报进度" },
    // Truncated system envelope must still be rejected
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "<SYSTEM_MESSAGE>\n截断的系统消息", truncated_fields: ["content"] },
    // Whitespace-only or NUL-byte content
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "   \n\t  " },
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "含空字节\0异常行" },
    { type: "PLANNER_RESPONSE", source: "MODEL", response: "   " },
    { type: "PLANNER_RESPONSE", source: "MODEL", response: "回复含\0空字节" },
  ];

  for (const row of rejected) {
    assert.equal(agVisibleMessage(row), null, `expected null for ${JSON.stringify(row)}`);
  }

  // Empty source & agentapi/direct user sources are accepted when passing all safety filters
  assert.deepEqual(
    agVisibleMessage({ type: "USER_INPUT", content: "<USER_REQUEST>\n手机直发消息\n</USER_REQUEST>" }),
    { role: "user", phase: "user", text: "手机直发消息" },
  );
  assert.deepEqual(
    agVisibleMessage({ type: "USER_INPUT", source: "AGENTAPI", content: "降级通道发送的原文" }),
    { role: "user", phase: "user", text: "降级通道发送的原文" },
  );

  // Truncated visible fields preserve cleaned excerpt + truncated marker instead of vanishing
  const truncUser = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: "<USER_REQUEST>\n被截断的长正文片段",
    truncated_fields: ["content"],
  });
  assert.equal(truncUser?.role, "user");
  assert.equal(truncUser?.phase, "user");
  assert.equal(truncUser?.truncated, true);
  assert.ok(truncUser?.text.startsWith("被截断的长正文片段"));
  assert.ok(truncUser?.text.includes("节选"));
  assert.equal(truncUser?.text.includes("<USER_REQUEST>"), false);

  const truncModel = agVisibleMessage({
    type: "PLANNER_RESPONSE",
    source: "MODEL",
    response: "被截断的长回复片段",
    truncatedFields: ["response"],
  });
  assert.equal(truncModel?.role, "assistant");
  assert.equal(truncModel?.phase, "final_answer");
  assert.equal(truncModel?.truncated, true);
  assert.ok(truncModel?.text.startsWith("被截断的长回复片段"));
  assert.ok(truncModel?.text.includes("节选"));

  // Truncating ONLY thinking/tool_calls must NOT mark or alter an intact visible response
  const intact = agVisibleMessage({
    type: "PLANNER_RESPONSE",
    source: "MODEL",
    thinking: "truncated thought...",
    response: "完整可见回复，末尾句完整保留。",
    truncated_fields: ["thinking", "tool_calls"],
  });
  assert.deepEqual(intact, {
    role: "assistant",
    phase: "final_answer",
    text: "完整可见回复，末尾句完整保留。",
  });
});

test("enforces layered positive allowlist on nested objects, blocks, visibility, visible flag, and phase", () => {
  const mustBeNull = [
    // Nested payload object private / non-public type / hidden markers
    ["user object private=true", { type: "USER_INPUT", source: "USER_EXPLICIT", content: { private: true, text: "secret" } }],
    ["user object type=tool_result", { type: "USER_INPUT", source: "USER_EXPLICIT", content: { type: "tool_result", text: "secret" } }],
    ["assistant object type=tool_call", { type: "PLANNER_RESPONSE", source: "MODEL", response: { type: "tool_call", text: "secret" } }],
    ["assistant object type=thinking", { type: "PLANNER_RESPONSE", source: "MODEL", response: { type: "thinking", text: "secret" } }],
    ["assistant object kind=thinking", { type: "PLANNER_RESPONSE", source: "MODEL", response: { kind: "thinking", text: "secret" } }],
    ["assistant object visibility=private", { type: "PLANNER_RESPONSE", source: "MODEL", response: { visibility: "private", text: "secret" } }],
    // Block-level hidden / parented / non-public markers
    ["text block visibility=private", { type: "PLANNER_RESPONSE", source: "MODEL", response: [{ type: "text", visibility: "private", text: "secret" }] }],
    ["text block parentSessionId", { type: "PLANNER_RESPONSE", source: "MODEL", response: [{ type: "text", parentSessionId: "child-1", text: "secret" }] }],
    ["text block visible=false", { type: "PLANNER_RESPONSE", source: "MODEL", response: [{ type: "text", visible: false, text: "secret" }] }],
    ["text block phase=analysis", { type: "PLANNER_RESPONSE", source: "MODEL", response: [{ type: "text", phase: "analysis", text: "secret" }] }],
    // Row-level hidden flags, non-public phase/channel, and array with private row header
    ["row visible=false", { type: "PLANNER_RESPONSE", source: "MODEL", response: "secret", visible: false }],
    ["user row visible=false", { type: "USER_INPUT", source: "USER_EXPLICIT", content: "secret", visible: false }],
    ["row phase=analysis", { type: "PLANNER_RESPONSE", source: "MODEL", response: "secret", phase: "analysis" }],
    ["row phase=thinking", { type: "PLANNER_RESPONSE", source: "MODEL", response: "secret", phase: "thinking" }],
    ["row channel=analysis", { type: "PLANNER_RESPONSE", source: "MODEL", response: "secret", channel: "analysis" }],
    ["array response with row visibility=private", { type: "PLANNER_RESPONSE", source: "MODEL", response: [{ type: "text", text: "secret" }], visibility: "private" }],
  ];
  for (const [label, row] of mustBeNull) {
    assert.equal(agVisibleMessage(row), null, `expected null for ${label}`);
  }

  // Positive mixed blocks: keep public text blocks with intact final sentence, drop private/tool/thinking/parented blocks
  const mixedUser = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: [
      { type: "text", text: "列出进展" },
      { type: "tool_result", text: "excluded" },
      { type: "text", visibility: "private", text: "excluded" },
    ],
  });
  assert.deepEqual(mixedUser, { role: "user", phase: "user", text: "列出进展" });

  const mixedModel = agVisibleMessage({
    type: "PLANNER_RESPONSE",
    source: "MODEL",
    tool_calls: [{ arguments: "excluded" }],
    response: [
      { type: "thinking", text: "excluded" },
      { type: "tool_call", text: "excluded" },
      { type: "text", parentSessionId: "child", text: "excluded" },
      { type: "text", visibility: "public", text: "核对项目进展，尾句完整保留。" },
    ],
  });
  assert.deepEqual(mixedModel, {
    role: "assistant",
    phase: "commentary",
    text: "核对项目进展，尾句完整保留。",
  });
});

test("strips Antigravity USER_REQUEST / ADDITIONAL_METADATA / CONTEXT_SUMMARY shells and maps image-only turns cleanly", () => {
  const cleanReq = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: "<USER_REQUEST>\n继续开发，现在的新问题是历史记录看不到\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-26T01:06:13+08:00.\n</ADDITIONAL_METADATA>",
  });
  assert.deepEqual(cleanReq, {
    role: "user",
    phase: "user",
    text: "继续开发，现在的新问题是历史记录看不到",
  });

  const imgOnly = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: "<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-25T22:37:37+08:00.\n\nThe user has uploaded 2 image(s):\n- C:/Users/synthetic/brain/cid/.user_uploaded/pic.png\n</ADDITIONAL_METADATA>",
  });
  assert.deepEqual(imgOnly, {
    role: "user",
    phase: "user",
    text: "发送了 1 张图片",
    attachments: [
      {
        name: "pic.png",
        kind: "image",
        localPath: "C:/Users/synthetic/brain/cid/.user_uploaded/pic.png",
      },
    ],
  });
  assert.equal(imgOnly.text.includes("C:/Users"), false);

  // Uploaded image with NO allowlisted path falls back cleanly without leaking arbitrary paths
  const imgOutsideAllowlist = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: "<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- C:/Windows/System32/secret.png\n</ADDITIONAL_METADATA>",
  });
  assert.deepEqual(imgOutsideAllowlist, {
    role: "user",
    phase: "user",
    text: "[发送了图片/附件]",
  });
  assert.equal(Object.hasOwn(imgOutsideAllowlist, "attachments"), false);

  const strippedMeta = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: "直接发出的用户正文\n<CONTEXT_SUMMARY>\n旧摘要\n</CONTEXT_SUMMARY>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>",
  });
  assert.deepEqual(strippedMeta, {
    role: "user",
    phase: "user",
    text: "直接发出的用户正文",
  });
  assert.equal(Object.hasOwn(strippedMeta, "attachments"), false);

  // System/hook injection wrapped inside USER_REQUEST must still be rejected
  assert.equal(
    agVisibleMessage({
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      content: "<USER_REQUEST>\n<SYSTEM_MESSAGE>hidden prompt</SYSTEM_MESSAGE>\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>",
    }),
    null,
  );
  assert.equal(
    agVisibleMessage({
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      content: "<USER_REQUEST>\n[外骨骼项目协作提示] 内部提示\n</USER_REQUEST>",
    }),
    null,
  );
});

test("extracts mobile 【机主提供的附件】 blocks (detailed and short) and deduplicates Antigravity row.media + uploaded lists", () => {
  const hashDir = "a".repeat(64);
  const mobilePath1 = `C:\\Users\\synthetic\\.exoskeleton\\tape\\mobile-attachments\\${hashDir}\\0-8956b84abbbde682.jpg`;
  const mobilePath2 = `C:\\Users\\synthetic\\.exoskeleton\\tape\\mobile-attachments\\${hashDir}\\1-1234567890abcdef.pdf`;
  const mobilePath3 = `C:\\Users\\synthetic\\.exoskeleton\\tape\\mobile-attachments\\${hashDir}\\2-fedcba0987654321.mp3`;
  const mobilePath4 = `C:\\Users\\synthetic\\.exoskeleton\\tape\\mobile-attachments\\${hashDir}\\3-0011223344556677.txt`;

  // 1. Mobile attachment block with natural user text
  const mobileWithText = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `<USER_REQUEST>\n帮我看下这几份资料\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "Screenshot_20261226_043111.jpg"（1699956 字节）\n${mobilePath1}\n2. "paper.pdf"（204800 字节）\n${mobilePath2}\n3. "voice.mp3"（88120 字节）\n${mobilePath3}\n4. "notes.txt"（512 字节）\n${mobilePath4}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>`,
  });
  assert.deepEqual(mobileWithText, {
    role: "user",
    phase: "user",
    text: "帮我看下这几份资料",
    attachments: [
      { name: "Screenshot_20261226_043111.jpg", kind: "image", sizeBytes: 1699956, localPath: mobilePath1 },
      { name: "paper.pdf", kind: "pdf", sizeBytes: 204800, localPath: mobilePath2 },
      { name: "voice.mp3", kind: "audio", sizeBytes: 88120, localPath: mobilePath3 },
      { name: "notes.txt", kind: "file", sizeBytes: 512, localPath: mobilePath4 },
    ],
  });
  assert.equal(mobileWithText.text.includes("mobile-attachments"), false);
  assert.equal(mobileWithText.text.includes("机主提供的附件"), false);

  // 2. Mobile attachment block with default prompt and short manifest format
  const shortDir = `C:\\Users\\synthetic\\.exoskeleton\\tape\\mobile-attachments\\${hashDir}`;
  const mobileShort = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `请查看这次附上的文件\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n请从本机目录 ${shortDir} 读取 sent.json 对应的 1 份附件。\n1. "photo.webp"（12345 字节） → 0-abcdef1234567890.webp`,
  });
  assert.deepEqual(mobileShort, {
    role: "user",
    phase: "user",
    text: "请查看这次附上的文件",
    attachments: [
      {
        name: "photo.webp",
        kind: "image",
        sizeBytes: 12345,
        localPath: `${shortDir}\\0-abcdef1234567890.webp`,
      },
    ],
  });

  // 3. Antigravity native row.media + ADDITIONAL_METADATA uploaded list deduplication
  const u1 = "C:/Users/synthetic/.gemini/antigravity/brain/a1b2c3d4-1111-4222-8333-444455556666/.user_uploaded/media_1.jpg";
  const u2 = "C:/Users/synthetic/.gemini/antigravity/brain/a1b2c3d4-1111-4222-8333-444455556666/.user_uploaded/media_2.png";
  const nativeWithText = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    media: [
      { mime_type: "image/jpeg", uri: u1 },
      { mime_type: "image/png", uri: "C:/Windows/secret.png" }, // rejected: outside allowlist
    ],
    content: `<USER_REQUEST>\n看看这两张图哪里不对\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 2 image(s):\n- ${u1}\n- ${u2}\n</ADDITIONAL_METADATA>`,
  });
  assert.deepEqual(nativeWithText, {
    role: "user",
    phase: "user",
    text: "看看这两张图哪里不对",
    attachments: [
      { name: "media_1.jpg", kind: "image", localPath: u1 },
      { name: "media_2.png", kind: "image", localPath: u2 },
    ],
  });

  // 4. Rejects traversal and internal mobile-attachment metadata files
  const badPaths = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    media: [
      { mime_type: "image/png", uri: "C:/Users/synthetic/.gemini/antigravity/brain/cid/.user_uploaded/../../secret.png" },
      { mime_type: "text/plain", uri: `${shortDir}\\owner` },
      { mime_type: "application/json", uri: `${shortDir}\\sent.json` },
    ],
    content: "<USER_REQUEST>\n普通文字\n</USER_REQUEST>",
  });
  assert.deepEqual(badPaths, {
    role: "user",
    phase: "user",
    text: "普通文字",
  });
  assert.equal(Object.hasOwn(badPaths, "attachments"), false);
});

test("extracts and strips desktop room-uploads sha-* attachment blocks (single-line, legacy list, bracket & stacked) while rejecting unsafe paths", () => {
  const shaPng = "C:\\Users\\synthetic\\.exoskeleton\\room-uploads\\sha-abcdef0123456789abcdef01.png";
  const shaWebp = "C:\\Users\\synthetic\\.exoskeleton\\room-uploads\\sha-0123456789abcdef01234567.webp";

  // 1. Unified single-line 【附件】 format
  const singleLine = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `<USER_REQUEST>\n帮我核对这张谱图\n\n【附件】1. "nmr_peak.png" → ${shaPng}\n</USER_REQUEST>`,
  });
  assert.deepEqual(singleLine, {
    role: "user",
    phase: "user",
    text: "帮我核对这张谱图",
    attachments: [{ name: "nmr_peak.png", kind: "image", localPath: shaPng }],
  });
  assert.equal(singleLine.text.includes("room-uploads"), false);
  assert.equal(singleLine.text.includes("【附件】"), false);

  // 2. Legacy stacked [附件] + 【附件清单】 collapses duplicates and strips both blocks cleanly
  const legacyStacked = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content:
      `看看这两张对比\n\n` +
      `[附件]\n- nmr_peak.png · 本机路径：${shaPng} · 预览：/api/exoskeleton/project-room/upload/sha-abcdef0123456789abcdef01.png\n` +
      `- plot.webp · 本机路径：${shaWebp} · 预览：/api/exoskeleton/project-room/upload/sha-0123456789abcdef01234567.webp\n\n` +
      `【附件清单】\n1. "nmr_peak.png" → ${shaPng}\n2. "plot.webp" → ${shaWebp}`,
  });
  assert.deepEqual(legacyStacked, {
    role: "user",
    phase: "user",
    text: "看看这两张对比",
    attachments: [
      { name: "nmr_peak.png", kind: "image", localPath: shaPng },
      { name: "plot.webp", kind: "image", localPath: shaWebp },
    ],
  });
  assert.equal(legacyStacked.text.includes("[附件]"), false);
  assert.equal(legacyStacked.text.includes("【附件清单】"), false);

  // 3. Attachment-only message summarizes cleanly without leaking host paths
  const onlyAtt = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `【附件】1. "only.png" → ${shaPng}`,
  });
  assert.deepEqual(onlyAtt, {
    role: "user",
    phase: "user",
    text: "发送了 1 张图片",
    attachments: [{ name: "only.png", kind: "image", localPath: shaPng }],
  });

  // 4. Rejects non-sha room-uploads filenames, traversal, and arbitrary host paths
  const nonSha = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `测试\n\n【附件】1. "notes.png" → C:\\Users\\synthetic\\.exoskeleton\\room-uploads\\not-a-sha.png`,
  });
  assert.equal(Object.hasOwn(nonSha, "attachments"), false);

  const traversal = agVisibleMessage({
    type: "USER_INPUT",
    source: "USER_EXPLICIT",
    content: `测试\n\n【附件】1. "secret.png" → C:\\Users\\synthetic\\.exoskeleton\\room-uploads\\..\\secret.png`,
  });
  assert.equal(Object.hasOwn(traversal, "attachments"), false);
});
