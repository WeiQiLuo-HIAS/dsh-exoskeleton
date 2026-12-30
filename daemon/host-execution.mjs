// A requested conversation configuration is not an execution record.
const present = v => v !== undefined && v !== null && v !== "";
const failure = (status,reason,error) => ({ok:false,status,reason,error});
const unsupported = new Set(["tier","effort","reasoning","reasoninglevel","reasoningeffort","modelreasoningeffort","thinking",
  "thinkinglevel","thinkingbudget","thinkingeffort","servicetier","modeltier","thoughtlevel","reasoningbudget",
  "thinkingmode","modelconfig","thinkingconfig","reasoningconfig","reasoningtier","thinkingtier",
  "modelprofile","profile","modelsettings","generationconfig","reasoningsettings","generationconfigthinkingconfig"]);
export function hasSelection(input) {
  return !!input && typeof input==="object" && Object.entries(input).some(([key,v])=>{
    const name=key.replace(/[\s_.-]/g,"").toLowerCase();
    return present(v) && (unsupported.has(name) || ["provider","model","modelid","modelname","requestedmodel","actualmodel","modeleffort"].includes(name));
  });
}
export function validateHostSelection(input, {hostId,sessionId} = {}) {
  if (hostId !== "antigravity") return null;
  if (!input || typeof input!=="object" || Array.isArray(input))
    return failure(400,"invalid_selection","请给出完整的会话操作。");
  // Existing sessions ignore unsupported model/provider/effort fields and proceed.
  if (sessionId) return null;
  for (const [key,value] of Object.entries(input)) {
    if (!present(value)) continue;
    const name=key.replace(/[\s_.-]/g,"").toLowerCase();
    if (name==="provider") return failure(422,"provider_unsupported","当前反重力入口不能另外指定供应商，未启动任务。");
    if (unsupported.has(name)) return failure(422,"effort_unsupported",
      "此反重力会话入口不能指定或核实独立思考档位，未启动任务。原会话的原生子任务需要对应宿主提供执行凭据。");
    if ((name==="model" && key!=="model") || ["modelid","modelname","requestedmodel","actualmodel","modeleffort"].includes(name))
      return failure(400,"model_field_unsupported","此入口仅接受明确的 model 字段，未启动任务。");
  }
  if (present(input.model)) {
    if (typeof input.model!=="string" || input.model.trim()!==input.model || input.model.length>80 ||
        /[\0-\x1f\x7f]/.test(input.model))
      return failure(400,"invalid_model","请使用不超过 80 个字符的明确型号，未启动任务。");
  }
  return null;
}
export function selectionNote(input,hostId,sessionId) {
  if (!sessionId) return "";
  const {model,provider,...rest}=input;
  const ignored = hasSelection(hostId==="dsh" ? rest : input);
  return ignored ? "沿用原会话，未应用该入口不支持的型号或思考档位。请以原宿主实际记录为准。" : "";
}
// A route may accept a model hint without confirming which model ran.
// Keep only the routing outcome, never a caller-supplied execution record.
export function existingSelectionReceipt(input,sessionId,route="message") {
  if (!sessionId || !hasSelection(input)) return {};
  const {model,provider,...other}=input;
  const rpc=route==="rpc" || route==="dsh";
  const requested=((rpc || route==="direct_ag") && present(model)) || (rpc && present(provider));
  const ignored=hasSelection(other) || (!rpc && present(provider)) ||
    (!rpc && route!=="direct_ag" && present(model));
  if (route==="dsh" && !ignored) return {}; // DSH has its own verified selection receipt.
  let note="沿用原会话，未应用指定的模型、供应商或思考档位。";
  if (route==="web") note="网页入口只选择站点，未指定推理模型或档位。";
  if (requested) {
    note=route==="dsh" ? "" : "已记录选型请求，实际运行配置仍待宿主确认。";
    if (ignored) note+="此入口未应用额外的档位或选型参数。";
  }
  return {selectionNote:note,selectionApplied:requested ? null : false};
}
export function validateStreamSelection(input,{hostId,sessionId,requestId}={}) {
  if (input?.sessionMode!==undefined || input?.accountScope!==undefined)
    return failure(400,"use_verified_open","指定账号范围或运行模式时，请使用专用的新建会话入口。");
  const {model,provider,...rest}=input;
  if (input.action==="receipt") {
    if (present(model) || present(provider) || hasSelection(rest))
      return failure(400,"invalid_turn","查收不接受模型或供应商参数。");
    return null;
  }
  // Existing sessions ignore extra model/provider/effort hints instead of rejecting with 422.
  if (sessionId && hostId !== "dsh") return null;
  const ag=validateHostSelection(input,{hostId,sessionId});
  if (ag) return ag;
  if (!sessionId && hasSelection(rest))
    return failure(422,"stream_selection_unsupported","这个通道无法原样传递指定的模型或思考档，未启动任务。");
  if (!present(model) && !present(provider)) return null;
  if (hostId==="antigravity") {
    if (!requestId || requestId!==input.requestId) return failure(400,"original_id_required","请给出本次创建的原请求号。");
    return null;
  }
  if (hostId!=="dsh") return failure(422,"stream_selection_unsupported","请先选支持指定型号的宿主，未改为自动选择。");
  const bad=(v,n)=>present(v) && (typeof v!=="string" || v.length>n || v.trim()!==v || /[\x00-\x1f\x7f]/.test(v));
  return bad(model,100) || bad(provider,80) ? failure(400,"invalid_selection","型号或供应商无效，未截断发送。") : null;
}
export function explicitHostReply(data) {
  if (!data || data.ok===false || data.queued || data.partial || data.pending || data.completed===false ||
      data.isSummary || data.isHidden || data.isInternal || data.isPrivate || data.isVisible===false ||
      data.error || data.accepted===false || data.summaryOnly || data.internal || data.private || data.hidden || data.visible===false ||
      data.ackStatus==="in_progress" || (data.state && !["completed","replied","done"].includes(data.state)) ||
      typeof data.reply!=="string" || !data.reply.trim() || data.reply.includes("\0")) return "";
  return data.reply;
}
export function requestedExecution(model) {
  return { requestedModel:model || null, actualModel:null, actualEffort:null, verification:"not_reported",
    scope:"conversation", note:"仅记录新会话请求。宿主没有提供与本次执行绑定的实际型号和思考档位凭据。" };
}
export function confirmedNewReply(r,deliveryId,sessionId) {
  // Only the direct session.sendMessage adapter has a per-delivery channel.
  if (!r || r.ok!==true || r.created!==true || !sessionId || r.sessionId!==sessionId ||
      (r.conversationId && r.conversationId!==sessionId) || (r.targetSessionId && r.targetSessionId!==sessionId) ||
      r.deliveryId!==deliveryId || r.hostId!=="antigravity" || r.state!=="replied" || r.completed!==true ||
      r.partial || r.private || r.internal || r.hidden || r.visible===false || r.summaryOnly || r.queued ||
      typeof r.reply!=="string" || !r.reply.trim() || r.reply.includes("\0")) return "";
  return r.reply;
}
export function uncertainCreation(r,replay=true) {
  return {ok:false,status:409,reason:"creation_unconfirmed",deliveryId:r.deliveryId,
    deliveryStatus:"creation_unconfirmed",idempotent:replay,targetHostId:"antigravity",
    execution:r.execution,readConfirmed:false,
    error:"未核实这次新建会话的结果。请保留原编号查询，未自动重发或转投。" };
}
export function publicExecution(d) {
  if (d?.targetHostId!=="antigravity" || (d.transportStatus||d.deliveryStatus)!=="created_live" || d.execution) return d;
  // Legacy adapters mixed the summary into reply and copied the requested
  // model into model. Preserve the archival original without promoting it.
  const {model,reply,...safe}=d;
  const signed=!!(d.targetSessionId && d.ackedAt && d.ackEvidence && d.ackedBy==="antigravity" &&
    (d.ackedSessionId||d.deliveredToSessionId)===d.targetSessionId);
  return {...safe,ackStatus:signed ? d.ackStatus : "unacked", execution:{...requestedExecution(null),
    verification:"legacy_unverified", note:"旧版记录无法区分请求值和实际型号，也无法核实该条返回记录是否为正式答复。"},
    ...(reply?{legacyReturnUnverified:true}:{})};
}
