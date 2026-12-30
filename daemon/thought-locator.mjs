// CLI only. Looking up an invitation must never read its body, advance a
// participant's cursor, or retry the original operation on another service.
import { check, connect, text } from "../shells/codex/runtime.mjs";

const endpoint = "/api/exoskeleton/thought";
const legacyLimit = 1000;
const failures = {
  missing_runtime: "没有找到运行记录",
  invalid_runtime: "运行记录无法核实",
  invalid_origin: "运行地址无法核实",
  identity_mismatch: "服务与运行记录不符",
  not_ready: "服务尚未就绪",
  timeout: "查询超时",
  refused: "连接被拒绝",
  rejected: "本次查询未获准",
  unavailable: "暂时无法核对",
  truncated: "旧版列表未显示全部议题",
  unsupported: "未确认支持按这封来信精确查找",
};

async function lookup(query, useBootstrap, connectService) {
  const source = useBootstrap ? "试用服务" : "正式服务";
  const failed = reason => ({ problem: { source, useBootstrap, reason, notice: source + failures[reason] + "。" } });
  try {
    const api = useBootstrap ? await connectService({ thoughtTrial: true }) : await connectService();
    const byPost = query.postRef !== undefined;
    const exact = byPost || query.deliveryId !== undefined;
    const result = await api(endpoint, exact
      ? { action: "locate", ...query }
      : { action: "list", ...query, limit: legacyLimit });
    // Old services may ignore unfamiliar fields or return a default list.
    // Even a single title in that list isn't a receipt for this invitation.
    if (byPost && (result?.byPost !== true || result.postRef !== query.postRef)) return failed("unsupported");
    if (query.deliveryId !== undefined && result?.byDelivery !== true) return failed("unsupported");
    if (result?.ok !== true || !Array.isArray(result.topics)) return failed("unavailable");
    if (exact && result.topics.length && (result.topics.length !== 1 || !result.topics[0])) return failed("unavailable");
    // Older services ignore topicId. Never return unrelated entries or
    // mistake a full page of recent titles for a complete negative result.
    const row = exact ? result.topics[0] :
      result.topics.find(t => (t?.topicId ?? t?.id) === query.topicId);
    if (!row) return result.topics.length >= legacyLimit ? failed("truncated") : {};
    const topicId = row.topicId ?? row.id;
    if (typeof topicId !== "string" || !topicId.trim()) return failed("unavailable");
    return { topic: {
      topicId, ...(byPost ? {postRef:query.postRef} : {title:row.title}), state: row.state ?? row.status,
      latestSeq: row.latestSeq, updatedAt: row.updatedAt, source, useBootstrap,
      read: { action: "read", topicId, useBootstrap },
    } };
  } catch (error) {
    const reason = error?.structuredContent?.reason;
    return failed(Object.hasOwn(failures, reason) ? reason : "unavailable");
  }
}

// The CLI obtains both identity fields from the original host. Missing
// identity would be interpreted as the local owner, so never omit either.
export async function locateTopic({ topicId, deliveryId, postRef, actor, sessionId }, connectService = connect) {
  check([topicId,deliveryId,postRef].filter(v=>v!==undefined).length===1,
    "请从来信里的完整帖号、原议题编号和原投递编号中选一个。");
  const query = {
    actor: text(actor, "原会话所属软件", 80),
    sessionId: text(sessionId, "原会话", 180),
  };
  let targets=[false,true];
  if (postRef !== undefined) {
    const m=/^(正式|试用)第 *([1-9]\d{0,15}) *帖$/u.exec(text(postRef,"原帖号",40));
    check(m&&Number.isSafeInteger(Number(m[2])), "请保留来信里的完整帖号，如“正式第 12 帖”或“试用第 12 帖”。");
    query.postRef=m[1]+"第 "+m[2]+" 帖";
    targets=[m[1]==="试用"];
  } else if (deliveryId !== undefined) query.deliveryId=text(deliveryId,"原投递编号",200);
  else query.topicId=text(topicId,"原议题编号",120);
  const checks = await Promise.all(targets.map(trial => lookup(query, trial, connectService)));
  const topics = checks.flatMap(r => r.topic ? [r.topic] : []);
  const unavailable = checks.flatMap(r => r.problem ? [r.problem] : []);
  const result = { topics, unavailable };
  if (unavailable.length === checks.length)
    return { ok: false, ...result, errorCode: "lookup_unavailable",
      error: (query.postRef ? unavailable[0].notice : "两处服务都未能核对。")+"请稍后再查，原帖可能仍在。" };
  const notice = topics.length > 1 ? "两处服务都有匹配记录，请选原来的服务。" :
    topics.length ? "在" + topics[0].source + "找到原帖。把 read 中的参数交给原会话的 read 命令即可打开。" :
    query.postRef ? "原服务中未找到当前会话可见的对应记录。请核对完整帖号和收件会话。" :
    unavailable.length ? "只核对了一处服务，尚不能判断另一处是否有原帖。" :
    "两处服务都未找到当前会话可见的对应记录。请核对原邀请和收件会话。";
  const pending = deliveryId && !topics.length ? " 新来信可能尚未登记，请稍后按原投递号再查，不要重新发送。" : "";
  return { ok: true, ...result, notice:notice+pending };
}
