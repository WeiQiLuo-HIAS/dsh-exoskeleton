// End-to-end regression tests for project-room full-window drag-and-drop attachments,
// AI-readable local paths in delivery/context/history, AI local-path auto-ingestion,
// in-place attachment viewer modal, and clear 【全员消息】 vs 【@你】 wake headers.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import vm from "node:vm";
import { createProjectRoom, ROOM_UPLOAD_MAX_BYTES } from "./project-room.mjs";
import { invitationBody } from "./project-room-delivery.mjs";
import { keyOf, roomAnonymousIdentity } from "./project-room-feed.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { createHttpWebServerAdapter } from "./server-helpers.mjs";
import { mountProjectRoomRoutes } from "./server-routes-ui.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const SAMPLE_PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "utf8");

function rawHttpRequest({ port, method = "GET", path = "/", headers = {}, body = null }) {
  return new Promise((resolveReq, rejectReq) => {
    const payload = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8"));
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(payload ? { "content-length": String(payload.length) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          let json = null;
          try { json = JSON.parse(buf.toString("utf8")); } catch {}
          resolveReq({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer: buf,
            text: buf.toString("utf8"),
            json,
          });
        });
      },
    );
    req.on("error", rejectReq);
    if (payload) req.write(payload);
    req.end();
  });
}

