/** Self-contained novice-friendly mobile web remote UI (/api/workbench-v2/remote/ui). */
import { renderMobileUiScript } from "./mobile-ui-script.ts";

export function renderMobileRemoteHtml(apiPrefix = "/api/workbench-v2", opts: { ticketExpired?: boolean } = {}): string {
  const safePrefix = apiPrefix.replace(/["'<>\\]/g, "");
  const ticketExpiredHint = opts.ticketExpired === true
    ? `<p class="muted" style="color:var(--warn)">⚠️ 该扫码门票已过期或已被使用，请在电脑端重新点一次「📱 手机扫码」生成新二维码，或手动粘贴访问密钥。</p>`
    : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>DSH 外骨骼工作台 · 手机遥控</title>
<style>
  :root {
    --bg: #f5f6f8; --card: #ffffff; --text: #1f2329; --muted: #646a73;
    --border: rgba(0,0,0,.1); --primary: #3370ff; --ok: #16a34a; --warn: #d97706; --err: #dc2626;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #111318; --card: #1b1e26; --text: #f2f3f5; --muted: #a3a8b3;
      --border: rgba(255,255,255,.12); --primary: #5b8cff;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); padding: 14px 14px 36px; }
  .wrap { max-width: 580px; margin: 0 auto; display: grid; gap: 12px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px; display: grid; gap: 10px; }
  .head, .between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  h1 { font-size: 17px; margin: 0; }
  h2 { font-size: 15px; margin: 0; }
  .muted { color: var(--muted); font-size: 13px; line-height: 1.5; margin: 0; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .stat { border: 1px solid var(--border); border-radius: 10px; padding: 8px 6px; text-align: center; }
  .stat b { display: block; font-size: 18px; }
  .stat span { font-size: 12px; color: var(--muted); }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button, .btn-link { font-size: 14px; font-weight: 600; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--text); padding: 9px 13px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
  button.primary { background: var(--primary); color: #fff; border-color: transparent; }
  button.warn { color: var(--warn); }
  button:disabled { opacity: .5; }
  input, textarea, select { width: 100%; font-size: 14px; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-family: inherit; }
  .qbox { border: 1px solid var(--border); border-radius: 10px; padding: 10px; display: grid; gap: 8px; }
  .msg { padding: 10px 12px; border-radius: 10px; background: rgba(51,112,255,.1); font-size: 13px; white-space: pre-wrap; line-height: 1.5; }
  .pill { font-size: 12px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); }
  .pill.ok { color: var(--ok); border-color: rgba(22,163,74,.35); background: rgba(22,163,74,.08); }
  .toast { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 99; max-width: min(92vw, 540px); padding: 10px 14px; border-radius: 12px; background: #1f2329; color: #fff; font-size: 13px; box-shadow: 0 8px 24px rgba(0,0,0,.22); }
  .toast.err { background: var(--err); }
  .preview-wrap { border: 1px solid var(--border); border-radius: 12px; overflow: hidden; display: grid; gap: 6px; padding: 8px; }
  .preview-wrap iframe { width: 100%; height: 340px; border: 0; border-radius: 8px; background: #fff; }
  .dlg-list { max-height: 200px; overflow-y: auto; display: grid; gap: 6px; }
  .dlg-item { font-size: 12px; padding: 7px 9px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border); white-space: pre-wrap; line-height: 1.45; }
  .hidden { display: none; }
</style>
</head>
<body>
<div id="topToast" class="toast hidden"></div>
<div class="wrap">
  <div class="head">
    <h1>📱 DSH 外骨骼 · 手机遥控</h1>
    <button id="refreshBtn" type="button">🔄 刷新</button>
  </div>

  <div id="authCard" class="card hidden">
    <h2>需要输入访问密钥</h2>
    ${ticketExpiredHint}
    <p class="muted">请到电脑端右下角「🦾 外骨骼 → 📱 手机遥控」复制访问密钥，或直接扫面板上的二维码打开。</p>
    <input id="tokenInput" type="password" placeholder="粘贴外骨骼工作台访问密钥…" />
    <button id="unlockBtn" type="button" class="primary">解锁并连接</button>
  </div>

  <div id="mainArea" class="wrap hidden">
    <div class="card">
      <div class="head">
        <h2 id="wsTitle">当前工作区</h2>
        <span id="runTag" class="muted"></span>
      </div>
      <select id="wsSelect" aria-label="切换工作区"></select>
      <div class="stats">
        <div class="stat"><b id="cProg">0</b><span>干活中</span></div>
        <div class="stat"><b id="cRev">0</b><span>等验收</span></div>
        <div class="stat"><b id="cBack">0</b><span>排队中</span></div>
        <div class="stat"><b id="cDone">0</b><span>已完成</span></div>
      </div>
      <div class="row">
        <button id="pauseBtn" type="button"></button>
        <button id="restartBtn" type="button">⚡ 安全重启</button>
        <button id="reincarnateBtn" type="button">♻️ 主控转生</button>
      </div>
    </div>

    <div id="companionCard" class="card">
      <div class="head">
        <h2>📡 无线移动伴侣</h2>
        <span id="compStatus" class="pill">⚪ 未连接</span>
      </div>
      <div id="compDevice" class="muted"></div>
      <p id="compSummary" class="muted"></p>
      <div id="compCaps" class="row"></div>
      <div class="row">
        <button id="scanPhoneBtn" type="button">🔍 扫描局域网手机</button>
      </div>
    </div>

    <div class="card">
      <h2>🔔 待拍板与安全审批</h2>
      <div id="approvalsList"></div>
      <div id="questionsList"></div>
    </div>

    <div class="card">
      <h2>💬 跟 AI 许愿或派单</h2>
      <textarea id="wishInput" rows="2" placeholder="直接打字：比如「把确认按钮改成绿色」…"></textarea>
      <div class="row">
        <button id="sendWishBtn" type="button" class="primary">直接告诉总控 AI</button>
        <button id="sendUrgentBtn" type="button" class="warn">⚡ 插队急单</button>
        <button id="sendDraftBtn" type="button">📝 记入草稿</button>
        <button id="sendTicketBtn" type="button">📋 记成待办</button>
      </div>
      <div id="replyBox" class="msg hidden"></div>
    </div>

    <div class="card">
      <h2>📸 拍照传图与 🏔 预览沙盘</h2>
      <div class="row">
        <input id="photoLabel" placeholder="可选：图片说明（如 现场报错截图）" />
        <input id="photoInput" type="file" accept="image/*" capture="environment" class="hidden" />
        <button id="pickPhotoBtn" type="button">📸 拍照/选图传沙盘</button>
      </div>
      <div id="previewsList"></div>
      <div id="previewFrameWrap" class="preview-wrap hidden">
        <div class="between">
          <span class="muted">沙盘同源实时预览</span>
          <button id="closePreviewBtn" type="button">收起预览</button>
        </div>
        <iframe id="previewFrame" title="沙盘实时预览"></iframe>
      </div>
    </div>

    <div id="dialogueCard" class="card">
      <div class="between">
        <h2>🗣️ 多角色对话</h2>
        <button id="dlgRefreshBtn" type="button">刷新消息</button>
      </div>
      <select id="dlgTarget" aria-label="选择对话角色"></select>
      <div id="dlgList" class="dlg-list"></div>
      <div class="row">
        <input id="dlgInput" placeholder="给当前选中角色或工单发句话…" />
        <button id="dlgSendBtn" type="button" class="primary">发送</button>
      </div>
    </div>
  </div>
</div>

<script>
${renderMobileUiScript(safePrefix)}
</script>
</body>
</html>`;
}
