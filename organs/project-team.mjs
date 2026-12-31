// Shared by native shells and MCP. Keep all project-specific rules on this side
// of the bridge. The transport supplies a host label, never an identity from args.
import { randomUUID } from "node:crypto";
import { createReadBasis } from "./team/read-basis.mjs";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { check, digest, exclusive, only, projectBusy, same, text } from "./team/common.mjs";
import { readProjectBoard } from "./team/project-read.mjs";
import { actions, coordinate, history, projectTeam, view } from "./team/coordination.mjs";
import { resume } from "./team/resume.mjs";
import { plan } from "./team/project.mjs";
import { work, workActions } from "./team/work.mjs";
import { overview } from "./team/handover.mjs";
import { channelReads, channelWrites, participantChannel } from "./team/channels.mjs";
import { inboxPointers } from "./team/room-attention.mjs";
import { seats, seatPointers } from "./team/seats.mjs";
import { receivedRequest } from "./team/request-status.mjs";
import { checkAssist } from "./team/assist.mjs";
import { acknowledgeOriginal, applyPlan, checkInvite, finding, invite, sendProjectMessage } from "./team/participation.mjs";


function timelineView(timeline) {
  if (!timeline?.readView) return timeline;
  return {readAll: () => timeline.readView(),append: input => timeline.append(input)};
}
export const teamReadOnly = new Set(["discover", "status", "resume", "history", "state", "help", "inbox", "request_status", "seat_receipt", ...channelReads]);
const planActions = ["overview", "commit", "annotate", "draft", "preview"];
const help = {
  roomProtocol: { roomDetail:true, threadHistory:true, participantsOnly:true, projectAddresses:true, customGroupId:true, sentRequestId:true,
    to:true, mentionTargets:true, autoReplyTarget:true, attachments:true, keepWorking:true, done:true },
  firstUse: "选项目用 discover。接手用 resume。回信只需 reply(deliveryId,message)，发群只需 room_send(text,to?)。要改哪份稿子，先在本会话读取那份原件。",
  request_status: "请求超时后在原会话查历史回执。单笔传 requestId，多笔传 requestIds 字符串数组，按首次出现顺序去重，逐笔看 results。可选 operation 对本批所有原号生效。支持工单、蓝图、协商、席位、初步发现及本会话的项目 send、桌面 reply 和项目群 room_send。群消息请按 roomLookup 回到原群核对每人签收，总群和自建群只查原群。confirmed 仅表示唯一回执，签收请看 receipts[].readConfirmed 和 autoRead，批量先选 results[]。只读，不加 directionRef。recorded 已落盘，legacy 旧回执无动作，ambiguous 同号多项，unknown 未确认。projectBusy 表示项目仍有操作未返回，未查到不代表失败，勿重发。前序操作返回后可按 lookup 回查未查到的原号。当前状态另用 resume 核对。",
  seats: "同项目已有会话用 seat_send(roomId,seatId,targetHostId,targetSessionId,message,ticketId?) 一次分派。要先核对分工用 seat_plan，确认后传 next.args 加 confirmed:true。seat_receipt(planId 或 deliveryId) 查看送达和已读。不会新开会话。",
  assist:"独立纯文字试做是本机原会话能力。仅在机主允许使用相应订阅时用 node scripts/exo-assist.mjs plan，确认范围后执行 start，原号 status 回查。它不会代签、回信或变更原会话设置。assist_check 只核对项目与策略，不会启动模型。",
  artifacts: "读稿用 artifact_track(filePath)，查看改动用 artifact_check。保存用 artifact_write(filePath,content)，沿用本会话读到的原稿摘要。原件有变化就保留手改，按现稿合并。也可显式指定 expectedSha256 和 expectedVersion。",
  rooms: "room_send(text 或 attachments) 留群消息。to 填本群唯一名字或成员编号，也可给一至四人的数组。重名从 candidates 里选。回复原作者传 replyTo，想只留记录传 autoReplyTarget:false。指定自建群传 groupId。room_history(messageId) 查原文，sentRequestId 查本人回执，participantsOnly:true 只看成员。旧版 notify={mode:\"insert\",recipients:[…]} 可继续用 participants[].address 直接点名唤醒。",
  reports: "经机主授权，用 report_devices 查配对手机指针和可用的 release，用 report(deviceId,reportId,title,text,updateSha256?) 向指定手机排入一条进展。明确附更新卡时，updateSha256 只取 release.sha256，换版需重新确认。原编号与同一会话用 report_status(deviceId,reportId) 查回执，report_cancel 仅撤销待送。queued 待送，stored 手机落盘，notified 已通知，opened 仅代表点开过详情。",
  handover: "resume.handover 按工单列版本、结论、阻塞、认领人、下一步和证据。status.handoverSummary 为轻量摘要。activityRef 检测整体变化，lastSeq 仅用于 history 协商游标。",
  attachment: "submit 可附 preview={filePath,label?}、{versionId} 或 {attachment:{name,utf8},label?}。前者用项目内普通相对路径，后者直接交不超过 512 KiB 的自足单文件。仅绑定本次交付，不切换机主当前预览。",
  send: "机主授权后用 send(targetHostId,targetSessionId,message,requestId?,allowReply?) 发起项目协作，直接插入唤醒指定原会话。按宿主和完整会话号定向投递，可邀请尚未参与项目的会话。请核对实际收件端的签收。记录讨论用 discuss。",
  reply: "原收件会话用 reply(deliveryId,message) 回复。成功后自动签收这一封原信。桌面回信直接唤醒原会话，原手机来信仍回存手机信箱。签收与验收分别核对。",
  invite: "授权后用 invite(ticketId,targetHostId,targetSessionId,ticketRef?,requestId?,message?,allowReply?) 或提交时附同名 invite 对象。仅交付者可发起，新发信请求插入。若原端未确认受理请查原号，不重交。",
  finding: "初步报告用 finding(ticketId,testedVersion,stage,summary,ticketRef?,requestId?,deliveryId?,evidenceVersionId?,resolves?)。stage 为 started、observed、blocked 或 resolved。解除只由报告者带 resolves=阻塞编号。另用 review 正式验收。",
  read: "discover 列项目。resume 传绝对 workspaceDir，可带 nodeId、ticketId、previewVersionId、offset。status 只读方向、分工、收件和交接摘要。history 按 after 页读。",
  writes: "既定分工内可直接协作。可省 requestId，第一次写入自动生成，重试沿用原号、原参数。明确提供的 directionRef、nodeRef 和 ticketRef 仍核对。改原件时自动使用同一会话已读的版本。",
  direction: "仅转录当前用户明确决定，传 key, source=direct-user, quote, summary，修改同主题再传 replaces=原决定 id。建议用 propose。",
  align: "阅读方向后传 note 说明理解。讨论用 discuss(note,to?,ticketId?,inReplyTo?)。提议用 propose(plan,to?,ticketId?,inReplyTo?)。反提议带 inReplyTo。respond(proposalId,response=accept|decline,note)。",
  inbox: "inbox() 仅列本会话来信，inbox(deliveryId) 读原文。reply(deliveryId,message) 回复后自动登记对应原信已读。只需签收时用 ack(deliveryId)。",
  wake: "已授权的发件端可用 wake(deliveryId,targetSessionId,requestId,messageSha256?) 提示原会话处理原信，另带最新 directionRef。旧信未记录发件会话时须提供原件 messageSha256。不会另投，可能消耗订阅。",
  claim: "claim(ticketId,scope=文件或目录,note,minutes?,proposalId?,replacesClaimId?) 领取范围。原会话传 replacesClaimId 可一次收窄到同单子路径，默认保留原截止时间。release(claimId,note) 交还。无固定分工。",
  blueprint: "commit(node,whyChanged,nodeRef? 修改时必填)，draft(nodeId,summary)，annotate(nodeId,text)，preview(op=register,filePath,label?,versionId?)。只登记自足单文件。可用 op=switch,versionId 切换。",
  ticket: "dispatch(nodeId,title,task) 建单，start(ticketId) 开工。submit 传 ticketId、deliveryVersion、deliverables、usageGuide。review 由另一端核对 testedVersion。旧稿有变化会提示重新查看。rework 传 reason，open_question 传 question 和 options。",
  review: "review 传 testedVersion,verdict,report,environment,operations[],blueprintCheck,coveredScope[],uncoveredScope[],missingBlocks[]。建单可给 requiredScope[]。本单漏测放 uncoveredScope，仍阻止通过。单外或另验事项写 outsideScope[] 并说明依据。不能移出既定必验项。禁止自签，未实测用 unverified。",
  reviewExample: "例如工单要求网页导出，本次已实测，可写 coveredScope=['网页导出']、uncoveredScope=[]、outsideScope=['手机观感由真机工单另验']，在 report 说明边界。若网页导出漏验，必须写 uncoveredScope=['网页导出']，不得判通过。",
  evidence: "证据优先写项目相对路径、工单号或沙盘版本。跨项目原件留在本地。对外分享前去除个人目录、会话标识和敏感数据，分发包排除 .workbench，保留本地验收原件。",
  requestId: "写入回执带 requestId。超时先按原号查 request_status。两次独立发送即使同文也会分别保留。已读与验收分开记录。",
};