async function bootRoomHttpFixture() {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-room-att-"));
  const wsDir = join(exoHome, "chem-project");
  mkdirSync(wsDir, { recursive: true });

  const agSid = randomUUID();
  const cxSid = randomUUID();
  const dshSid = "dsh-lab-01";
  const ids = {
    ag: keyOf("antigravity", agSid),
    cx: keyOf("codex", cxSid),
    dsh: keyOf("dsh", dshSid),
  };
  const sids = { agSid, cxSid, dshSid };

  const timelineEvents = [
    {
      id: randomUUID(),
      actor: "antigravity",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: agSid, team: { action: "discuss", note: "反重力已就位" } },
    },
    {
      id: randomUUID(),
      actor: "codex",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: cxSid, team: { action: "discuss", note: "Codex已就位" } },
    },
  ];
  const relaySent = [];
  const codexSent = [];

  const relay = mountSessionRelayRoutes(
    { register: () => () => {} },
    { exoHome, allowWake: () => ({ allowed: false }), getAntigravityApi: () => null, codexReturnEnabled: false },
  );
  const catalog = [
    { id: agSid, hostId: "antigravity", workspaceDir: wsDir, title: "反重力主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { id: cxSid, hostId: "codex", workspaceDir: wsDir, title: "Codex观察员", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { id: dshSid, hostId: "dsh", workspaceDir: wsDir, title: "DSH实验窗", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];
  const relayFacade = {
    listAllSessions: async ({ hostId }) => ({ ok: true, directoryComplete: true, sessions: catalog.filter((x) => x.hostId === hostId) }),
    roomLetters: (ws) => relay.roomLetters(ws),
    getFullDelivery: (args) => relay.getFullDelivery(args),
    ackDelivery: (args) => relay.ackDelivery(args),
    sendToSession: async (args) => {
      relaySent.push(structuredClone(args));
      if (args.targetHostId === "dsh") {
        return { ok: true, ...args, deliveryStatus: "sent_live", deliveryId: "SD-dsh-" + randomBytes(4).toString("hex") };
      }
      return relay.sendToSession({ ...args, wake: "queue" });
    },
  };
  const codexFacade = {
    entryAvailable: true,
    listCodexMobile: async () => ({ ok: true, directoryComplete: true, sessions: catalog.filter((x) => x.hostId === "codex") }),
    deliverCodexRoom: async (payload) => {
      codexSent.push(structuredClone(payload));
      return {
        ok: true,
        hostId: "codex",
        sessionId: payload.sessionId,
        workspaceDir: wsDir,
        deliveryId: "SD-cx-" + randomBytes(4).toString("hex"),
        wakeState: "inserted",
        deliveryStatus: "inserted",
        completed: false,
      };
    },
    markCodexRoomConsumed: () => ({ updated: 0, deliveryIds: [] }),
  };

  const group = createProjectRoom({
    exoHome,
    workspaces: () => ({ workspaces: [{ workspaceDir: wsDir, name: "糖化学绘图组", isActive: true }] }),
    getRelay: () => relayFacade,
    getCodex: () => codexFacade,
    allowed: () => true,
    scriptPath: join(exoHome, "exo-room.mjs"),
    resolveProject: async (workspaceDir) => ({
      workspaceDir,
      ok: true,
      kernel: {
        getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
        getChassis: () => ({
          timeline: {
            readAll: () => structuredClone(timelineEvents),
            append: (e) => timelineEvents.push(structuredClone({ ...e, id: randomUUID(), recordedAt: now() })),
          },
        }),
      },
    }),
  });

  const webServer = createHttpWebServerAdapter();
  const routes = mountProjectRoomRoutes(webServer, { group, exoHome });
  const server = http.createServer((req, res) => { void webServer.dispatch(req, res); });
  await new Promise((r, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", r); });
  const port = server.address().port;
  webServer.setAddress("127.0.0.1", port);

  return {
    exoHome,
    wsDir,
    port,
    ids,
    sids,
    group,
    relaySent,
    codexSent,
    async close() {
      routes.dispose();
      relay.dispose();
      await new Promise((r) => server.close(r));
      rmSync(exoHome, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

test("人类上传附件发全群/定向点名/匿名 -> AI 唤醒带【全员消息】/【@你】与完整本机路径，context 与 history 均保留 path 和 url", async () => {
  const ctx = await bootRoomHttpFixture();
  try {
    // 1. 人类上传图片、代码、CDXML 与 PDF，验证 GET 预览头与 ?download=1
    const uploadOne = async (name, mime, buf) => {
      const res = await rawHttpRequest({
        port: ctx.port,
        method: "POST",
        path: "/api/exoskeleton/project-room/upload",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, mime, dataBase64: buf.toString("base64") }),
      });
      assert.equal(res.status, 200, `upload ${name} failed: ${res.text}`);
      assert.equal(res.json?.ok, true);
      return res.json.attachment;
    };

    const imgAtt = await uploadOne("compare_final.png", "image/png", SAMPLE_PNG);
    const cdxmlBuf = Buffer.from("<CDXML><page><fragment/></page></CDXML>", "utf8");
    const cdxmlAtt = await uploadOne("scheme.cdxml", "application/xml", cdxmlBuf);
    const pyBuf = Buffer.from("print('ok <script>alert(1)</script>')\n", "utf8");
    const pyAtt = await uploadOne("check.py", "text/x-python", pyBuf);
    const pdfAtt = await uploadOne("report.pdf", "application/pdf", SAMPLE_PDF);

    const getPng = await rawHttpRequest({ port: ctx.port, path: imgAtt.url });
    assert.equal(getPng.status, 200);
    assert.equal(getPng.headers["content-type"], "image/png");
    assert.match(getPng.headers["content-disposition"] || "", /^inline;/);

    const dlPng = await rawHttpRequest({ port: ctx.port, path: `${imgAtt.url}?download=1&name=${encodeURIComponent("对比图.png")}` });
    assert.equal(dlPng.status, 200);
    assert.match(dlPng.headers["content-disposition"] || "", /^attachment;/);
    assert.ok((dlPng.headers["content-disposition"] || "").includes("filename*=UTF-8''"));

    const getCdxml = await rawHttpRequest({ port: ctx.port, path: cdxmlAtt.url });
    assert.equal(getCdxml.status, 200);
    assert.equal(getCdxml.headers["content-type"], "text/plain; charset=utf-8");
    assert.match(getCdxml.headers["content-disposition"] || "", /^inline;/);
    assert.equal(getCdxml.text, cdxmlBuf.toString("utf8"));

    const getPy = await rawHttpRequest({ port: ctx.port, path: pyAtt.url });
    assert.equal(getPy.status, 200);
    assert.equal(getPy.headers["content-type"], "text/plain; charset=utf-8");
    assert.match(getPy.headers["content-disposition"] || "", /^inline;/);

    const getPdf = await rawHttpRequest({ port: ctx.port, path: pdfAtt.url });
    assert.equal(getPdf.status, 200);
    assert.equal(getPdf.headers["content-type"], "application/pdf");
    assert.match(getPdf.headers["content-disposition"] || "", /^inline;/);

    // 2. 全群广播带图片附件 -> 所有 AI 唤醒正文必须带【全员消息】+ 完整本机可读路径
    const broadcastRes = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      broadcast: true,
      targets: [ctx.ids.ag, ctx.ids.cx, ctx.ids.dsh],
      text: "大家一起看看这张对比图和机理文件。",
      attachments: [imgAtt, cdxmlAtt],
      requestId: "att-bcast-1",
      waitForDeliveries: true,
    });
    assert.equal(broadcastRes.ok, true);
    assert.equal(ctx.codexSent.length, 1);
    assert.equal(ctx.relaySent.length, 2);

    for (const delivered of [...ctx.codexSent, ...ctx.relaySent]) {
      const body = delivered.text || delivered.message || "";
      assert.ok(
        body.startsWith("【全员消息】机主 在「糖化学绘图组」向全群发言：\n"),
        `全群广播抬头须明确标出【全员消息】，实际：${body}`,
      );
      assert.ok(
        body.includes(`附件：compare_final.png（图片，本机路径：${imgAtt.path}）、scheme.cdxml（文件，本机路径：${cdxmlAtt.path}）`),
        `唤醒正文附件行须直出完整本机路径，实际：${body}`,
      );
    }

    // 3. 定向点名 1 人与定向点名 2 人 -> 抬头清晰区分【@你】单点与多人点名
    ctx.codexSent.length = 0;
    ctx.relaySent.length = 0;
    const directOne = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      targets: [ctx.ids.cx],
      text: "请你单独核对这份脚本。",
      attachments: [pyAtt],
      requestId: "att-direct-1",
      waitForDeliveries: true,
    });
    assert.equal(directOne.ok, true);
    assert.ok(
      ctx.codexSent[0].text.startsWith("【@你】机主 在「糖化学绘图组」点名向你发来消息：\n"),
      `单独点名抬头应带【@你】点名向你发来消息，实际：${ctx.codexSent[0].text}`,
    );
    assert.ok(ctx.codexSent[0].text.includes(`check.py（文件，本机路径：${pyAtt.path}）`));

    ctx.codexSent.length = 0;
    ctx.relaySent.length = 0;
    const directTwo = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      targets: [ctx.ids.cx, ctx.ids.ag],
      text: "请两位一起复核 PDF 报告。",
      attachments: [pdfAtt],
      requestId: "att-direct-2",
      waitForDeliveries: true,
    });
    assert.equal(directTwo.ok, true);
    assert.ok(
      ctx.codexSent[0].text.startsWith("【@你】机主 在「糖化学绘图组」点名向你等 2 人发来消息：\n"),
      `多人点名抬头应带【@你】点名向你等 2 人发来消息，实际：${ctx.codexSent[0].text}`,
    );
    assert.ok(ctx.codexSent[0].text.includes(`report.pdf（文件，本机路径：${pdfAtt.path}）`));

    // 4. AI 读 room_context 与 history：均完整保留附件名与本机可读 path 与 url
    const cxCtx = await ctx.group.run({
      action: "context",
      workspaceDir: ctx.wsDir,
      actor: "codex",
      sessionId: ctx.sids.cxSid,
    });
    assert.equal(cxCtx.ok, true);
    assert.ok(cxCtx.context.includes(imgAtt.path), `room_context 须保留图片附件本机路径: ${cxCtx.context}`);
    assert.ok(cxCtx.context.includes(cdxmlAtt.path), `room_context 须保留文件附件本机路径: ${cxCtx.context}`);
    assert.ok(cxCtx.context.includes(pdfAtt.path), `room_context 须保留 PDF 附件本机路径: ${cxCtx.context}`);

    const cxHist = await ctx.group.run({
      action: "history",
      workspaceDir: ctx.wsDir,
      actor: "codex",
      sessionId: ctx.sids.cxSid,
    });
    assert.equal(cxHist.ok, true);
    const bcastInHist = cxHist.messages.find((m) => m.id === broadcastRes.message.id);
    assert.ok(bcastInHist);
    assert.equal(bcastInHist.attachments[0].path, imgAtt.path);
    assert.equal(bcastInHist.attachments[0].url, imgAtt.url);
    assert.equal(bcastInHist.attachments[1].path, cdxmlAtt.path);
    assert.equal(bcastInHist.attachments[1].url, cdxmlAtt.url);

    // 5. 匿名发群带附件：零“机主”泄密 + 抹平【全员消息】广播特征走平等点名通知与完整本机路径
    ctx.codexSent.length = 0;
    ctx.relaySent.length = 0;
    const expectedAnon = roomAnonymousIdentity(ctx.wsDir, ctx.exoHome);
    const anonSend = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      broadcast: true,
      targets: [ctx.ids.ag, ctx.ids.cx, ctx.ids.dsh],
      anonymous: true,
      text: "盲评一下这张图。",
      attachments: [imgAtt],
      requestId: "att-anon-1",
      waitForDeliveries: true,
    });
    assert.equal(anonSend.ok, true);
    const anonBody = ctx.codexSent[0].text;
    assert.ok(!anonBody.includes("【全员消息】"), "匿名带附件不得暴露机主专属【全员消息】广播特征");
    assert.ok(anonBody.startsWith(`【@你】${expectedAnon.anonymousAlias} 在「糖化学绘图组」点名向你等 3 人发来消息：\n`));
    assert.ok(anonBody.includes(`compare_final.png（图片，本机路径：${imgAtt.path}）`));
    assert.ok(!JSON.stringify(ctx.codexSent[0]).includes("机主"), "匿名带附件投递不得泄露机主字样");
    assert.ok(!JSON.stringify(ctx.codexSent[0]).includes('"owner"'), "匿名带附件投递不得泄露 owner");
  } finally {
    await ctx.close();
  }
});

