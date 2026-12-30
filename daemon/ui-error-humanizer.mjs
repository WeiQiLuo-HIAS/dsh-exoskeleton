/**
 * Single-source human-facing UI error & notice humanizer (`daemon/ui-error-humanizer.mjs`).
 *
 * Keeps raw machine/protocol fields (e.g. `confirmVersionChange: true`, `override: true`,
 * `workspaceDir`, `idempotencyKey`, `Method POST not allowed`, `ENOENT`, JS Error stacks)
 * available in structured HTTP/MCP APIs for scripts & Agents, while guaranteeing that
 * NO human-facing web surface (Cockpit Hub, Project Room, Team Swarm) ever leaks raw code
 * parameter names or AI-only instructions to end users.
 */

export function humanizeUiError(rawMsg, fallback = "") {
  var msg = String(rawMsg == null ? "" : rawMsg).trim();
  if (!msg) return String(fallback || "");

  // 1. Specific actionable protocol prompts -> clear human guidance (never ask humans to pass code flags)
  if (/confirmVersionChange|旧选择不会静默迁到新版/i.test(msg)) {
    return "目标文件在等待确认期间有新改动，请核对最新内容后再点确认继续。";
  }
  if (/请显式传\s*override\s*[:=]\s*true|\boverride\s*[:=]\s*true\b/i.test(msg)) {
    return "该项之前已有确认记录，如需更改请点确认覆盖后再提交。";
  }
  if (/confirmed\s*[:=]\s*true/i.test(msg)) {
    return "此操作需要你的手动确认，请在界面上点选确认按钮。";
  }
  if (/请(?:先)?(?:查询|读取)\s*status\b/i.test(msg)) {
    msg = msg.replace(/请(?:先)?(?:查询|读取)\s*status\b/gi, "请刷新页面查看最新进度");
  }
  if (/通过\s*project-team\.[a-z_]+/i.test(msg)) {
    return "请先核对分工确认后再发起操作。";
  }

  // 2. Network / HTTP / OS / JS runtime exceptions -> calm plain Chinese
  if (/(?:Failed to fetch|Load failed|NetworkError|fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|AbortError|ERR_NETWORK|signal timed out)/i.test(msg)) {
    return "与本地服务连接暂时波动，请稍后重试。";
  }
  if (/^Method\s+[A-Z]+\s+not\s+allowed\b/i.test(msg)) {
    return "当前操作暂不可用，请刷新页面后重试。";
  }
  if (/(?:Invalid JSON|Unexpected token|Unexpected end of JSON|JSON\.parse)/i.test(msg)) {
    return "返回数据格式异常，请刷新页面后重试。";
  }
  if (/(?:Request body too large|Payload too large|entity too large)/i.test(msg)) {
    return "提交的内容或附件过大，请精简后再试。";
  }
  if (/\bENOENT\b/i.test(msg)) {
    return "未找到对应的文件或目录，请核对后重试。";
  }
  if (/\b(?:EACCES|EPERM)\b/i.test(msg)) {
    return "没有访问该文件或目录的权限。";
  }
  if (/\bEBUSY\b/i.test(msg)) {
    return "目标文件正被其他程序占用，请稍后重试。";
  }
  if (/\bSQLITE_BUSY\b/i.test(msg)) {
    return "本地记录正在保存中，请稍后重试。";
  }
  if (/^(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError)\s*:/i.test(msg)) {
    return String(fallback || "操作未能完成，请刷新页面后重试。");
  }

  // 3. Strip AI/developer-only trailing parameter clauses and replace bare code identifiers
  msg = msg.replace(/[；;，,。]?\s*请(?:显式)?传(?:入)?\s*[a-zA-Z_][a-zA-Z0-9_]*\s*[:=]\s*(?:true|false|[^\s，,。；;]+)\s*[。.]?/gi, "。");
  msg = msg.replace(/[（(]\s*[a-zA-Z_][a-zA-Z0-9_]*\s*[:=]\s*(?:true|false)\s*[）)]/gi, "");

  var tokenMap = [
    [/\bconfirmVersionChange\b/g, "新版确认"],
    [/\bidempotencyKey\b/g, "请求号"],
    [/\bparticipantId\b/g, "群成员"],
    [/\brecipientRefs\b/g, "接收对象"],
    [/\bworkspaceDir\b/g, "项目目录"],
    [/\btargetHostId\b/g, "目标助手"],
    [/\btargetSessionId\b/g, "目标会话"],
    [/\bsessionId\b/g, "会话"],
    [/\brequestId\b/g, "请求号"],
    [/\bworkflowId\b/g, "工作流"],
    [/\bquestionId\b/g, "待确认项"],
    [/\bthreadId\b/g, "讨论线索"],
    [/\bsinceSeq\b/g, "消息位置"],
    [/\brelPath\b/g, "文件路径"],
    [/\brepoDir\b/g, "项目目录"],
    [/\btargetRef\b/g, "目标版本"],
    [/\bseatId\b/g, "成员席位"],
    [/\brunId\b/g, "当前流程"],
  ];
  for (var i = 0; i < tokenMap.length; i += 1) {
    msg = msg.replace(tokenMap[i][0], tokenMap[i][1]);
  }

  msg = msg.replace(/。{2,}/g, "。").replace(/\s{2,}/g, " ").trim();
  return msg || String(fallback || "操作暂时未能完成，请稍后重试。");
}

/**
 * Returns a self-contained ES5-compatible browser snippet defining `humanizeUiError(rawMsg, fallback)`.
 */
export function renderUiErrorHumanizerClientSnippet() {
  return `${humanizeUiError.toString()}\n`;
}