export function createProjectTeamOrgan({ getOrigin, version, get, emit, allowWrite, allowAssist, getRelay, projectAccess, room, report, artifact, war }) {
  const basis = createReadBasis();
  const meta = { id: "project-team", name: "项目协作", description: "共用方向、协商分工、接班和同版验收", provides: ["project-team"] };
  const makeApi = ctx => {
    const read = async path => {
      const r = await get(path);
      check(r.status >= 200 && r.status < 300 && r.data && r.data.ok !== false, r.data?.error || "未读到项目资料");
      return r.data;
    };
    return Object.assign(read, { kernel: ctx.kernel, actor: ctx.actor, sessionId: ctx.sessionId, origin: getOrigin(), version,
      timeline: timelineView(ctx.kernel?.getChassis?.()?.timeline), ws: ctx.workspaceDir, emit });
  };

  async function invoke(action, input, ctx) {
    if (action === "help") {
      const thought = projectAccess?.()?.thought;
      return thought ? { ...help, projectAccess:{ thought: {
        ...thought, next: "直接用 thought 的 discuss、transcript、reply、stop。按来信找帖用 locate，按返回的 read 查看原帖。"
      }} } : help;
    }
    const api = makeApi(ctx);
    if (action === "discover") {
      only(input, []);
      const result = await resume(api, null, {});
      const receiver = getRelay?.()?.receiver;
      return { ...result, existingReceiver: receiver ? await receiver() : null,
        codexReturn: getRelay?.()?.codexReturn?.() || null };
    }
    const ws = ctx.workspaceDir;
    check(typeof ctx.requestedWs === "string" && isAbsolute(ctx.requestedWs) && same(ctx.requestedWs, ws)
      && same(await realpath(ws), ws), "必须明确指定本机工作区的实际绝对目录");
    const control = join(ws, ".workbench");
    const pathInfo = await lstat(control).catch(e => { if (e.code !== "ENOENT") throw e; });
    if (pathInfo) check(pathInfo.isDirectory() && same(await realpath(control), control), "拒绝使用链接工作区元数据");
    check(api.timeline && api.kernel?.getState, "当前核心缺少项目时间线，请更新内核");
    const actor = api.actor;
    check(typeof actor === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(actor) &&
      !["human", "user", "owner", "system"].includes(actor), "缺少有效的宿主标识");
    if (!teamReadOnly.has(action)) check(!["mcp-http", "anonymous", "unknown"].includes(actor),
      "写操作需由标明实际宿主的新版入口发起。请在原会话用 project-team.status 查 projectAccess，使用对应的已安装插件，禁止代填身份。");
    // This single synchronous projection only reports history already on disk.
    // A host waiting for its own response must not also block the receipt check.
    if (action === "request_status") {
      const events = api.timeline.readAll();
      const timeline = { readAll: () => events };
      const directionRef = projectTeam(timeline, ws).ref;
      const busy = projectBusy(ws);
      const receipt = receivedRequest({timeline, directionRef, ws, actor, sessionId:api.sessionId, relay:getRelay?.(), projectBusy:busy},input);
      return {workspaceDir:ws, actor, directionRef, ...receipt, projectBusy:busy};
    }
    // Older callers can omit a key. A modern client generates it before the
    // first network hop so that a lost response can be looked up by that key.
    const number = actions.includes(action) || planActions.includes(action) || workActions.includes(action) ||
      ["invite","send","reply","finding","seat_plan","artifact_write","room_send","room_status","room_ack"].includes(action) ||
      (action === "seat_send" && !input.planId);
    if (number) {
      check(input.requestId === undefined || input.idempotencyKey === undefined ||
        input.requestId === input.idempotencyKey, "requestId 与 idempotencyKey 不一致。");
      const { idempotencyKey, ...fields } = input;
      input = { ...fields, requestId: input.requestId !== undefined ? input.requestId : idempotencyKey !== undefined ? idempotencyKey : randomUUID() };
      check(typeof input.requestId === "string" && input.requestId.trim(), "requestId 不能留空。");
      if (action === "submit" && input.invite && input.invite.requestId === undefined)
        input.invite = { ...input.invite, requestId: "invite-" + digest(input.requestId) };
    }
    if (action === "report") {
      const {requestId, ...fields} = input;
      input = {...fields, reportId: fields.reportId ?? requestId ?? randomUUID()};
    }
    const run = async () => {
      const team = projectTeam(api.timeline, ws);
      api.letters = () => getRelay()?.projectLetters?.(ws) || [];
      api.relay = getRelay();
      const coordination = view(team, actor, ctx.sessionId);
      if (projectAccess) coordination.projectAccess = projectAccess();
      const mailbox = deliveryId => getRelay().projectInbox({ workspaceDir: ws, actor, sessionId: ctx.sessionId, deliveryId });
      coordination.unread = mailbox();
      const attention = (snapshot, unread) => {
        const stats = getRelay().projectInbox({ workspaceDir: ws, actor, sessionId: ctx.sessionId, summaryOnly: true });
        const directed = Array.isArray(stats?.directed) ? stats.directed : unread
          .filter(d => ctx.sessionId && d.targetSessionId === ctx.sessionId).slice(0, 8).map(d => d.deliveryId);
        const unreadCount = Number.isSafeInteger(stats?.unreadCount) ? stats.unreadCount : unread.length;
        const latest = snapshot.latest;
        const discussion = snapshot.events.findLast(e => e.seq > (latest?.seq || 0) &&
          ["discuss", "propose", "respond"].includes(e.data.team.action));
        const key = latest?.data.team.key?.replace(/[\u0000-\u001F\u007F]/g, " ").slice(0, 100);
        const roomInbox=inboxPointers(api);
        const parts = ["unreadCount=" + unreadCount, directed.length ? "定向来信 " + directed.join("、") : "",
          roomInbox.count ? "待本人查收的项目群原件 "+roomInbox.messageIds.slice(0,4).join("、") : "",
          latest && "最新方向 " + latest.id + " " + JSON.stringify(key), discussion && "近期协商 " + discussion.id];
        return { unreadCount, directed, roomInbox, directionId: latest?.id, topic: key, discussionId: discussion?.id,
          summary: parts.filter(Boolean).join(" · ") };
      };
      coordination.attention = attention(team, coordination.unread);
      coordination.unreadCount = coordination.attention.unreadCount;
      api.directionNotice = (changed = team, reason = "项目方向已变或缺少 directionRef") =>
        reason + "。" + (changed === team ? coordination.attention : attention(changed, mailbox())).summary +
        "。先 resume 核对方向，按编号 inbox 读原件。";
      const currentDirection = reason => {
        if (input.directionRef !== undefined && input.directionRef !== "" && input.directionRef !== team.ref) {
          check(false, api.directionNotice(team, reason));
        }
      };
      api.directionRef = team.ref;
      if (action === "resume" || action === "status") coordination.seatPlans = seatPointers(api);
      api.team = team;
      api.assertCurrent = () => {
        const gate = allowWrite();
        check(gate.allowed, gate.message || "当前暂停写入");
        const changed = projectTeam(api.timeline, ws);
        if (team.ref !== changed.ref) check(false, api.directionNotice(changed, "方向在操作期间已变化，请重新接班"));
      };
      if (action === "status") {
        only(input, []);
        const board = overview(api, readProjectBoard(api.kernel, ws));
        return { workspaceDir: ws, actor, ...coordination, handoverSummary: board.summary,
          activityRef: board.summary.activityRef, recentActivity: board.recentActivity, lastSeqScope: "project-team.history" };
      }
      if (action === "seat_receipt") return { workspaceDir:ws, actor, directionRef:team.ref,
        ...await seats(api,action,input,war) };
      if (action === "history") {
        only(input, ["after"]);
        return { workspaceDir: ws, actor, directionRef: team.ref, ...history(team, input.after) };
      }
      if (channelReads.includes(action)) return { workspaceDir: ws, actor, directionRef: team.ref,
        ...await participantChannel(api, action, input, { room, report }) };
      if (action === "reply") {
        only(input, ["deliveryId", "message", "wake", "requestId", "directionRef", "targetHostId", "targetSessionId", "replyTo"]);
        if (["targetHostId","targetSessionId","replyTo"].some(k=>Object.hasOwn(input,k))) {
          const source=mailbox(text(input.deliveryId,"deliveryId",100)).at(0);
          check(source && (!Object.hasOwn(input,"targetHostId") || input.targetHostId===source.fromHost) &&
            (!Object.hasOwn(input,"targetSessionId") || input.targetSessionId===source.fromSessionId) &&
            (!Object.hasOwn(input,"replyTo") || input.replyTo===source.deliveryId),
            "reply 只回到该投递的原发件会话。请核对 deliveryId 及目标，未转投。");
        }
        currentDirection("请按当前项目方向核对回传许可");
        api.assertCurrent();
        const r = await api.relay.replyDelivery({ actor, sessionId: ctx.sessionId, workspaceDir: ws, deliveryId: input.deliveryId,
          message: input.message, requestId: input.requestId, wake: input.wake });
        check(r.ok, r.error);
        return { workspaceDir: ws, directionRef: team.ref, ...r,
          ...acknowledgeOriginal(api, input.deliveryId, "已从本会话回复这封原信。") };
      }
      if (action === "wake") {
        only(input, ["deliveryId", "targetSessionId", "requestId", "messageSha256", "directionRef"]);
        currentDirection("请先按当前方向核对发信许可");
        api.assertCurrent();
        const r = await getRelay().wakeDelivery({ actor, sessionId: ctx.sessionId, workspaceDir: ws,
          targetSessionId: text(input.targetSessionId, "targetSessionId", 120),
          deliveryId: text(input.deliveryId, "deliveryId", 100), requestId: input.requestId, messageSha256: input.messageSha256 });
        check(r.ok, r.error);
        return { workspaceDir: ws, directionRef: team.ref, ...r };
      }
      if (action === "inbox" || action === "ack") {
        only(input, action === "inbox" ? ["deliveryId"] : ["deliveryId", "messageSha256", "summary", "directionRef"]);
        if (action === "inbox" && input.deliveryId === undefined) {
          check(!["id","messageId","requestId","noteId","args","payload"].some(k=>Object.hasOwn(input,k)),
            "读原信用 deliveryId。查询本人发信请求号请用 request_status，群聊用 room_history，便笺用 exo_bus inbox。");
          const pointers = mailbox();
          return { workspaceDir:ws, directionRef:team.ref, pointers, count:pointers.length,
            guide:"用 inbox 加一条 deliveryId 读原文。可直接 reply 回复，或仅用 ack 签收。" };
        }
        const deliveryId = text(input.deliveryId, "deliveryId", 100);
        const d = mailbox(deliveryId).at(0);
        check(d && d.messageSha256 === digest(d.message), "没有匹配本项目、本宿主和当前会话的完整来信");
        if (action === "inbox") return { workspaceDir: ws, directionRef: team.ref, delivery: d };
        currentDirection("请按当前方向核对原始来信");
        const expectedSha = (typeof input.messageSha256 === "string" && input.messageSha256.trim())
          ? input.messageSha256.trim()
          : d.messageSha256;
        check(expectedSha === d.messageSha256, "请按当前方向核对原始来信");
        const rawSummary = input.summary !== undefined && input.summary !== null && String(input.summary).trim() !== ""
          ? input.summary
          : "已签收";
        const summary = text(rawSummary, "summary", 600);
        const isAutoReadOnly = Boolean(d.ackedAt && (d.autoRead || d.ackEvidence === "已送入对话上下文自动已读"));
        if (!d.ackedAt || isAutoReadOnly) {
          api.assertCurrent();
          getRelay().ackDelivery({ deliveryId, actor, sessionId: ctx.sessionId, status: "acknowledged", summary });
        }
        const saved = mailbox(deliveryId).at(0);
        check(saved?.ackedAt && (saved.ackEvidence === summary || input.summary === undefined), "未确认签收或该信已用其他内容回复，请回读");
        return { workspaceDir: ws, deliveryId, acknowledged: true, ackedAt: saved.ackedAt, replay: Boolean(d.ackedAt && !isAutoReadOnly) };
      }
      if (action === "resume") {
        only(input, ["nodeId", "ticketId", "previewVersionId", "offset", "full"]);
        if ("offset" in input) check(Number.isSafeInteger(input.offset) && input.offset >= 0, "offset 应为非负整数");
        const result = await resume(api, ws, input);
        return { workspaceDir: ws, actor, ...coordination, ...result,
          roomGuide:"room_context 取群接班信息，room_history 查群原件。room_send 的 to 可填同群成员名，replyTo 回复原作者。"
        };
      }
      if (action === "state") {
        only(input, []);
        return { ...await plan(api, ws, "state"), directionRef: team.ref };
      }
      if (actions.includes(action)) return { workspaceDir: ws, ...coordinate(api, team, action, input) };
      const { directionRef, ...params } = input;
      if (team.latest || directionRef) currentDirection();
      if (action === "assist_check") {
        currentDirection();
        return checkAssist(api, params, coordination, allowAssist);
      }
      if (["artifact_track","artifact_check","artifact_write"].includes(action)) {
        currentDirection();
        check(typeof artifact === "function" && api.sessionId && ["antigravity","codex","dsh"].includes(actor),
          "请在已接入项目的原会话内保存成品。");
        only(params,action === "artifact_track" ? ["filePath","label"] :
          ["filePath","expectedVersion","expectedSha256",...(action === "artifact_write" ? ["requestId","content"] : [])]);
        api.assertCurrent();
        const values = action === "artifact_write" ? basis.guard(api, params) : params;
        const author = action === "artifact_write" ? { actor, sessionId:api.sessionId } : actor;
        const result = artifact(action,{...values,workspaceDir:ws},author);
        return { workspaceDir:ws, actor, directionRef:team.ref, artifact:result,
          ...(result?.ok === false ? {ok:false,reason:result.reason,error:result.error} : {}) };
      }
      if (channelWrites.includes(action)) return { workspaceDir: ws, actor, directionRef: team.ref,
        ...await participantChannel(api, action, params, { room, report }) };
      if (action === "seat_plan" || action === "seat_send") {
        currentDirection();
        return {workspaceDir:ws, actor, directionRef:team.ref,...await seats(api,action,params,war,room)};
      }
      if (action === "send") return { workspaceDir: ws, directionRef: team.ref, ...await sendProjectMessage(api, params) };
      if (planActions.includes(action))
        return { ...await applyPlan(api, action, params, a => plan(api, ws, action, action === "commit" ? basis.fill(api,action,a) : a)), directionRef: team.ref };
      if (action === "finding") return { workspaceDir: ws, directionRef: team.ref,
        ...await finding(api, api.kernel.getState(), basis.fill(api,action,params)) };
      if (action === "invite") {
        const { ticketId, ticketRef, ...recipient } = basis.fill(api,action,params);
        return { workspaceDir: ws, directionRef: team.ref,
          ...await invite(api, api.kernel.getState(), ticketId, ticketRef, recipient) };
      }
      check(workActions.includes(action), "未知协作操作，请查询 help");
      const saved = await applyPlan(api, action, params, async workParams => {
        const { ticketId, ticketRef, ...args } = basis.fill(api,action,workParams);
        const to = action === "submit" ? args.invite : undefined;
        if (to !== undefined) {
          checkInvite(to);
          check(to.targetHostId !== actor, "请邀请另一宿主复验");
          delete args.invite;
        }
        const result = await work(api, ws, { action, ticketId, ticketRef, args });
        if (to !== undefined) {
          // The submission is durable before any inter-host side effect. Never
          // turn an uncertain invitation into an instruction to submit again.
          try {
            result.invitation = { recorded: true, ...await invite(api, api.kernel.getState(), ticketId, result.ticketRef, to) };
          } catch (e) {
            result.invitation = { recorded: false, reason: e.message, next: "已交卷。请查原工单的投递记录，勿重交或盲目换号。" };
          }
        }
        return result;
      }, true);
      if (action === "submit" && saved.replay && saved.invitation?.deliveryId && params.invite?.allowReply === true) {
        api.relay.finishInvitationReplay?.({ deliveryId: saved.invitation.deliveryId, actor,
          sessionId: api.sessionId, workspaceDir: ws });
      }
      return { ...saved, directionRef: team.ref };
    };
    return exclusive(ws, async () => {
      const result = await run();
      basis.remember(api, action, input, result);
      return number ? { ...result, requestId:input.requestId } : result;
    });
  }
  return { meta, invoke };
}