test("AI 直接传本机 path 发群 -> 自动收录进 room-uploads 生成可预览 url -> 机主前端可看可下载，并严守路径与大小边界", async () => {
  const ctx = await bootRoomHttpFixture();
  try {
    const aiPngPath = join(ctx.wsDir, "ai_generated_compare.png");
    const aiMdPath = join(ctx.wsDir, "analysis.md");
    const aiZipPath = join(ctx.wsDir, "bundle.zip");
    const aiExePath = join(ctx.wsDir, "bad.exe");
    writeFileSync(aiPngPath, SAMPLE_PNG);
    writeFileSync(aiMdPath, "# 对比结论\n\n第一组收敛更快。\n", "utf8");
    writeFileSync(aiZipPath, Buffer.from("PK\x03\x04fakezip", "binary"));
    writeFileSync(aiExePath, Buffer.from("MZfakeexe", "binary"));

    // 1. AI 直接以 { path } 和纯字符串路径发送消息并点名另一位 AI
    const aiSend = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      actor: "codex",
      sessionId: ctx.sids.cxSid,
      mentionTargets: [ctx.ids.ag],
      text: "我生成了对比图和分析报告，发到群里大家直接看。",
      attachments: [
        { path: aiPngPath },
        { path: aiMdPath, name: "收敛分析.md" },
        aiZipPath,
      ],
      requestId: "ai-local-att-1",
      waitForDeliveries: true,
    });
    assert.equal(aiSend.ok, true, `AI local path send failed: ${JSON.stringify(aiSend)}`);
    assert.equal(aiSend.message.attachments.length, 3);

    const [aImg, aMd, aZip] = aiSend.message.attachments;
    assert.equal(aImg.kind, "image");
    assert.equal(aImg.name, "ai_generated_compare.png");
    assert.ok(aImg.url.startsWith("/api/exoskeleton/project-room/upload/sha-"));
    assert.ok(aImg.path.includes("room-uploads"));
    assert.ok(existsSync(aImg.path));

    assert.equal(aMd.kind, "file");
    assert.equal(aMd.name, "收敛分析.md");
    assert.ok(aMd.url.startsWith("/api/exoskeleton/project-room/upload/sha-"));

    assert.equal(aZip.kind, "file");
    assert.equal(aZip.name, "bundle.zip");
    assert.ok(aZip.url.startsWith("/api/exoskeleton/project-room/upload/sha-"));

    // 2. 其他 AI 收到的唤醒文本立刻带可读取本机路径 + 【@你】
    assert.equal(ctx.relaySent.length, 1);
    const agBody = ctx.relaySent[0].message;
    assert.ok(agBody.startsWith("【@你】Codex 在「糖化学绘图组」点名向你发来消息：\n"));
    assert.ok(agBody.includes(`ai_generated_compare.png（图片，本机路径：${aImg.path}）`));
    assert.ok(agBody.includes(`收敛分析.md（文件，本机路径：${aMd.path}）`));

    // 3. 机主在前端拿到的 history 包含 url，且 HTTP GET 均返回 200 + 正确 Content-Type
    const ownerHist = await ctx.group.run({ action: "history", workspaceDir: ctx.wsDir });
    const msgForOwner = ownerHist.messages.find((m) => m.id === aiSend.message.id);
    assert.ok(msgForOwner);
    assert.equal(msgForOwner.attachments[0].url, aImg.url);

    const pngResp = await rawHttpRequest({ port: ctx.port, path: aImg.url });
    assert.equal(pngResp.status, 200);
    assert.equal(pngResp.headers["content-type"], "image/png");
    assert.equal(Buffer.compare(pngResp.buffer, SAMPLE_PNG), 0);

    const mdResp = await rawHttpRequest({ port: ctx.port, path: aMd.url });
    assert.equal(mdResp.status, 200);
    assert.equal(mdResp.headers["content-type"], "text/plain; charset=utf-8");
    assert.match(mdResp.headers["content-disposition"] || "", /^inline;/);
    assert.ok(mdResp.text.includes("第一组收敛更快"));

    const zipResp = await rawHttpRequest({ port: ctx.port, path: aZip.url });
    assert.equal(zipResp.status, 200);
    assert.equal(zipResp.headers["content-type"], "application/zip");
    assert.match(zipResp.headers["content-disposition"] || "", /^attachment;/);

    // 4. 安全边界拦截：设备路径、UNC 路径、目录、不存在文件、不支持扩展名、超 20MB、超 8 个附件
    for (const badPath of [
      "\\\\.\\PhysicalDrive0",
      "\\\\evil-host\\share\\secret.png",
      "/dev/null",
      join(ctx.wsDir, "CON.txt"),
      "relative/file.png",
      ctx.wsDir,
      join(ctx.wsDir, "does-not-exist.png"),
      aiExePath,
    ]) {
      const rejected = await ctx.group.run({
        action: "send",
        workspaceDir: ctx.wsDir,
        actor: "codex",
        sessionId: ctx.sids.cxSid,
        text: "测试非法附件",
        attachments: [{ path: badPath }],
        requestId: "bad-" + randomUUID().slice(0, 8),
      });
      assert.equal(rejected.ok, false, `非法路径应被拒绝：${badPath}`);
      assert.equal(rejected.status, 400);
    }

    const hugePath = join(ctx.wsDir, "too_big.txt");
    writeFileSync(hugePath, Buffer.alloc(ROOM_UPLOAD_MAX_BYTES + 128, 0x41));
    const overSize = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      actor: "codex",
      sessionId: ctx.sids.cxSid,
      text: "超大文件测试",
      attachments: [{ path: hugePath }],
      requestId: "bad-oversize",
    });
    assert.equal(overSize.ok, false);
    assert.equal(overSize.status, 400);

    const tooMany = await ctx.group.run({
      action: "send",
      workspaceDir: ctx.wsDir,
      actor: "codex",
      sessionId: ctx.sids.cxSid,
      text: "超数量测试",
      attachments: Array.from({ length: 9 }, () => ({ path: aiMdPath })),
      requestId: "bad-toomany",
    });
    assert.equal(tooMany.ok, false);
    assert.equal(tooMany.status, 400);
  } finally {
    await ctx.close();
  }
});

/** Minimal DOM harness verifying full-window drag/drop, in-place viewer modal, and existing invariants */
class MiniEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this._text = "";
    this._className = "";
    this.id = "";
    this.type = "";
    this.value = "";
    this.href = "";
    this.src = "";
    this.alt = "";
    this.title = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.scrollTop = 0;
    this.scrollHeight = 1000;
    this.clientHeight = 400;
    this.options = [];
    this.eventListeners = new Map();
    this.onclick = null;
    this.onchange = null;
    this.oninput = null;
    this.onkeydown = null;
    this.onsubmit = null;
    this.onclose = null;
  }
  get isConnected() { return true; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() {
    const s = this.parentNode?.children;
    return s ? (s[s.indexOf(this) + 1] ?? null) : null;
  }
  remove() {
    const p = this.parentNode;
    if (!p) return;
    const i = p.children.indexOf(this);
    if (i >= 0) p.children.splice(i, 1);
    this.parentNode = null;
  }
  insertBefore(node, before) {
    if (node === before) return;
    node.remove();
    const i = before ? this.children.indexOf(before) : this.children.length;
    node.parentNode = this;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
  }
  replaceWith(node) {
    if (node === this) return;
    this.parentNode?.insertBefore(node, this);
    this.remove();
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ""); }
  get classList() {
    const tokens = () => this._className.split(/\s+/).filter(Boolean);
    const set = (arr) => { this._className = [...new Set(arr)].join(" "); };
    return {
      add: (...xs) => set([...tokens(), ...xs]),
      remove: (...xs) => set(tokens().filter((t) => !xs.includes(t))),
      contains: (x) => tokens().includes(x),
      toggle: (x, f) => {
        const has = tokens().includes(x);
        const want = f === undefined ? !has : Boolean(f);
        if (want) set([...tokens(), x]); else set(tokens().filter((t) => t !== x));
        return want;
      },
    };
  }
  get textContent() {
    if (!this.children.length) return this._text;
    return this._text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    this.children = [];
    this._text = v == null ? "" : String(v);
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
    if (k === "class") this._className = String(v);
    if (k === "value") this.value = String(v);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === "string") {
        const t = new MiniEl("#text");
        t.textContent = n;
        t.parentNode = this;
        this.children.push(t);
      } else if (n) {
        n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    this.options = [];
    this.append(...nodes);
  }
  add(opt) { this.options.push(opt); this.append(opt); }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); this.dispatchEvent("close", {}); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, bottom: 400, height: 400 }; }
  contains(other) { return other === this || this.children.some((c) => c.contains(other)); }
  addEventListener(ev, fn) {
    const arr = this.eventListeners.get(ev) || [];
    arr.push(fn);
    this.eventListeners.set(ev, arr);
  }
  removeEventListener(ev, fn) {
    const arr = this.eventListeners.get(ev) || [];
    this.eventListeners.set(ev, arr.filter((f) => f !== fn));
  }
  dispatchEvent(ev, data = {}) {
    const type = typeof ev === "string" ? ev : ev?.type;
    const payload = typeof ev === "string" ? { type, preventDefault() {}, stopPropagation() {}, ...data } : ev;
    for (const fn of this.eventListeners.get(type) || []) fn(payload);
  }
  click() {
    if (!this.disabled) {
      this.onclick?.({ preventDefault() {}, stopPropagation() {} });
      this.dispatchEvent("click", {});
    }
  }
  requestSubmit() { this.onsubmit?.({ preventDefault() {} }); }
  querySelectorAll(sel) {
    const out = [];
    const match = (n) => {
      if (sel === "button") return n.tagName === "BUTTON";
      if (sel === "img") return n.tagName === "IMG";
      if (sel === "pre") return n.tagName === "PRE";
      if (sel === "iframe") return n.tagName === "IFRAME";
      if (sel === "a") return n.tagName === "A";
      if (sel === "article[data-msg-id]") return n.tagName === "ARTICLE" && !!n.dataset.msgId;
      if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
      return n.tagName.toLowerCase() === sel.toLowerCase();
    };
    const walk = (n) => {
      for (const c of n.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

test("前端 /rooms HTML 与交互：全窗口拖拽添附件、待发附件先预览、原位弹窗查看图/代码/PDF/二进制、匿名红线与既有能力回归", async () => {
  const html = renderProjectRoom();

  // 1. 静态契约与既有能力保留校验
  assert.ok(html.includes('id="roomDropOverlay"'), "必须包含全窗拖拽引导层");
  assert.ok(html.includes('id="attachmentViewerDialog"'), "必须包含原位附件查看弹窗");
  assert.ok(html.includes("松手即可添加到本群附件"));
  assert.ok(html.includes("autoFollowBottom"), "必须保留智能滚底状态");
  assert.ok(html.includes('id="modeOptAnonymous"'), "必须保留真匿名发言开关");
  assert.ok(html.includes('/api/exoskeleton/drafts/client.js'), "必须保留跨端草稿同步脚本");
  assert.ok(html.includes("executeAutoHotReload"), "必须保留自动热更新逻辑");
  assert.doesNotMatch(html, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|setInterval)\b/);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);

  const scriptMatch = html.match(/<script>\((function projectRoomClient\(\)[\s\S]*?)\)\(\);\(function mobileReportClient/);
  assert.ok(scriptMatch);

  const byId = new Map();
  const ids = [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"], ["sideScroll", "div"],
    ["allCount", "span"], ["channelAll", "div"], ["customCount", "span"], ["createGroupBtn", "button"], ["customChannels", "div"],
    ["projectCount", "span"], ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "span"], ["clock", "small"], ["invite", "button"],
    ["roomUiUpdateBtn", "button"], ["roomMenuBtn", "button"], ["roomMenu", "div"], ["members", "button"],
    ["catchupBtn", "button"], ["topCreateGroupBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
    ["refresh", "button"], ["catchupBar", "div"], ["workStatusBar", "div"], ["notice", "div"], ["feed", "div"],
    ["earlier", "button"], ["list", "div"], ["empty", "div"], ["composer", "form"], ["composerResizer", "div"],
    ["mentionPopup", "div"], ["reply", "div"], ["quote", "small"], ["replyModeToggle", "button"], ["cancelReply", "button"],
    ["directoryNotice", "div"], ["directoryText", "span"], ["retryDirectory", "button"],
    ["unknownMentionNotice", "div"], ["unknownMentionText", "span"], ["unknownMentionPick", "button"], ["unknownMentionForce", "button"],
    ["attachmentList", "div"], ["activeMentionsBar", "div"], ["mode", "select"], ["text", "textarea"],
    ["attachInput", "input"], ["attachBtn", "button"], ["pick", "button"], ["anonBadgeBtn", "button"], ["count", "span"],
    ["send", "button"], ["sendSplitBtn", "button"], ["sendModeMenu", "div"],
    ["modeOptAll", "button"], ["modeOptSilent", "button"], ["modeOptAnonymous", "button"], ["modeOptAnonymousState", "span"],
    ["directView", "div"], ["backToRoom", "button"], ["directAvatar", "span"], ["directTitle", "h2"],
    ["directSub", "small"], ["reloadDirect", "button"], ["directBody", "div"],
    ["roomDropOverlay", "div"], ["roomDropTitle", "div"], ["roomDropSub", "div"],
    ["dialog", "dialog"], ["caption", "h2"], ["cancel", "button"], ["explain", "p"],
    ["contextPreview", "div"], ["dialogFilters", "div"], ["people", "div"], ["confirm", "button"],
    ["attachmentViewerDialog", "dialog"], ["attViewerExt", "span"], ["attViewerTitle", "h3"], ["attViewerMeta", "span"],
    ["attViewerClose", "button"], ["attViewerBody", "div"], ["attViewerStatus", "span"], ["attViewerActions", "div"],
    ["reportPanel", "dialog"], ["thoughtPanel", "dialog"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"], ["embeddedReportBtn", "button"],
  ];
  for (const [id, tag] of ids) {
    const el = new MiniEl(tag);
    el.id = id;
    byId.set(id, el);
  }
  byId.get("roomDropOverlay").hidden = true;
  byId.get("sendModeMenu").hidden = true;
  byId.get("roomMenu").hidden = true;
  byId.get("composer").hidden = true;
  byId.get("mode").value = "all";
  for (const v of ["all", "target", "silent"]) {
    const o = new MiniEl("option");
    o.value = v;
    byId.get("mode").add(o);
  }

  const uploads = [];
  const copied = [];
  let reloadCount = 0;
  const cxId = keyOf("codex", randomUUID());
  const textPayload = "import os\nprint('<img src=x onerror=alert(1)>')\n";
  const initialMessages = [
    {
      id: "m-multi-att",
      at: now(),
      kind: "group",
      from: "同伴 7742",
      fromId: "anon-7742",
      anonymous: true,
      anonymousId: "anon-7742",
      anonymousAlias: "同伴 7742",
      self: true,
      selfAnonymous: true,
      text: "请核对四类附件",
      attachments: [
        { id: "a1", name: "compare_final.png", kind: "image", mime: "image/png", size: 2048, path: "C:\\exo\\room-uploads\\sha-1111111111111111.png", url: "/api/exoskeleton/project-room/upload/sha-1111111111111111.png" },
        { id: "a2", name: "run_check.py", kind: "file", mime: "text/plain; charset=utf-8", size: 512, path: "C:\\exo\\room-uploads\\sha-2222222222222222.py", url: "/api/exoskeleton/project-room/upload/sha-2222222222222222.py" },
        { id: "a3", name: "paper.pdf", kind: "file", mime: "application/pdf", size: 8192, path: "C:\\exo\\room-uploads\\sha-3333333333333333.pdf", url: "/api/exoskeleton/project-room/upload/sha-3333333333333333.pdf" },
        { id: "a4", name: "archive.zip", kind: "file", mime: "application/zip", size: 4096, path: "C:\\exo\\room-uploads\\sha-4444444444444444.zip", url: "/api/exoskeleton/project-room/upload/sha-4444444444444444.zip" },
      ],
      targets: [{ id: cxId, name: "Codex · 观察员", status: "已读", readConfirmed: true }],
    },
  ];

  const fetchImpl = async (reqUrl, init) => {
    const u = String(reqUrl);
    if (u === "/api/exoskeleton/project-room/upload/sha-2222222222222222.py") {
      return { ok: true, status: 200, text: async () => textPayload };
    }
    if (u === "/api/exoskeleton/project-room/upload") {
      const payload = JSON.parse(init.body);
      uploads.push(payload);
      const isImg = payload.name.endsWith(".png");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          attachment: {
            id: "att-up-" + uploads.length,
            name: payload.name,
            kind: isImg ? "image" : "file",
            mime: isImg ? "image/png" : "text/plain; charset=utf-8",
            size: 128,
            path: `C:\\exo\\room-uploads\\sha-aaaa00000000000${uploads.length}${isImg ? ".png" : ".md"}`,
            url: `/api/exoskeleton/project-room/upload/sha-aaaa00000000000${uploads.length}${isImg ? ".png" : ".md"}`,
          },
        }),
      };
    }
    if (u.includes("/mobile/report-desk")) return { ok: true, json: async () => ({ ok: true, devices: [], reports: [] }) };
    if (u.includes("/codex/background-receive")) return { ok: true, json: async () => ({ ok: true, enabled: true, running: true }) };
    const body = JSON.parse(init?.body || "{}");
    if (body.action === "projects") {
      return { ok: true, json: async () => ({ ok: true, projects: [{ workspaceDir: "@all", title: "全部活跃会话" }], directory: [] }) };
    }
    if (body.action === "history") {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          workspaceDir: "@all",
          title: "全部活跃会话",
          participants: [{ id: cxId, hostId: "codex", name: "Codex · 观察员", active: true, canSend: true }],
          candidates: [],
          messages: initialMessages,
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const eventSources = [];
  class FakeEventSource {
    constructor(u) { this.url = u; this.listeners = new Map(); eventSources.push(this); }
    addEventListener(name, fn) {
      const arr = this.listeners.get(name) || [];
      arr.push(fn);
      this.listeners.set(name, arr);
    }
    emit(name, payload) {
      for (const fn of this.listeners.get(name) || []) fn({ data: JSON.stringify(payload) });
    }
    close() {}
  }

  const documentObj = {
    documentElement: new MiniEl("html"),
    hidden: false,
    activeElement: null,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => new MiniEl(tag),
    createTextNode: (t) => { const n = new MiniEl("#text"); n.textContent = t; return n; },
    addEventListener: (ev, fn) => {
      const arr = docListeners.get(ev) || [];
      arr.push(fn);
      docListeners.set(ev, arr);
    },
    removeEventListener: () => {},
    dispatchEvent: (ev, data = {}) => {
      const payload = { preventDefault() { payload.defaultPrevented = true; }, stopPropagation() {}, defaultPrevented: false, ...data };
      for (const fn of docListeners.get(ev) || []) fn(payload);
      return payload;
    },
  };
  const locationObj = { href: "http://127.0.0.1:18956/rooms?workspaceDir=%40all", origin: "http://127.0.0.1:18956", reload: () => { reloadCount += 1; } };
  const windowObj = {
    location: locationObj,
    fetch: fetchImpl,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: (ev, fn) => {
      const arr = winListeners.get(ev) || [];
      arr.push(fn);
      winListeners.set(ev, arr);
    },
  };
  windowObj.self = windowObj;
  windowObj.top = windowObj;
  windowObj.parent = windowObj;

  const storageMap = new Map();
  const memStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  windowObj.localStorage = memStorage;
  windowObj.sessionStorage = memStorage;

  vm.runInNewContext(`(${scriptMatch[1]})();`, {
    window: windowObj,
    document: documentObj,
    location: locationObj,
    history: { replaceState: () => {} },
    URL,
    URLSearchParams,
    Option: function Option(t, v) { const n = new MiniEl("option"); n.textContent = t; n.value = v; return n; },
    EventSource: FakeEventSource,
    AbortController,
    AbortSignal,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    crypto: { randomUUID },
    fetch: fetchImpl,
    setTimeout: (fn, ms, ...rest) => { const t = setTimeout(fn, ms, ...rest); t.unref?.(); return t; },
    clearTimeout,
    getSelection: () => ({ toString: () => "" }),
    navigator: { clipboard: { writeText: async (t) => { copied.push(t); } } },
    console,
  });

  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 12)); };
  await flush();

  // 2. 全窗口级拖拽（直接拖到 document 任意位置，而非底部 #composer）
  const enterEv = documentObj.dispatchEvent("dragenter", { dataTransfer: { types: ["Files"] } });
  assert.equal(enterEv.defaultPrevented, true, "全窗口 dragenter 须阻止默认行为");
  assert.equal(byId.get("roomDropOverlay").hidden, false, "拖入文件进入窗口任意位置时应显示全区拖拽引导层");

  const dropFile = { name: "dragged_anywhere.png", type: "image/png", size: 64, arrayBuffer: async () => Uint8Array.from([137, 80, 78, 71]).buffer };
  const dropEv = documentObj.dispatchEvent("drop", { dataTransfer: { types: ["Files"], files: [dropFile] } });
  assert.equal(dropEv.defaultPrevented, true, "全窗口 drop 须阻止浏览器/Electron 打开文件跳走");
  assert.equal(byId.get("roomDropOverlay").hidden, true, "松手后应隐藏拖拽引导层");
  await flush();
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].name, "dragged_anywhere.png");
  assert.equal(byId.get("attachmentList").hidden, false);

  // 点击待发送附件本身也能先预览一眼
  const pendingPreviewBtn = byId.get("attachmentList").querySelector(".att-chip-preview");
  assert.ok(pendingPreviewBtn, "待发送附件条应支持点击预览");
  pendingPreviewBtn.click();
  assert.equal(byId.get("attachmentViewerDialog").open, true);
  assert.equal(byId.get("attViewerTitle").textContent, "dragged_anywhere.png");
  byId.get("attViewerClose").click();
  assert.equal(byId.get("attachmentViewerDialog").open, false);

  // 3. 消息流附件原位查看：图片灯箱（缩放/下载/复制路径）、代码（textContent 防 XSS）、PDF（iframe）、ZIP（信息+下载），且匿名消息零“机主”泄露
  const listEl = byId.get("list");
  const imgCard = listEl.querySelector(".msg-img-link");
  assert.ok(imgCard);
  imgCard.click();
  assert.equal(byId.get("attachmentViewerDialog").open, true);
  assert.ok(!byId.get("attachmentViewerDialog").textContent.includes("机主"), "匿名消息附件弹窗绝不可含机主字样");
  const viewerImg = byId.get("attViewerBody").querySelector("img");
  assert.ok(viewerImg);
  assert.equal(viewerImg.src, "/api/exoskeleton/project-room/upload/sha-1111111111111111.png");
  // 点击放大 1:1 -> 切换 zoomed
  const zoomBtn = byId.get("attViewerActions").querySelectorAll("button").find((b) => b.textContent === "放大 1:1");
  assert.ok(zoomBtn);
  zoomBtn.click();
  assert.equal(viewerImg.classList.contains("is-zoomed"), true);
  assert.equal(zoomBtn.textContent, "适应窗口");
  // 复制本机路径
  const copyPathBtn = byId.get("attViewerActions").querySelectorAll("button").find((b) => b.textContent === "复制本机路径");
  assert.ok(copyPathBtn);
  copyPathBtn.click();
  await flush();
  assert.equal(copied.at(-1), "C:\\exo\\room-uploads\\sha-1111111111111111.png");

  // 弹窗打开期间收到 ui.updated 须安全延后热更新，关闭后再执行
  eventSources[0].emit("ui.updated", { uiBuildId: "build-att-modal", targets: ["rooms"] });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(reloadCount, 0, "附件弹窗打开期间不得强行热刷新打断阅读");

  // 切换到文本/代码附件查看
  const fileChips = listEl.querySelectorAll(".msg-file-chip");
  assert.equal(fileChips.length, 3);
  fileChips[0].click(); // run_check.py
  await flush();
  const pre = byId.get("attViewerBody").querySelector("pre");
  assert.ok(pre, "代码附件应在弹窗内用 <pre> 原位展示");
  assert.equal(pre.textContent, textPayload, "文本必须通过 textContent 原样安全展示，不解析 HTML");

  // 切换到 PDF 附件查看
  fileChips[1].click(); // paper.pdf
  const pdfFrame = byId.get("attViewerBody").querySelector("iframe");
  assert.ok(pdfFrame, "PDF 附件应在弹窗内嵌 <iframe> 原位翻阅");
  assert.equal(pdfFrame.src, "/api/exoskeleton/project-room/upload/sha-3333333333333333.pdf");

  // 切换到 ZIP 二进制附件查看
  fileChips[2].click(); // archive.zip
  assert.ok(byId.get("attViewerBody").textContent.includes("archive.zip"));
  const dlLink = byId.get("attViewerActions").querySelectorAll("a").find((a) => a.textContent === "下载保存");
  assert.ok(dlLink);
  assert.ok(dlLink.href.includes("?download=1"));

  // 关闭弹窗后延后的热更新自动衔接执行
  byId.get("attViewerClose").click();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(reloadCount, 1, "关闭附件查看弹窗后应衔接执行延后的热更新");

  for (const fn of winListeners.get("beforeunload") || []) fn();
});
