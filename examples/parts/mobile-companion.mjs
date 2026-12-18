/**
 * 官方单文件热插拔生态零件：无线移动伴侣生态桥（无线伴侣 v2 协议）。
 * 放入 `<homeDir>/parts/mobile-companion.mjs` 或 `<workspace>/.workbench/parts/mobile-companion.mjs`
 * 即可零编译热挂载 `worker.errand`、`wb_mobile`、`/remote/ping`、`/remote/mobile/{poll,result,discover,pair}`、
 * `:8952` 局域网网关以及零防火墙出站反连引擎（`:8953` + UDP `:8954` + mDNS `:5353`）。
 */
import { execFile } from "node:child_process";
import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import dgram from "node:dgram";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir, hostname, networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";

const PRESENCE_TTL_MS = 90_000;
const DEFAULT_COMPANION_PORT = 8953;
const DISCOVER_UDP_PORT = 8954;
const MDNS_PORT = 5353;
const MDNS_MULTICAST_ADDR = "224.0.0.251";
const MDNS_SERVICE_TYPE = "_dsh-exoskeleton._tcp.local.";
const MDNS_COMPANION_SERVICE_TYPE = "_shellmind._tcp.local.";
const MDNS_META_QUERY = "_services._dns-sd._udp.local.";
const MDNS_PEER_TTL_MS = 60_000;
const PAIR_REQUEST_TTL_MS = 60_000;
const PAIR_CODE_TTL_MS = 5 * 60_000;
const PAIR_CODE_RENEW_THRESHOLD_MS = 90_000;
const PAIR_CODE_MAX_ATTEMPTS = 5;
const PAIR_REQ_MAX_PENDING = 3;
const PAIR_REQ_RATE_LIMIT_PER_MIN = 5;
const PAIR_CODE_RATE_LIMIT_PER_MIN = 10;
const FALLBACK_LAN_PORTS = [8955, 8956, 8957, 8958, 8959, 8960, 8961, 8962, 0];
const OUTBOX_MAX_PROCESSED = 256;
const HUB_KEY = Symbol.for("dsh-workbench-v2.mobile-companion.hub");
const PAIR_CODE_STORE_KEY = Symbol.for("dsh-workbench-v2.mobile-pair-code-store");
const APPROVAL_REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const SHARED_IDEMPOTENCY_KEY = Symbol.for("dsh-workbench-v2.remote-idempotency");
const HTTP_STATUS_SYM = Symbol("companionHttpStatus");
const ARTIFACT_IDEM_TTL_MS = 10 * 60 * 1000;
const ARTIFACT_IDEM_MAX = 200;
const VIRTUAL_NIC_RE = /vethernet|wsl|hyper-v|docker|vbox|vmware|virtual|loopback|tun|tap|wintun|zerotier|tailscale|wireguard|clash|mihomo|sing-box|meta|radmin|hamachi|vpn|nekobox|v2ray|shadowsocks|openvpn|nordlynx|proton/i;
const FALLBACK_FLASH_MODEL = { provider: "deepseek-account", model: "deepseek-flash" };

const OP_TO_MCP_TOOL = {
  bg_search: "mobile_search",
  mobile_search: "mobile_search",
  bg_scroll_collect: "mobile_scroll_collect",
  mobile_scroll_collect: "mobile_scroll_collect",
  bg_open: "mobile_open",
  mobile_open: "mobile_open",
  bg_action: "mobile_act",
  bg_act_batch: "mobile_act",
  mobile_act: "mobile_act",
  bg_snapshot: "mobile_snapshot",
  mobile_snapshot: "mobile_snapshot",
  bg_handoff_human: "mobile_handoff",
  mobile_handoff: "mobile_handoff",
  bg_catalog: "mobile_catalog",
  mobile_catalog: "mobile_catalog",
  bg_close: "mobile_close",
  mobile_close: "mobile_close",
  bg_recipe: "mobile_recipe",
  mobile_recipe: "mobile_recipe",
};

function mapOpToMcpToolName(op) {
  const clean = typeof op === "string" ? op.trim() : "";
  if (!clean) return "";
  return OP_TO_MCP_TOOL[clean] || clean;
}

function parseMcpToolResult(mcpRes) {
  const result = mcpRes?.result && typeof mcpRes.result === "object" ? mcpRes.result : {};
  const content = Array.isArray(result.content) ? result.content : [];
  const textParts = [];
  const images = [];
  let structured = {};
  if (result.structuredContent && typeof result.structuredContent === "object" && !Array.isArray(result.structuredContent)) {
    structured = { ...result.structuredContent };
  }
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      const trimmed = block.text.trim();
      if (!trimmed) continue;
      textParts.push(trimmed);
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            structured = { ...structured, ...parsed };
          }
        } catch { /* keep as plain text */ }
      }
    } else if (block.type === "image" && typeof block.data === "string" && block.data.trim()) {
      const mimeType = typeof block.mimeType === "string" && block.mimeType.trim() ? block.mimeType.trim() : "image/jpeg";
      images.push({ mimeType, base64: block.data.trim() });
    }
  }
  const combinedText = textParts.join("\n").trim();
  const ok = result.isError === true ? false : (structured.ok !== false);
  return {
    ...structured,
    ok,
    ...(combinedText && structured.text === undefined ? { text: combinedText } : {}),
    ...(images.length > 0 ? { screenshotJpegB64: images[0].base64, _mcpImages: images } : {}),
  };
}

function resolveRoleModelFromConfig(env, roleId) {
  const fromEnv = env?.config?.roleModels?.[roleId];
  if (fromEnv && typeof fromEnv === "object" && typeof fromEnv.model === "string" && fromEnv.model.trim()) {
    return {
      ...(typeof fromEnv.provider === "string" && fromEnv.provider.trim() ? { provider: fromEnv.provider.trim() } : {}),
      model: fromEnv.model.trim(),
      ...(typeof fromEnv.reasoningEffort === "string" && fromEnv.reasoningEffort.trim()
        ? { reasoningEffort: fromEnv.reasoningEffort.trim() }
        : {}),
    };
  }
  const homeDir = typeof env?.homeDir === "string" ? env.homeDir.trim() : "";
  if (homeDir) {
    try {
      const cfgPath = join(homeDir, "config.json");
      if (existsSync(cfgPath)) {
        const disk = JSON.parse(readFileSync(cfgPath, "utf8"));
        const m = disk?.roleModels?.[roleId];
        if (m && typeof m === "object" && typeof m.model === "string" && m.model.trim()) {
          return {
            ...(typeof m.provider === "string" && m.provider.trim() ? { provider: m.provider.trim() } : {}),
            model: m.model.trim(),
            ...(typeof m.reasoningEffort === "string" && m.reasoningEffort.trim()
              ? { reasoningEffort: m.reasoningEffort.trim() }
              : {}),
          };
        }
      }
    } catch { /* ignore */ }
  }
  return null;
}

function getActiveTurnFromRegistry(sessionId) {
  const reg = globalThis[APPROVAL_REGISTRY_KEY];
  if (!reg || !(reg.activeTurns instanceof Map)) return null;
  if (sessionId && reg.activeTurns.has(sessionId)) return reg.activeTurns.get(sessionId);
  let latest = null;
  for (const t of reg.activeTurns.values()) latest = t;
  return latest;
}

function shouldPreferFlashFromRegistry(sessionId) {
  const reg = globalThis[APPROVAL_REGISTRY_KEY];
  if (!reg || !(reg.turnPreferFlash instanceof Map)) return false;
  if (sessionId && reg.turnPreferFlash.get(sessionId)) return true;
  for (const v of reg.turnPreferFlash.values()) {
    if (v) return true;
  }
  return false;
}

function clipUtf8Bytes(text, maxBytes = 1150) {
  const str = String(text ?? "").trim();
  if (!str) return "";
  if (Buffer.byteLength(str, "utf8") <= maxBytes) return str;
  let end = Math.min(str.length, maxBytes);
  while (end > 0 && Buffer.byteLength(str.slice(0, end), "utf8") > maxBytes - 3) {
    end -= 1;
  }
  return `${str.slice(0, end)}…`;
}

function normalizeWorkspaceKey(dir) {
  const abs = resolve(String(dir || process.cwd()));
  const normalized = abs.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function getOrCreateHub() {
  if (!globalThis[HUB_KEY]) {
    globalThis[HUB_KEY] = {
      server: null,
      port: 0,
      listening: false,
      error: undefined,
      fallbackFrom: undefined,
      udpSocket: null,
      udpPort: 0,
      mdnsSocket: null,
      mdnsPort: 0,
      mdnsDiscoveredPeers: new Map(),
      inboundPairRequests: new Map(),
      pairRateLimits: new Map(),
      pairingCodeSession: null,
      workspaces: new Map(),
      starting: null,
      requestedPort: -1,
      strictLanPort: false,
      chain: Promise.resolve(),
    };
  }
  const hub = globalThis[HUB_KEY];
  if (!(hub.mdnsDiscoveredPeers instanceof Map)) hub.mdnsDiscoveredPeers = new Map();
  if (!(hub.inboundPairRequests instanceof Map)) hub.inboundPairRequests = new Map();
  if (!(hub.pairRateLimits instanceof Map)) hub.pairRateLimits = new Map();
  if (!(hub.workspaces instanceof Map)) hub.workspaces = new Map();
  if (!hub.chain || typeof hub.chain.then !== "function") hub.chain = Promise.resolve();
  if (hub.pairingCodeSession === undefined) hub.pairingCodeSession = null;
  const shared = getSharedPairCodeStore();
  if (!hub.pairingCodeSession && shared.session) {
    hub.pairingCodeSession = shared.session;
  } else if (hub.pairingCodeSession && !shared.session) {
    shared.session = hub.pairingCodeSession;
  }
  return hub;
}

function getSharedPairCodeStore() {
  const existing = globalThis[PAIR_CODE_STORE_KEY];
  if (existing && typeof existing === "object") return existing;
  const created = { session: null, lastInvalidatedCode: "" };
  globalThis[PAIR_CODE_STORE_KEY] = created;
  return created;
}

function sanitizePersistedPairSession(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const code = typeof raw.code === "string" ? raw.code.trim() : "";
  const expiresAt = typeof raw.expiresAt === "number" && Number.isFinite(raw.expiresAt) ? raw.expiresAt : 0;
  if (!/^\d{6}$/.test(code) || expiresAt <= 0) return null;
  const failedAttempts = Number.isInteger(raw.failedAttempts) && raw.failedAttempts >= 0 ? raw.failedAttempts : 0;
  const maxAttempts = Number.isInteger(raw.maxAttempts) && raw.maxAttempts > 0 ? raw.maxAttempts : PAIR_CODE_MAX_ATTEMPTS;
  return {
    code,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    expiresAt,
    failedAttempts,
    maxAttempts,
    precomputed: raw.precomputed !== false,
  };
}

function readPairCodeStateFile(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return {
      session: sanitizePersistedPairSession(raw.session),
      lastInvalidatedCode: typeof raw.lastInvalidatedCode === "string" ? raw.lastInvalidatedCode.trim() : "",
      updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function writePairCodeStateFile(filePath, state) {
  if (!filePath) return;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const payload = `${JSON.stringify(state, null, 2)}\n`;
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, payload, "utf8");
    try {
      renameSync(tmp, filePath);
    } catch (err) {
      const code = err && typeof err === "object" ? err.code : "";
      if (code === "EPERM" || code === "EACCES" || code === "EBUSY") {
        try { writeFileSync(filePath, payload, "utf8"); } finally {
          try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
        }
        return;
      }
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* best-effort cross-process sync */ }
}

function setSharedPairCodeSession(hub, session, stateFilePath = "") {
  hub.pairingCodeSession = session;
  const shared = getSharedPairCodeStore();
  shared.session = session;
  if (stateFilePath) {
    writePairCodeStateFile(stateFilePath, {
      session,
      lastInvalidatedCode: shared.lastInvalidatedCode || "",
      updatedAt: Date.now(),
    });
  }
}

function clearSharedPairCodeSession(hub, invalidatedCode = "", stateFilePath = "") {
  const shared = getSharedPairCodeStore();
  if (invalidatedCode) shared.lastInvalidatedCode = invalidatedCode;
  shared.session = null;
  hub.pairingCodeSession = null;
  if (stateFilePath) {
    writePairCodeStateFile(stateFilePath, {
      session: null,
      lastInvalidatedCode: shared.lastInvalidatedCode || "",
      updatedAt: Date.now(),
    });
  }
}

function resolveHubWorkspace(hub, url) {
  const wsParam = url?.searchParams?.get("workspaceDir")?.trim();
  if (wsParam) {
    return hub.workspaces.get(normalizeWorkspaceKey(wsParam)) || null;
  }
  for (const entry of hub.workspaces.values()) {
    try {
      if (entry.isHostAttached?.()) return entry;
    } catch { /* ignore */ }
  }
  return hub.workspaces.values().next().value || null;
}

async function closeHubUdpResponder(hub) {
  const sock = hub.udpSocket;
  hub.udpSocket = null;
  hub.udpPort = 0;
  if (!sock) return;
  await new Promise((resolveDone) => {
    try {
      sock.close(() => resolveDone());
    } catch {
      resolveDone();
    }
  });
}

async function openHubUdpResponder(hub, port) {
  await closeHubUdpResponder(hub);
  if (!Number.isInteger(port) || port <= 0) return;
  await new Promise((resolveDone) => {
    let sock;
    try {
      sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      resolveDone();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolveDone();
    };
    sock.on("error", () => {
      if (!settled) {
        try { sock.close(); } catch { /* ignore */ }
        done();
      }
    });
    sock.on("message", (msg, rinfo) => {
      if (!hub.listening || hub.port <= 0) return;
      if (!isPrivateOrLoopbackPeer(rinfo?.address)) return;
      const raw = msg.toString("utf8").trim();
      let isFindHub = raw === "DSH_EXOSKELETON_FIND_HUB";
      if (!isFindHub && raw.startsWith("{")) {
        try {
          const parsed = JSON.parse(raw);
          isFindHub = Boolean(parsed && typeof parsed === "object" && parsed.op === "discover_hub");
        } catch { /* ignore */ }
      }
      if (!isFindHub) return;
      const reply = Buffer.from(JSON.stringify({
        ok: true,
        service: "dsh-exoskeleton",
        role: "desktop-hub",
        contractVersion: 2,
        hostname: hostname(),
        lanPort: hub.port,
        urls: computeCandidateUrls(hub.port),
      }), "utf8");
      try {
        sock.send(reply, rinfo.port, rinfo.address);
      } catch { /* ignore */ }
    });
    try {
      sock.bind(port, "0.0.0.0", () => {
        hub.udpSocket = sock;
        hub.udpPort = port;
        sock.unref?.();
        done();
      });
    } catch {
      try { sock.close(); } catch { /* ignore */ }
      done();
    }
  });
}

function decodeDnsName(buf, startOffset) {
  const labels = [];
  let offset = startOffset;
  let endOffset = -1;
  let jumps = 0;
  while (offset < buf.length) {
    const len = buf[offset];
    if (len === 0) {
      if (endOffset === -1) endOffset = offset + 1;
      return { name: labels.length ? `${labels.join(".")}.` : ".", nextOffset: endOffset };
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= buf.length) return null;
      if (endOffset === -1) endOffset = offset + 2;
      jumps += 1;
      if (jumps > 16) return null;
      const ptr = ((len & 0x3f) << 8) | buf[offset + 1];
      if (ptr >= buf.length) return null;
      offset = ptr;
      continue;
    }
    if ((len & 0xc0) !== 0) return null;
    offset += 1;
    if (offset + len > buf.length) return null;
    labels.push(buf.subarray(offset, offset + len).toString("utf8"));
    offset += len;
  }
  return null;
}

function encodeDnsName(fqdn) {
  const parts = String(fqdn || "").replace(/\.+$/, "").split(".").filter(Boolean);
  const chunks = [];
  for (const part of parts) {
    const b = Buffer.from(part, "utf8");
    if (b.length === 0 || b.length > 63) continue;
    chunks.push(Buffer.from([b.length]), b);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function encodeDnsTxtRdata(entries) {
  const chunks = [];
  for (const entry of entries) {
    const b = Buffer.from(String(entry), "utf8");
    if (b.length > 255) continue;
    chunks.push(Buffer.from([b.length]), b);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : Buffer.from([0]);
}

function encodeDnsSrvRdata(port, targetFqdn) {
  const head = Buffer.alloc(6);
  head.writeUInt16BE(0, 0);
  head.writeUInt16BE(0, 2);
  head.writeUInt16BE(port, 4);
  return Buffer.concat([head, encodeDnsName(targetFqdn)]);
}

function encodeDnsARdata(ip) {
  const parts = String(ip).split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return Buffer.from(parts);
}

function encodeDnsRr(name, type, rrClass, ttl, rdata) {
  const nameBuf = encodeDnsName(name);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(type, 0);
  meta.writeUInt16BE(rrClass, 2);
  meta.writeUInt32BE(ttl, 4);
  meta.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([nameBuf, meta, rdata]);
}

function buildMdnsResponsePacket(msg, hubPort) {
  if (!Buffer.isBuffer(msg) || msg.length < 12) return null;
  const reqId = msg.readUInt16BE(0);
  const flags = msg.readUInt16BE(2);
  if ((flags & 0x8000) !== 0) return null;
  const qdcount = msg.readUInt16BE(4);
  if (qdcount === 0) return null;

  let offset = 12;
  const questions = [];
  for (let i = 0; i < qdcount; i += 1) {
    const decoded = decodeDnsName(msg, offset);
    if (!decoded) return null;
    offset = decoded.nextOffset;
    if (offset + 4 > msg.length) return null;
    const qtype = msg.readUInt16BE(offset);
    const qclass = msg.readUInt16BE(offset + 2);
    offset += 4;
    const baseClass = qclass & 0x7fff;
    if (baseClass !== 1 && baseClass !== 255) continue;
    questions.push({ qname: decoded.name.toLowerCase(), qtype, isQu: (qclass & 0x8000) !== 0 });
  }
  if (questions.length === 0) return null;

  const rawHost = String(hostname() || "dsh-exoskeleton")
    .replace(/\.local\.?$/i, "")
    .replace(/[^a-zA-Z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "") || "dsh-exoskeleton";
  const hostFqdn = `${rawHost.slice(0, 63)}.local.`;
  const instanceFqdn = `${rawHost.slice(0, 48)}.${MDNS_SERVICE_TYPE}`;
  const txtRdata = encodeDnsTxtRdata([
    "v=2",
    "service=dsh-exoskeleton",
    "path=/api/workbench-v2/remote",
    "mcp=/api/workbench-v2/remote/mcp",
    "skill=/api/workbench-v2/remote/skill.md",
  ]);
  const srvRdata = encodeDnsSrvRdata(hubPort, hostFqdn);
  const lanIps = listRankedLanIpv4().map((r) => r.ip);
  if (lanIps.length === 0) lanIps.push("127.0.0.1");

  const answerMap = new Map();
  const extraMap = new Map();
  const addRec = (targetMap, name, type, cacheFlush, ttl, rdata) => {
    if (!rdata) return;
    const key = `${name.toLowerCase()}|${type}|${rdata.toString("hex")}`;
    if (!targetMap.has(key)) targetMap.set(key, { name, type, cacheFlush, ttl, rdata });
  };
  const addARecs = (targetMap, cacheFlush) => {
    for (const ip of lanIps) {
      addRec(targetMap, hostFqdn, 1, cacheFlush, 120, encodeDnsARdata(ip));
    }
  };

  let matchedAny = false;
  let anyQu = false;
  for (const q of questions) {
    const { qname, qtype, isQu } = q;
    if (qname === MDNS_META_QUERY) {
      if (qtype === 12 || qtype === 255) {
        matchedAny = true;
        if (isQu) anyQu = true;
        addRec(answerMap, MDNS_META_QUERY, 12, false, 4500, encodeDnsName(MDNS_SERVICE_TYPE));
      }
    } else if (qname === MDNS_SERVICE_TYPE) {
      if (qtype === 12 || qtype === 255) {
        matchedAny = true;
        if (isQu) anyQu = true;
        addRec(answerMap, MDNS_SERVICE_TYPE, 12, false, 4500, encodeDnsName(instanceFqdn));
        addRec(extraMap, instanceFqdn, 33, true, 120, srvRdata);
        addRec(extraMap, instanceFqdn, 16, true, 4500, txtRdata);
        addARecs(extraMap, true);
      }
    } else if (qname === instanceFqdn.toLowerCase()) {
      if (qtype === 33 || qtype === 16 || qtype === 255) {
        matchedAny = true;
        if (isQu) anyQu = true;
        if (qtype === 33 || qtype === 255) {
          addRec(answerMap, instanceFqdn, 33, true, 120, srvRdata);
          addARecs(extraMap, true);
        }
        if (qtype === 16 || qtype === 255) {
          addRec(answerMap, instanceFqdn, 16, true, 4500, txtRdata);
        }
      }
    } else if (qname === hostFqdn.toLowerCase()) {
      if (qtype === 1 || qtype === 255) {
        matchedAny = true;
        if (isQu) anyQu = true;
        addARecs(answerMap, true);
      }
    }
  }
  if (!matchedAny || answerMap.size === 0) return null;

  for (const key of answerMap.keys()) extraMap.delete(key);
  return {
    reqId,
    anyQu,
    buildBytes(sendUnicast) {
      const header = Buffer.alloc(12);
      header.writeUInt16BE(sendUnicast ? reqId : 0, 0);
      header.writeUInt16BE(0x8400, 2);
      header.writeUInt16BE(0, 4);
      header.writeUInt16BE(answerMap.size, 6);
      header.writeUInt16BE(0, 8);
      header.writeUInt16BE(extraMap.size, 10);
      const chunks = [header];
      for (const rec of answerMap.values()) {
        const cls = !sendUnicast && rec.cacheFlush ? 0x8001 : 0x0001;
        chunks.push(encodeDnsRr(rec.name, rec.type, cls, rec.ttl, rec.rdata));
      }
      for (const rec of extraMap.values()) {
        const cls = !sendUnicast && rec.cacheFlush ? 0x8001 : 0x0001;
        chunks.push(encodeDnsRr(rec.name, rec.type, cls, rec.ttl, rec.rdata));
      }
      return Buffer.concat(chunks);
    },
  };
}

function buildMdnsBrowsePacket(serviceType = MDNS_COMPANION_SERVICE_TYPE, reqId = 0) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(reqId & 0xffff, 0);
  header.writeUInt16BE(0x0000, 2); // standard query
  header.writeUInt16BE(1, 4); // qdcount = 1
  const qTail = Buffer.alloc(4);
  qTail.writeUInt16BE(12, 0); // PTR
  qTail.writeUInt16BE(0x8001, 2); // IN + QU (prefer unicast reply for hotspot/AP isolation)
  return Buffer.concat([header, encodeDnsName(serviceType), qTail]);
}

function decodeDnsTxtRdata(buf) {
  const kv = {};
  const list = [];
  let off = 0;
  while (off < buf.length) {
    const len = buf[off];
    off += 1;
    if (len === 0 || off + len > buf.length) break;
    const str = buf.subarray(off, off + len).toString("utf8");
    off += len;
    list.push(str);
    const eq = str.indexOf("=");
    if (eq > 0) {
      kv[str.slice(0, eq).trim()] = str.slice(eq + 1).trim();
    }
  }
  return { kv, list };
}

function parseMdnsServiceRecords(msg, serviceType = MDNS_COMPANION_SERVICE_TYPE, fallbackIp = "") {
  if (!Buffer.isBuffer(msg) || msg.length < 12) return [];
  const flags = msg.readUInt16BE(2);
  if ((flags & 0x8000) === 0) return [];
  const qdcount = msg.readUInt16BE(4);
  const ancount = msg.readUInt16BE(6);
  const nscount = msg.readUInt16BE(8);
  const arcount = msg.readUInt16BE(10);
  const totalRr = ancount + nscount + arcount;
  if (totalRr === 0 || totalRr > 128) return [];

  let offset = 12;
  for (let i = 0; i < qdcount; i += 1) {
    const qd = decodeDnsName(msg, offset);
    if (!qd) return [];
    offset = qd.nextOffset + 4;
    if (offset > msg.length) return [];
  }

  const wantedType = String(serviceType || MDNS_COMPANION_SERVICE_TYPE).toLowerCase();
  const ptrInstances = new Set();
  const srvMap = new Map();
  const txtMap = new Map();
  const aMap = new Map();

  for (let i = 0; i < totalRr; i += 1) {
    const nm = decodeDnsName(msg, offset);
    if (!nm) break;
    offset = nm.nextOffset;
    if (offset + 10 > msg.length) break;
    const type = msg.readUInt16BE(offset);
    const rdlen = msg.readUInt16BE(offset + 8);
    const rdataStart = offset + 10;
    const rdataEnd = rdataStart + rdlen;
    if (rdataEnd > msg.length) break;
    offset = rdataEnd;

    const nameLow = nm.name.toLowerCase();
    if (type === 12 && nameLow === wantedType) {
      const target = decodeDnsName(msg, rdataStart);
      if (target?.name) ptrInstances.add(target.name);
    } else if (type === 33 && rdlen >= 7) {
      const port = msg.readUInt16BE(rdataStart + 4);
      const target = decodeDnsName(msg, rdataStart + 6);
      if (port >= 1 && port <= 65535 && target?.name) {
        srvMap.set(nameLow, { instanceName: nm.name, port, hostFqdn: target.name });
      }
    } else if (type === 16) {
      txtMap.set(nameLow, decodeDnsTxtRdata(msg.subarray(rdataStart, rdataEnd)));
    } else if (type === 1 && rdlen === 4) {
      const ip = `${msg[rdataStart]}.${msg[rdataStart + 1]}.${msg[rdataStart + 2]}.${msg[rdataStart + 3]}`;
      if (isPrivateOrLoopbackPeer(ip) && !isFakeIp19818(ip) && !ip.startsWith("169.254.") && !ip.startsWith("127.")) {
        const list = aMap.get(nameLow) || [];
        if (!list.includes(ip)) list.push(ip);
        aMap.set(nameLow, list);
      }
    }
  }

  for (const [instLow, srv] of srvMap.entries()) {
    if (instLow.endsWith(`.${wantedType}`)) ptrInstances.add(srv.instanceName);
  }

  const results = [];
  for (const instName of ptrInstances) {
    const instLow = instName.toLowerCase();
    const srv = srvMap.get(instLow);
    const txt = txtMap.get(instLow)?.kv || {};
    const port = srv?.port || (Number.isInteger(Number(txt.port)) && Number(txt.port) >= 1 && Number(txt.port) <= 65535 ? Number(txt.port) : 0);
    if (!port) continue;
    const hostLow = srv?.hostFqdn ? srv.hostFqdn.toLowerCase() : "";
    const ips = hostLow && aMap.has(hostLow) ? [...aMap.get(hostLow)] : [];
    const cleanFallback = normalizeIp(fallbackIp);
    if (ips.length === 0 && cleanFallback && isPrivateOrLoopbackPeer(cleanFallback) && !isFakeIp19818(cleanFallback) && !cleanFallback.startsWith("127.")) {
      ips.push(cleanFallback);
    }
    if (ips.length === 0 && cleanFallback === "127.0.0.1") {
      ips.push("127.0.0.1");
    }
    for (const ip of ips) {
      const host = normalizeCompanionHost(`${ip}:${port}`, port);
      if (!host) continue;
      results.push({
        host,
        ip,
        port,
        instanceName: instName,
        hostFqdn: srv?.hostFqdn || "",
        txt,
      });
    }
  }
  return results;
}

function rememberMdnsDiscoveredPeers(hub, msg, fallbackIp) {
  const found = parseMdnsServiceRecords(msg, MDNS_COMPANION_SERVICE_TYPE, fallbackIp);
  if (found.length === 0) return;
  const now = Date.now();
  for (const [k, rec] of hub.mdnsDiscoveredPeers.entries()) {
    if (now - rec.seenAt > MDNS_PEER_TTL_MS) hub.mdnsDiscoveredPeers.delete(k);
  }
  for (const item of found) {
    hub.mdnsDiscoveredPeers.set(item.host, { ...item, seenAt: now });
  }
}

async function closeHubMdnsResponder(hub) {
  const sock = hub.mdnsSocket;
  hub.mdnsSocket = null;
  hub.mdnsPort = 0;
  if (!sock) return;
  await new Promise((resolveDone) => {
    try {
      sock.close(() => resolveDone());
    } catch {
      resolveDone();
    }
  });
}

async function openHubMdnsResponder(hub, mdnsPort = MDNS_PORT) {
  await closeHubMdnsResponder(hub);
  if (!Number.isInteger(mdnsPort) || mdnsPort <= 0) return;
  await new Promise((resolveDone) => {
    let sock;
    try {
      sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      resolveDone();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolveDone();
    };
    sock.on("error", () => {
      if (!settled) {
        try { sock.close(); } catch { /* ignore */ }
        done();
      }
    });
    sock.on("message", (msg, rinfo) => {
      if (!isPrivateOrLoopbackPeer(rinfo?.address)) return;
      if (Buffer.isBuffer(msg) && msg.length >= 12 && (msg.readUInt16BE(2) & 0x8000) !== 0) {
        rememberMdnsDiscoveredPeers(hub, msg, rinfo?.address || "");
        return;
      }
      if (!hub.listening || hub.port <= 0) return;
      const built = buildMdnsResponsePacket(msg, hub.port);
      if (!built) return;
      const sendUnicast = built.anyQu || rinfo.port !== MDNS_PORT;
      const packet = built.buildBytes(sendUnicast);
      try {
        if (sendUnicast) {
          sock.send(packet, rinfo.port, rinfo.address);
        } else {
          sock.send(packet, mdnsPort, MDNS_MULTICAST_ADDR);
        }
      } catch { /* ignore */ }
    });
    try {
      sock.bind(mdnsPort, "0.0.0.0", () => {
        hub.mdnsSocket = sock;
        hub.mdnsPort = mdnsPort;
        let joined = false;
        for (const nic of listRankedLanIpv4()) {
          if (nic.isVirtual) continue;
          try {
            sock.addMembership(MDNS_MULTICAST_ADDR, nic.ip);
            joined = true;
          } catch { /* ignore */ }
        }
        if (!joined) {
          try { sock.addMembership(MDNS_MULTICAST_ADDR); } catch { /* ignore */ }
        }
        try { sock.setMulticastTTL?.(255); } catch { /* ignore */ }
        try { sock.setMulticastLoopback?.(true); } catch { /* ignore */ }
        sock.unref?.();
        done();
      });
    } catch {
      try { sock.close(); } catch { /* ignore */ }
      done();
    }
  });
}

async function closeHubServer(hub) {
  await closeHubUdpResponder(hub);
  await closeHubMdnsResponder(hub);
  const srv = hub.server;
  hub.server = null;
  hub.listening = false;
  hub.port = 0;
  hub.fallbackFrom = undefined;
  if (!srv) return;
  await new Promise((resolveDone) => {
    try {
      srv.closeAllConnections?.();
      srv.close(() => resolveDone());
    } catch {
      resolveDone();
    }
  });
}

const GATEWAY_ALLOWLIST_ERROR = "无线伴侣网关仅开放 /api/workbench-v2/remote/*、/api/workbench-v2/mobile/*、/api/workbench-v2/dialogue、/api/workbench-v2/preview/*、/api/exoskeleton/v1/e2ee、/api/exoskeleton/mobile/* 与 /api/exoskeleton/memory/* 路由。";

const EXOCORTEX_GATEWAY_METHODS = {
  "/api/exoskeleton/v1/e2ee": "POST",
  "/api/exoskeleton/mobile/status": "GET",
  "/api/exoskeleton/mobile/hosts": "GET",
  "/api/exoskeleton/mobile/sessions": "GET",
  "/api/exoskeleton/mobile/chat": "POST",
  "/api/exoskeleton/mobile/approve": "POST",
  "/api/workbench-v2/mobile/pair-uri": "GET",
  "/api/exoskeleton/memory/cards": "GET",
  "/api/exoskeleton/memory/mark-stale": "POST",
  "/api/exoskeleton/memory/propose": "POST",
  "/api/exoskeleton/memory/search": "POST",
};

function classifyGatewayPath(pathname) {
  const exocortexMethod = EXOCORTEX_GATEWAY_METHODS[pathname];
  if (exocortexMethod) {
    return {
      isPreview: false,
      isCompatDialogue: false,
      isExocortex: true,
      allowedMethod: exocortexMethod,
      pathname,
      suffix: pathname,
    };
  }
  const isPreview = pathname === "/api/workbench-v2/preview" || pathname.startsWith("/api/workbench-v2/preview/");
  const isCompatDialogue = pathname === "/api/workbench-v2/dialogue";
  const isRemote = pathname === "/api/workbench-v2/remote" || pathname.startsWith("/api/workbench-v2/remote/");
  const isMobilePass =
    pathname === "/api/workbench-v2/mobile/status" ||
    pathname === "/api/workbench-v2/mobile/precomputed-pass" ||
    pathname === "/api/workbench-v2/mobile/remote-web-url" ||
    pathname === "/api/workbench-v2/mobile/bootstrap-bundle";
  if (!isPreview && !isCompatDialogue && !isRemote && !isMobilePass) return null;
  return {
    isPreview,
    isCompatDialogue,
    isExocortex: false,
    suffix: isCompatDialogue ? "/remote/dialogue" : pathname.slice("/api/workbench-v2".length),
  };
}

function resolveLocalDaemonOriginForProxy(opts = {}) {
  const tryParseLoopback = (raw) => {
    const s = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
    if (!s) return "";
    try {
      const u = new URL(s);
      if (u.protocol !== "http:") return "";
      const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1") return "";
      return u.origin;
    } catch {
      return "";
    }
  };
  const explicit = tryParseLoopback(opts.exocortexOrigin);
  if (explicit) return explicit;
  const runtimeCandidates = [];
  if (typeof opts.runtimeFilePath === "string" && opts.runtimeFilePath.trim()) {
    runtimeCandidates.push(resolve(opts.runtimeFilePath.trim()));
  }
  if (process.env.EXOSKELETON_RUNTIME_FILE?.trim()) {
    runtimeCandidates.push(resolve(process.env.EXOSKELETON_RUNTIME_FILE.trim()));
  }
  const exoHome = process.env.EXOSKELETON_HOME?.trim()
    ? resolve(process.env.EXOSKELETON_HOME.trim())
    : join(homedir(), ".exoskeleton");
  runtimeCandidates.push(join(exoHome, "runtime.json"));
  for (const fp of runtimeCandidates) {
    if (!existsSync(fp)) continue;
    try {
      const parsed = JSON.parse(readFileSync(fp, "utf8"));
      const origin = tryParseLoopback(parsed?.origin || parsed?.apiBase);
      if (origin) return origin;
    } catch { /* try next candidate */ }
  }
  return "";
}

async function readRawBodyBytes(req, maxBytes = 2 * 1024 * 1024) {
  if (req?.body !== undefined) {
    const text = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    const buf = Buffer.from(text, "utf8");
    if (buf.byteLength > maxBytes) throw new Error(`请求体超过上限（${maxBytes} bytes）`);
    return buf;
  }
  const chunks = [];
  let total = 0;
  if (typeof req?.[Symbol.asyncIterator] === "function") {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(typeof chunk === "string" ? chunk : chunk);
      total += buf.byteLength;
      if (total > maxBytes) throw new Error(`请求体超过上限（${maxBytes} bytes）`);
      chunks.push(buf);
    }
  }
  return Buffer.concat(chunks);
}

async function proxyExocortexToDaemon(req, res, url, opts = {}) {
  const origin = resolveLocalDaemonOriginForProxy(opts);
  if (!origin) {
    sendJson(res, 503, { ok: false, error: "本机记忆中枢尚未启动，请在电脑端启动外骨骼中枢后重试。" });
    return;
  }
  const target = new URL(`${url.pathname}${url.search || ""}`, origin);
  const method = String(req?.method || "GET").toUpperCase();
  let bodyBuf = Buffer.alloc(0);
  if (method !== "GET" && method !== "HEAD") {
    try {
      bodyBuf = await readRawBodyBytes(req, 2 * 1024 * 1024);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "读取请求体失败";
      sendJson(res, msg.includes("上限") ? 413 : 400, { ok: false, error: msg });
      return;
    }
  }
  const headers = {
    accept: headerValue(req, "accept") || "application/json",
    ...(headerValue(req, "authorization") ? { authorization: headerValue(req, "authorization") } : {}),
    ...(headerValue(req, "x-exo-enc") ? { "x-exo-enc": headerValue(req, "x-exo-enc") } : {}),
    ...(headerValue(req, "x-exo-key-id") ? { "x-exo-key-id": headerValue(req, "x-exo-key-id") } : {}),
    ...(bodyBuf.byteLength > 0 ? {
      "content-type": headerValue(req, "content-type") || "application/json; charset=utf-8",
      "content-length": String(bodyBuf.byteLength),
    } : {}),
  };
  await new Promise((resolveProxy) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProxy();
    };
    const proxyReq = http.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || 80,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
      },
      (proxyRes) => {
        const chunks = [];
        proxyRes.on("data", (c) => chunks.push(c));
        proxyRes.on("end", () => {
          if (!res.writableEnded) {
            const raw = Buffer.concat(chunks);
            res.statusCode = proxyRes.statusCode || 502;
            res.setHeader?.("content-type", proxyRes.headers["content-type"] || "application/json; charset=utf-8");
            if (proxyRes.headers["x-exo-enc"]) res.setHeader?.("x-exo-enc", String(proxyRes.headers["x-exo-enc"]));
            if (proxyRes.headers["x-exo-key-id"]) res.setHeader?.("x-exo-key-id", String(proxyRes.headers["x-exo-key-id"]));
            res.setHeader?.("cache-control", "no-store");
            res.end?.(raw);
          }
          finish();
        });
      },
    );
    const timer = setTimeout(() => {
      proxyReq.destroy();
      if (!res.writableEnded) {
        sendJson(res, 504, { ok: false, error: "转发至本机记忆中枢超时。" });
      }
      finish();
    }, 10_000);
    timer.unref?.();
    proxyReq.on("error", () => {
      if (!res.writableEnded) {
        sendJson(res, 503, { ok: false, error: "本机记忆中枢暂不可达，请稍后重试。" });
      }
      finish();
    });
    if (bodyBuf.byteLength > 0) proxyReq.write(bodyBuf);
    proxyReq.end();
  });
}

function handleRemotePing(req, res, { lanPort, lanListening, workspaceCount, checkPrivatePeer = false }) {
  if (String(req?.method ?? "GET").toUpperCase() !== "GET") {
    res.setHeader?.("allow", "GET");
    sendJson(res, 405, { ok: false, error: "仅支持 GET" });
    return;
  }
  if (checkPrivatePeer) {
    const peer = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
    if (!isPrivateOrLoopbackPeer(peer)) {
      sendJson(res, 403, { ok: false, error: "仅允许局域网或热点私有网段探测。" });
      return;
    }
  }
  sendJson(res, 200, {
    ok: true,
    service: "dsh-exoskeleton",
    contractVersion: 2,
    hostname: hostname(),
    lanPort,
    lanListening,
    workspaceCount,
  });
}

function isLanOnlyPeer(raw) {
  const addr = normalizeIp(raw);
  if (!addr) return false;
  if (addr === "::1" || addr.startsWith("fe80:") || addr.startsWith("fc") || addr.startsWith("fd")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!m) return false;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

function isRemoteTunnelAccess(req) {
  if (headerValue(req, "cf-connecting-ip") || headerValue(req, "forwarded")) return true;
  const xff = headerValue(req, "x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim() || "";
    if (!first || !isLanOnlyPeer(first)) return true;
  }
  const peer = req.socket?.remoteAddress ?? req.connection?.remoteAddress ?? "";
  return Boolean(peer && !isLanOnlyPeer(peer));
}

function createHubHttpServer(hub) {
  return http.createServer((req, res) => {
    const peer = req.socket?.remoteAddress ?? req.connection?.remoteAddress;
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type, x-workbench-remote, x-exo-enc, x-exo-key-id, accept, mcp-session-id, mcp-protocol-version");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if ((req.method || "GET").toUpperCase() === "OPTIONS") { res.statusCode = 204; res.end(); return; }

    const url = new URL(req.url || "/", `http://${req.headers.host || `127.0.0.1:${hub.port}`}`);
    const methodUpper = (req.method || "GET").toUpperCase();
    if (url.pathname === "/health" && methodUpper === "GET") {
      sendJson(res, 200, { ok: true, service: "dsh-exoskeleton", lanPort: hub.port, lanListening: hub.listening, e2eeEnabled: true });
      return;
    }
    const isE2eePath = url.pathname === "/api/exoskeleton/v1/e2ee";
    const isRemote = isRemoteTunnelAccess(req);
    if (isRemote && !isE2eePath) {
      sendJson(res, 426, { ok: false, error: "远程访问必须使用端到端加密通道（exo-e2ee-v1）" });
      return;
    }
    if (!isE2eePath && !isPrivateOrLoopbackPeer(peer)) { sendJson(res, 403, { ok: false, error: "拒绝非局域网/热点私有网段访问。" }); return; }
    if ((methodUpper === "GET" || methodUpper === "HEAD") && (
      url.pathname === "/" ||
      url.pathname === "/ui" ||
      url.pathname === "/remote" ||
      url.pathname === "/remote/ui" ||
      url.pathname === "/api/workbench-v2/remote"
    )) {
      res.statusCode = 302;
      res.setHeader("location", `/api/workbench-v2/remote/ui${url.search || ""}`);
      res.setHeader("cache-control", "no-store");
      res.end();
      return;
    }
    const gwPath = classifyGatewayPath(url.pathname);
    if (!gwPath) { sendJson(res, 404, { ok: false, error: GATEWAY_ALLOWLIST_ERROR }); return; }
    if (gwPath.isPreview && methodUpper !== "GET" && methodUpper !== "HEAD") {
      res.setHeader("allow", "GET, HEAD");
      sendJson(res, 405, { ok: false, error: "预览路由仅支持 GET / HEAD。" });
      return;
    }
    if (gwPath.suffix === "/remote/ping") {
      handleRemotePing(req, res, { lanPort: hub.port, lanListening: hub.listening, workspaceCount: hub.workspaces.size });
      return;
    }
    const targetEntry = resolveHubWorkspace(hub, url);
    if (!targetEntry) {
      const explicitWs = url.searchParams.get("workspaceDir")?.trim();
      sendJson(res, explicitWs ? 404 : 503, {
        ok: false,
        error: explicitWs ? `未找到目标工作区：${explicitWs}` : "当前没有已启用的工作区。",
      });
      return;
    }
    Promise.resolve(targetEntry.handleHttpRequest(req, res, url)).catch((err) => {
      if (!res.writableEnded) sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    });
  });
}

function tryListenHubPort(hub, candidatePort) {
  return new Promise((resolveAttempt) => {
    const srv = createHubHttpServer(hub);
    const onError = (err) => {
      srv.off("listening", onListening);
      try { srv.close(); } catch { /* ignore */ }
      resolveAttempt({ ok: false, err });
    };
    const onListening = () => {
      srv.off("error", onError);
      const addr = srv.address();
      const actualPort = addr && typeof addr === "object" ? addr.port : candidatePort;
      resolveAttempt({ ok: true, srv, port: actualPort });
    };
    srv.once("error", onError);
    srv.once("listening", onListening);
    srv.listen(candidatePort, "0.0.0.0");
    srv.unref?.();
  });
}

async function applyHubServerState(hub, desiredPort, opts = {}) {
  const strictLanPort = opts.strictLanPort === true;
  const udpDiscoverPort = Number.isInteger(opts.udpDiscoverPort) && opts.udpDiscoverPort > 0
    ? opts.udpDiscoverPort
    : DISCOVER_UDP_PORT;
  const disableUdpResponder = opts.disableUdpResponder === true;
  const mdnsPort = Number.isInteger(opts.mdnsPort) && opts.mdnsPort > 0 ? opts.mdnsPort : MDNS_PORT;
  const disableMdnsResponder = opts.disableMdnsResponder === true;

  if (hub.workspaces.size === 0) {
    hub.requestedPort = desiredPort;
    hub.error = undefined;
    await closeHubServer(hub);
    return;
  }
  const alreadyMatches = desiredPort === 0
    || hub.port === desiredPort
    || (hub.requestedPort === desiredPort && !strictLanPort);
  if (hub.server && hub.listening && alreadyMatches) {
    hub.error = undefined;
    if (!disableUdpResponder && (!hub.udpSocket || hub.udpPort !== udpDiscoverPort)) {
      await openHubUdpResponder(hub, udpDiscoverPort);
    }
    if (!disableMdnsResponder && (!hub.mdnsSocket || hub.mdnsPort !== mdnsPort)) {
      await openHubMdnsResponder(hub, mdnsPort);
    }
    return;
  }
  await closeHubServer(hub);

  hub.requestedPort = desiredPort;
  hub.strictLanPort = strictLanPort;
  const candidates = desiredPort > 0 && !strictLanPort
    ? [...new Set([desiredPort, ...FALLBACK_LAN_PORTS])]
    : [desiredPort];

  const listenPromise = (async () => {
    for (let i = 0; i < candidates.length; i += 1) {
      const candidatePort = candidates[i];
      const attempt = await tryListenHubPort(hub, candidatePort);
      if (attempt.ok) {
        hub.server = attempt.srv;
        hub.port = attempt.port;
        hub.listening = true;
        hub.error = undefined;
        hub.fallbackFrom = desiredPort > 0 && attempt.port !== desiredPort ? desiredPort : undefined;
        if (!disableUdpResponder) {
          await openHubUdpResponder(hub, udpDiscoverPort);
        }
        if (!disableMdnsResponder) {
          await openHubMdnsResponder(hub, mdnsPort);
        }
        return;
      }
      const isAddrInUse = attempt.err?.code === "EADDRINUSE";
      if (isAddrInUse && i < candidates.length - 1) {
        continue;
      }
      hub.listening = false;
      hub.server = null;
      hub.port = 0;
      hub.fallbackFrom = undefined;
      hub.error = isAddrInUse ? `端口 ${desiredPort} 已被占用` : (attempt.err?.message || "启动失败");
      return;
    }
  })().finally(() => {
    if (hub.starting === listenPromise) hub.starting = null;
  });
  hub.starting = listenPromise;
  await listenPromise;
}

function escapeHtmlText(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeIp(raw) {
  return String(raw ?? "").trim().replace(/%\S+$/, "").replace(/^::ffff:/i, "").toLowerCase();
}

function isLoopbackAddr(raw) {
  const addr = normalizeIp(raw);
  return addr === "127.0.0.1" || addr === "::1";
}

function isPrivateOrLoopbackPeer(raw) {
  const addr = normalizeIp(raw);
  if (!addr) return false;
  if (addr === "::1" || addr.startsWith("fe80:") || addr.startsWith("fc") || addr.startsWith("fd")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!m) return false;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 127 || a === 10 || (a === 192 && b === 168)) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a === 169 && b === 254;
}

function normalizeCompanionHost(raw, defaultPort = DEFAULT_COMPANION_PORT) {
  let text = String(raw ?? "").trim();
  if (!text) return "";
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) {
    text = `http://${text}`;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (!bareHost) return "";
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "";
  const isIpv4 = /^\d+\.\d+\.\d+\.\d+$/.test(bareHost);
  const isIpv6 = bareHost.includes(":");
  if (isIpv4 || isIpv6) {
    if (!isPrivateOrLoopbackPeer(bareHost)) return "";
  } else if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(bareHost)) {
    return "";
  }
  return isIpv6 ? `[${bareHost}]:${port}` : `${bareHost}:${port}`;
}

function headerValue(req, name) {
  const headers = req?.headers ?? {};
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    const raw = headers[key];
    const val = Array.isArray(raw) ? raw[0] : raw;
    return typeof val === "string" ? val.trim() : "";
  }
  return "";
}

function hasProxyHop(req) {
  return ["x-forwarded-for", "x-real-ip", "forwarded"].some((h) => headerValue(req, h) !== "");
}

function checkSameHostOrigin(req) {
  const origin = headerValue(req, "origin");
  if (!origin) return true;
  if (origin === "null") return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = headerValue(req, "host");
    return Boolean(host) && parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body ?? null));
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  let text = "";
  if (req.body !== undefined) {
    text = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw new Error(`请求体超过上限（${maxBytes} bytes）`);
  } else if (typeof req?.[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(typeof chunk === "string" ? chunk : chunk);
      total += buf.length;
      if (total > maxBytes) throw new Error(`请求体超过上限（${maxBytes} bytes）`);
      chunks.push(buf);
    }
    text = Buffer.concat(chunks).toString("utf8");
  }
  if (!text.trim()) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("请求体必须是 JSON 对象");
  return parsed;
}

function extractCookieToken(req) {
  const rawCookie = headerValue(req, "cookie");
  if (!rawCookie) return "";
  for (const seg of rawCookie.split(";")) {
    const idx = seg.indexOf("=");
    if (idx <= 0) continue;
    if (seg.slice(0, idx).trim() !== "dsh_wb_token") continue;
    try {
      return decodeURIComponent(seg.slice(idx + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

function isFakeIp19818(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || "").trim());
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 198 && (b === 18 || b === 19);
}

function isTailscaleIpv4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || "").trim());
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 100 && b >= 64 && b <= 127;
}

function isVirtualNicName(name) {
  return VIRTUAL_NIC_RE.test(String(name || "").toLowerCase());
}

function extractHostOnly(normalizedHost) {
  const s = String(normalizedHost || "").trim();
  if (!s) return "";
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `http://${s}`);
    return u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return "";
  }
}

function classifyEndpointSlot(normalizedHost, hintTransport = "", hotspotIps = null) {
  const hint = String(hintTransport || "").trim().toLowerCase();
  const ip = extractHostOnly(normalizedHost);
  if (hint === "usb" || isLoopbackAddr(ip)) return "usb";
  if (hint === "tailscale" || isTailscaleIpv4(ip)) return "tailscale";
  if (hint === "hotspot") return "hotspot";
  if (ip === "192.168.43.1" || ip === "172.20.10.1" || ip === "192.168.137.1") return "hotspot";
  if (hotspotIps && typeof hotspotIps.has === "function" && hotspotIps.has(ip)) return "hotspot";
  return "lan";
}

function isValidUnicastMac(rawMac) {
  const clean = String(rawMac || "").trim().toLowerCase();
  const parts = clean.split(/[-:]/);
  if (parts.length !== 6) return false;
  const octets = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,2}$/.test(p)) return false;
    octets.push(parseInt(p, 16));
  }
  if (octets.every((b) => b === 0)) return false;
  if (octets.every((b) => b === 0xff)) return false;
  if ((octets[0] & 1) === 1) return false; // multicast MAC
  return true;
}

/**
 * Parse IPv4 neighbors from `arp -a` / `ip neigh` across English & Simplified Chinese GBK Windows.
 * Never filters by localized words like `dynamic|动态` (which turn into mojibake under UTF-8 on GBK Windows).
 */
function parseArpNeighbors(rawText, { ownIps = new Set(), isAllowedIp = null } = {}) {
  const out = [];
  const seen = new Set();
  const text = String(rawText || "");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/\b(?:incomplete|failed|invalid)\b/i.test(trimmed)) continue;
    const ipMatch = /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/.exec(trimmed);
    if (!ipMatch) continue;
    const ip = ipMatch[1];
    const macMatch = /\b([0-9a-fA-F]{1,2}(?:[:-][0-9a-fA-F]{1,2}){5})\b/.exec(trimmed);
    if (!macMatch || !isValidUnicastMac(macMatch[1])) continue;
    if (ownIps.has(ip) || seen.has(ip)) continue;
    if (!isPrivateOrLoopbackPeer(ip) || ip.startsWith("127.") || ip.startsWith("169.254.") || isFakeIp19818(ip)) continue;
    const octets = ip.split(".").map(Number);
    if (octets.length !== 4 || octets[0] >= 224 || octets[3] === 0 || octets[3] === 255) continue;
    if (typeof isAllowedIp === "function" && !isAllowedIp(ip)) continue;
    seen.add(ip);
    out.push(ip);
  }
  return out;
}

function ipv4ToUint32(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || "").trim());
  if (!m) return null;
  const nums = m.slice(1).map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return (((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0);
}

function uint32ToIpv4(n) {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

function computeBroadcastIpv4(ip, netmask) {
  const ipInt = ipv4ToUint32(ip);
  const maskInt = ipv4ToUint32(netmask);
  if (ipInt === null || maskInt === null) return "";
  if (maskInt === 0xffffffff || maskInt === 0xfffffffe) return "";
  return uint32ToIpv4((ipInt | (~maskInt >>> 0)) >>> 0);
}

function listRankedLanIpv4() {
  const ranked = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!Array.isArray(list)) continue;
    const lower = name.toLowerCase();
    const isVirtual = VIRTUAL_NIC_RE.test(lower);
    const isWifi = /wi-?fi|wlan|wireless|无线/.test(lower);
    const isEth = /ethernet|以太网|en0|eth0/.test(lower);
    for (const item of list) {
      if (!item || item.family !== "IPv4" || item.internal) continue;
      if (item.address.startsWith("169.254.") || isFakeIp19818(item.address)) continue;
      let score = 50;
      if (isVirtual) score -= 40;
      if (isWifi) score += 40;
      else if (isEth) score += 25;
      if (item.address.startsWith("192.168.")) score += 10;
      ranked.push({ score, ip: item.address, netmask: item.netmask || "", isVirtual, isWifi, nicName: name });
    }
  }
  ranked.sort((a, b) => b.score - a.score || a.ip.localeCompare(b.ip));
  return ranked;
}

function computeNicSignature() {
  return listRankedLanIpv4()
    .map((n) => `${n.nicName}:${n.ip}/${n.netmask}`)
    .sort()
    .join("|");
}

function computeCandidateUrls(port) {
  if (!port || port <= 0) return [];
  const seen = new Set();
  const urls = [];
  for (const r of listRankedLanIpv4()) {
    if (seen.has(r.ip)) continue;
    seen.add(r.ip);
    urls.push(`http://${r.ip}:${port}/api/workbench-v2/remote`);
  }
  return urls;
}

function parseHubUrlInfo(rawUrl) {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s) return { url: "", origin: "", hostname: "", port: 0 };
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`);
    const portNum = u.port ? Number(u.port) : (u.protocol === "https:" ? 443 : 80);
    return {
      url: s,
      origin: u.origin,
      hostname: normalizeIp(u.hostname) || u.hostname.toLowerCase(),
      port: Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 0,
    };
  } catch {
    return { url: s, origin: "", hostname: "", port: 0 };
  }
}

function isLocalHostOrLanIp(rawHost) {
  const h = normalizeIp(rawHost) || String(rawHost || "").trim().toLowerCase();
  if (!h) return false;
  if (h === "127.0.0.1" || h === "localhost" || h === "::1") return true;
  return listRankedLanIpv4().some((r) => r.ip === h);
}

function extractPingBoundHub(pingRes) {
  if (!pingRes || typeof pingRes !== "object") {
    return { url: "", origin: "", hostname: "", port: 0, explicitlyOffline: false };
  }
  const rawUrl = typeof pingRes.hubUrl === "string" && pingRes.hubUrl.trim()
    ? pingRes.hubUrl
    : (typeof pingRes.serviceUrl === "string" ? pingRes.serviceUrl : "");
  const parsed = rawUrl ? parseHubUrlInfo(rawUrl) : { url: "", origin: "", hostname: "", port: 0 };
  const explicitPort = Number(pingRes.hubLanPort);
  const port = parsed.port || (Number.isInteger(explicitPort) && explicitPort >= 1 && explicitPort <= 65535 ? explicitPort : 0);
  return { ...parsed, port, explicitlyOffline: pingRes.hubConnected === false };
}

function probeLocalWorkbenchPort(port, timeoutMs = 250) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.resolve(false);
  return new Promise((resolveDone) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolveDone(val);
    };
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: "/api/workbench-v2/remote/ping",
      method: "GET",
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        if (res.statusCode !== 200) { done(false); return; }
        try {
          const j = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          done(Boolean(j && j.ok === true && j.service === "dsh-exoskeleton"));
        } catch {
          done(false);
        }
      });
    });
    req.on("timeout", () => { req.destroy(); done(false); });
    req.on("error", () => done(false));
    req.end();
  });
}

function resolvePortOption(cfgVal, diskVal, envRaw, fallback) {
  if (Number.isInteger(cfgVal) && cfgVal >= 1 && cfgVal <= 65535) return cfgVal;
  if (Number.isInteger(diskVal) && diskVal >= 1 && diskVal <= 65535) return diskVal;
  const trimmed = typeof envRaw === "string" ? envRaw.trim() : "";
  if (trimmed) {
    const envNum = Number(trimmed);
    if (Number.isInteger(envNum) && envNum >= 1 && envNum <= 65535) return envNum;
  }
  return fallback;
}

function findAdbBinary() {
  const exe = process.platform === "win32" ? "adb.exe" : "adb";
  const home = homedir();
  const envCandidates = [
    typeof process.env.DSH_ADB_PATH === "string" ? process.env.DSH_ADB_PATH.trim() : "",
    process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools", exe) : "",
    process.env.ANDROID_SDK_ROOT ? join(process.env.ANDROID_SDK_ROOT, "platform-tools", exe) : "",
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", exe) : "",
    home ? join(home, "Library", "Android", "sdk", "platform-tools", exe) : "",
    home ? join(home, "Android", "Sdk", "platform-tools", exe) : "",
  ].filter(Boolean);
  for (const candidate of envCandidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch { /* ignore */ }
  }
  return exe;
}

function execCommandAsync(cmd, args, timeoutMs = 1200) {
  return new Promise((resolveDone) => {
    try {
      execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
        resolveDone({ ok: !err || Boolean(stdout), stdout: String(stdout || "") });
      });
    } catch {
      resolveDone({ ok: false, stdout: "" });
    }
  });
}

function humanizeTransportError(err, host = "") {
  const raw = err instanceof Error ? err.message : String(err || "");
  const lower = raw.toLowerCase();
  const isAdbLoopback = host === "127.0.0.1:18953" || raw.includes("127.0.0.1:18953");
  if (lower.includes("econnrefused")) {
    return isAdbLoopback
      ? "手机当前未连接电脑 USB 调试或尚未开启 ShellMind 伴侣直连服务，请确认手机与电脑处于同一 Wi-Fi / 手机热点后重新扫描。"
      : "手机伴侣服务暂时未响应（连接被拒绝），请确认手机端 ShellMind（随身外骨骼）已开启且与电脑处于同一局域网或热点。";
  }
  if (lower.includes("etimedout") || lower.includes("timeout") || raw.includes("超时")) {
    return "连接手机伴侣超时，请确认手机未休眠断网且与电脑处于同一局域网或热点。";
  }
  if (lower.includes("ehostunreach") || lower.includes("enetunreach") || lower.includes("fetch failed")) {
    return "当前网络暂不可达，请检查电脑与手机是否连在同一个 Wi-Fi 或手机热点。";
  }
  if (isAdbLoopback) {
    return "USB 调试手机伴侣通道未连接，请重新插拔数据线或改用同一 Wi-Fi / 手机热点扫描连接。";
  }
  return raw || "网络连接异常，请确认手机与电脑同网段后重试。";
}

function runAdbCommand(adbBin, args, timeoutMs = 1500) {
  return execCommandAsync(adbBin, args, timeoutMs);
}

/** Read-only config reader for remote-commander.json — never writes companion fields back into kernel config. */
function createConfigReader(homeDir, envConfig) {
  const filePath = join(homeDir, "remote-commander.json");
  let cachedMtime = -1;
  let cached = {};
  const readDisk = () => {
    if (!existsSync(filePath)) return {};
    try {
      const mtime = statSync(filePath).mtimeMs;
      if (mtime !== cachedMtime) {
        cachedMtime = mtime;
        const parsed = JSON.parse(readFileSync(filePath, "utf8"));
        cached = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      }
    } catch { /* keep cached */ }
    return cached;
  };
  return {
    snapshot() {
      const disk = readDisk();
      const envPort = Number(process.env.DSH_WORKBENCH_LAN_PORT);
      const lanPort = typeof envConfig?.lanPort === "number"
        ? envConfig.lanPort
        : typeof disk.lanPort === "number"
          ? disk.lanPort
          : Number.isInteger(envPort) && envPort >= 0
            ? envPort
            : 8952;
      const companionPort = resolvePortOption(
        envConfig?.companionPort,
        disk.companionPort,
        process.env.DSH_WORKBENCH_COMPANION_PORT,
        DEFAULT_COMPANION_PORT,
      );
      const discoverUdpPort = resolvePortOption(
        envConfig?.discoverUdpPort,
        disk.discoverUdpPort,
        process.env.DSH_WORKBENCH_UDP_PORT,
        DISCOVER_UDP_PORT,
      );
      const strictLanPort = envConfig?.strictLanPort === true || disk.strictLanPort === true;
      const enabled = typeof envConfig?.enabled === "boolean" ? envConfig.enabled : disk.enabled === true;
      const token = typeof disk.token === "string" ? disk.token.trim() : "";
      const rawHost = typeof envConfig?.companionHost === "string" && envConfig.companionHost.trim()
        ? envConfig.companionHost
        : typeof disk.companionHost === "string"
          ? disk.companionHost
          : "";
      const legacyCompanionHost = normalizeCompanionHost(rawHost, companionPort);
      const legacyDeviceId = typeof disk.companionDeviceId === "string" ? disk.companionDeviceId.trim() : "";
      const legacyDeviceName = typeof disk.companionDeviceName === "string" ? disk.companionDeviceName.trim() : "";
      const rawRemoteWebUrl = typeof disk.remoteWebUrl === "string" ? disk.remoteWebUrl.trim() : "";
      let remoteWebUrl = "";
      if (rawRemoteWebUrl) {
        try {
          const parsedRemote = new URL(rawRemoteWebUrl);
          if (parsedRemote.protocol === "https:" && parsedRemote.hostname) {
            remoteWebUrl = parsedRemote.toString();
          }
        } catch { /* ignore invalid stored remoteWebUrl */ }
      }
      return {
        enabled,
        token,
        lanPort,
        companionPort,
        discoverUdpPort,
        strictLanPort,
        legacyCompanionHost,
        legacyDeviceId,
        legacyDeviceName,
        remoteWebUrl,
      };
    },
    verifyToken(candidate) {
      const expected = this.snapshot().token;
      const clean = String(candidate ?? "").trim();
      if (!clean || !expected) return false;
      const a = Buffer.from(clean, "utf8");
      const b = Buffer.from(expected, "utf8");
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

function emptyEndpoints() {
  return { usb: "", lan: [], hotspot: "", tailscale: "" };
}

function normalizeDeviceEndpoints(raw, defaultPort = DEFAULT_COMPANION_PORT) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const usb = typeof src.usb === "string" ? normalizeCompanionHost(src.usb, defaultPort) : "";
  const hotspot = typeof src.hotspot === "string" ? normalizeCompanionHost(src.hotspot, defaultPort) : "";
  const tailscale = typeof src.tailscale === "string" ? normalizeCompanionHost(src.tailscale, defaultPort) : "";
  const lan = [];
  const seenLan = new Set();
  if (Array.isArray(src.lan)) {
    for (const item of src.lan) {
      const norm = normalizeCompanionHost(item, defaultPort);
      if (!norm || seenLan.has(norm)) continue;
      seenLan.add(norm);
      lan.push(norm);
      if (lan.length >= 6) break;
    }
  }
  return { usb, lan, hotspot, tailscale };
}

function addEndpointToSlots(endpoints, rawHost, defaultPort = DEFAULT_COMPANION_PORT, hintTransport = "", hotspotIps = null) {
  const norm = normalizeCompanionHost(rawHost, defaultPort);
  if (!norm) return endpoints;
  const next = {
    usb: endpoints.usb || "",
    lan: Array.isArray(endpoints.lan) ? [...endpoints.lan] : [],
    hotspot: endpoints.hotspot || "",
    tailscale: endpoints.tailscale || "",
  };
  const slot = classifyEndpointSlot(norm, hintTransport, hotspotIps);
  if (slot === "usb") next.usb = norm;
  else if (slot === "hotspot") next.hotspot = norm;
  else if (slot === "tailscale") next.tailscale = norm;
  else {
    next.lan = [norm, ...next.lan.filter((h) => h !== norm)].slice(0, 6);
  }
  return next;
}

/**
 * Independent atomic companion ledger (`~/.dsh/workbench-v2/mobile-companion.json`).
 * Smoothly migrates legacy companionHost/companionDeviceId/companionDeviceName once from remote-commander.json,
 * and keeps USB / LAN / Hotspot / Tailscale slots isolated so they never overwrite one another.
 */
function createCompanionStore(homeDir, cfgReader) {
  const filePath = join(homeDir, "mobile-companion.json");
  let cachedMtime = -1;
  let state = null;

  const sanitizeState = (raw, defaultPort) => {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const pcDeviceId = typeof src.pcDeviceId === "string" && src.pcDeviceId.trim()
      ? src.pcDeviceId.trim()
      : `pc-${randomUUID().slice(0, 12)}`;
    const devices = {};
    const rawDevs = src.devices && typeof src.devices === "object" && !Array.isArray(src.devices) ? src.devices : {};
    for (const [k, val] of Object.entries(rawDevs)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const devId = typeof val.deviceId === "string" && val.deviceId.trim() ? val.deviceId.trim() : k.trim();
      if (!devId) continue;
      const rawHubPort = Number(val.hubLanPort);
      const hubLanPort = Number.isInteger(rawHubPort) && rawHubPort >= 1 && rawHubPort <= 65535 ? rawHubPort : 0;
      const hubOrigin = typeof val.hubOrigin === "string" ? val.hubOrigin.trim() : "";
      devices[devId] = {
        deviceId: devId,
        deviceName: typeof val.deviceName === "string" ? val.deviceName.trim() : "",
        paired: val.paired === true,
        lastSeenAt: typeof val.lastSeenAt === "string" ? val.lastSeenAt : "",
        ...(hubLanPort > 0 ? { hubLanPort } : {}),
        ...(hubOrigin ? { hubOrigin } : {}),
        endpoints: normalizeDeviceEndpoints(val.endpoints, defaultPort),
      };
    }
    const rawActive = typeof src.activeDeviceId === "string" ? src.activeDeviceId.trim() : "";
    const activeDeviceId = rawActive && devices[rawActive] ? rawActive : (Object.keys(devices)[0] || "");
    return { version: 1, pcDeviceId, activeDeviceId, devices };
  };

  const writeAtomic = (next) => {
    const tmpPath = join(homeDir, `mobile-companion.json.tmp-${process.pid}-${randomUUID().slice(0, 8)}`);
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      renameSync(tmpPath, filePath);
      try { cachedMtime = statSync(filePath).mtimeMs; } catch { cachedMtime = -1; }
      state = next;
    } catch {
      try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
      state = next;
    }
  };

  const load = () => {
    const snap = cfgReader.snapshot();
    const defaultPort = snap.companionPort || DEFAULT_COMPANION_PORT;
    if (existsSync(filePath)) {
      try {
        const mtime = statSync(filePath).mtimeMs;
        if (state && mtime === cachedMtime) return state;
        cachedMtime = mtime;
        const parsed = JSON.parse(readFileSync(filePath, "utf8"));
        state = sanitizeState(parsed, defaultPort);
        return state;
      } catch {
        if (state) return state;
      }
    }
    if (state) return state;

    const initial = sanitizeState({}, defaultPort);
    // One-time smooth migration from legacy remote-commander.json fields
    if (snap.legacyCompanionHost || snap.legacyDeviceId || snap.legacyDeviceName) {
      const devId = snap.legacyDeviceId || "mobile-companion";
      const endpoints = snap.legacyCompanionHost
        ? addEndpointToSlots(emptyEndpoints(), snap.legacyCompanionHost, defaultPort)
        : emptyEndpoints();
      initial.devices[devId] = {
        deviceId: devId,
        deviceName: snap.legacyDeviceName || "",
        paired: Boolean(snap.legacyCompanionHost),
        lastSeenAt: "",
        endpoints,
      };
      initial.activeDeviceId = devId;
      writeAtomic(initial);
    } else {
      state = initial;
    }
    return state;
  };

  const cloneDevice = (dev) => (!dev ? null : {
    deviceId: dev.deviceId,
    deviceName: dev.deviceName,
    paired: dev.paired,
    lastSeenAt: dev.lastSeenAt,
    ...(Number.isInteger(dev.hubLanPort) && dev.hubLanPort > 0 ? { hubLanPort: dev.hubLanPort } : {}),
    ...(typeof dev.hubOrigin === "string" && dev.hubOrigin.trim() ? { hubOrigin: dev.hubOrigin.trim() } : {}),
    endpoints: {
      usb: dev.endpoints.usb,
      lan: [...dev.endpoints.lan],
      hotspot: dev.endpoints.hotspot,
      tailscale: dev.endpoints.tailscale,
    },
  });

  return {
    filePath,
    read() {
      const cur = load();
      const devices = {};
      for (const [k, d] of Object.entries(cur.devices)) devices[k] = cloneDevice(d);
      return {
        version: 1,
        pcDeviceId: cur.pcDeviceId,
        activeDeviceId: cur.activeDeviceId,
        devices,
      };
    },
    getPcDeviceId() {
      const cur = load();
      if (!existsSync(filePath)) writeAtomic(cur);
      return cur.pcDeviceId;
    },
    getDevice(deviceId) {
      const id = String(deviceId || "").trim();
      if (!id) return null;
      return cloneDevice(load().devices[id] || null);
    },
    getActiveDevice() {
      const cur = load();
      if (cur.activeDeviceId && cur.devices[cur.activeDeviceId]) {
        return cloneDevice(cur.devices[cur.activeDeviceId]);
      }
      const paired = Object.values(cur.devices).find((d) => d.paired);
      return cloneDevice(paired || Object.values(cur.devices)[0] || null);
    },
    findDeviceByHost(rawHost) {
      const defaultPort = cfgReader.snapshot().companionPort || DEFAULT_COMPANION_PORT;
      const norm = normalizeCompanionHost(rawHost, defaultPort);
      if (!norm) return null;
      const cur = load();
      for (const dev of Object.values(cur.devices)) {
        const eps = dev.endpoints;
        if (eps.usb === norm || eps.hotspot === norm || eps.tailscale === norm || eps.lan.includes(norm)) {
          return cloneDevice(dev);
        }
      }
      return null;
    },
    listDevices() {
      return Object.values(load().devices).map(cloneDevice);
    },
    listOrderedEndpoints(deviceOrId) {
      const dev = typeof deviceOrId === "string" ? this.getDevice(deviceOrId) : deviceOrId;
      if (!dev || !dev.endpoints) return [];
      const out = [];
      const seen = new Set();
      const push = (host, transport) => {
        if (!host || seen.has(host)) return;
        seen.add(host);
        out.push({ host, transport });
      };
      push(dev.endpoints.usb, "usb");
      push(dev.endpoints.hotspot, "hotspot");
      for (const h of dev.endpoints.lan || []) push(h, "lan");
      push(dev.endpoints.tailscale, "tailscale");
      return out;
    },
    upsertDevice({
      deviceId,
      deviceName,
      paired,
      lastSeenAt,
      hubLanPort,
      hubOrigin,
      endpoint,
      endpoints: extraUrls,
      transportHint = "",
      hotspotIps = null,
      setActive = true,
    }) {
      const cur = load();
      const defaultPort = cfgReader.snapshot().companionPort || DEFAULT_COMPANION_PORT;
      const cleanId = String(deviceId || "").trim() || cur.activeDeviceId || "mobile-companion";
      const nextDevices = {};
      for (const [k, d] of Object.entries(cur.devices)) nextDevices[k] = cloneDevice(d);

      // Migrate placeholder "mobile-companion" entry into real deviceId when real ID arrives
      let base = nextDevices[cleanId] || null;
      if (!base && cleanId !== "mobile-companion" && nextDevices["mobile-companion"]) {
        base = { ...nextDevices["mobile-companion"], deviceId: cleanId };
        delete nextDevices["mobile-companion"];
      }
      if (!base) {
        base = {
          deviceId: cleanId,
          deviceName: "",
          paired: false,
          lastSeenAt: "",
          endpoints: emptyEndpoints(),
        };
      }
      let nextEps = normalizeDeviceEndpoints(base.endpoints, defaultPort);
      if (endpoint) {
        nextEps = addEndpointToSlots(nextEps, endpoint, defaultPort, transportHint, hotspotIps);
      }
      if (Array.isArray(extraUrls)) {
        for (const u of extraUrls) {
          nextEps = addEndpointToSlots(nextEps, u, defaultPort, "", hotspotIps);
        }
      }
      const nextHubLanPort = Number.isInteger(hubLanPort) && hubLanPort >= 1 && hubLanPort <= 65535
        ? hubLanPort
        : (Number.isInteger(base.hubLanPort) && base.hubLanPort > 0 ? base.hubLanPort : 0);
      const nextHubOrigin = typeof hubOrigin === "string" && hubOrigin.trim()
        ? hubOrigin.trim()
        : (typeof base.hubOrigin === "string" && base.hubOrigin.trim() ? base.hubOrigin.trim() : "");
      const updated = {
        deviceId: cleanId,
        deviceName: typeof deviceName === "string" && deviceName.trim() ? deviceName.trim() : base.deviceName,
        paired: typeof paired === "boolean" ? paired : base.paired,
        lastSeenAt: typeof lastSeenAt === "string" && lastSeenAt.trim() ? lastSeenAt.trim() : base.lastSeenAt,
        ...(nextHubLanPort > 0 ? { hubLanPort: nextHubLanPort } : {}),
        ...(nextHubOrigin ? { hubOrigin: nextHubOrigin } : {}),
        endpoints: nextEps,
      };
      nextDevices[cleanId] = updated;
      const next = {
        version: 1,
        pcDeviceId: cur.pcDeviceId,
        activeDeviceId: setActive ? cleanId : (cur.activeDeviceId && nextDevices[cur.activeDeviceId] ? cur.activeDeviceId : cleanId),
        devices: nextDevices,
      };
      writeAtomic(next);
      return cloneDevice(updated);
    },
    invalidateEndpoint(deviceId, rawHost) {
      const cur = load();
      const defaultPort = cfgReader.snapshot().companionPort || DEFAULT_COMPANION_PORT;
      const norm = normalizeCompanionHost(rawHost, defaultPort);
      if (!norm) return false;
      let changed = false;
      const nextDevices = {};
      for (const [k, d] of Object.entries(cur.devices)) {
        const copy = cloneDevice(d);
        if (!deviceId || k === deviceId) {
          if (copy.endpoints.usb === norm) { copy.endpoints.usb = ""; changed = true; }
          if (copy.endpoints.hotspot === norm) { copy.endpoints.hotspot = ""; changed = true; }
          if (copy.endpoints.tailscale === norm) { copy.endpoints.tailscale = ""; changed = true; }
          if (copy.endpoints.lan.includes(norm)) {
            copy.endpoints.lan = copy.endpoints.lan.filter((h) => h !== norm);
            changed = true;
          }
        }
        nextDevices[k] = copy;
      }
      if (changed) {
        writeAtomic({
          version: 1,
          pcDeviceId: cur.pcDeviceId,
          activeDeviceId: cur.activeDeviceId,
          devices: nextDevices,
        });
      }
      return changed;
    },
    markPaired(deviceId, paired) {
      const id = String(deviceId || "").trim();
      if (!id) return null;
      const cur = load();
      if (!cur.devices[id]) return null;
      return this.upsertDevice({ deviceId: id, paired: Boolean(paired), setActive: cur.activeDeviceId === id });
    },
  };
}

function checkPairRateLimit(hub, scope, peerIp, maxPerMin) {
  const key = `${scope}:${normalizeIp(peerIp) || "unknown"}`;
  const now = Date.now();
  const windowStart = now - 60_000;
  const prev = hub.pairRateLimits.get(key) || [];
  const fresh = prev.filter((ts) => ts > windowStart);
  if (fresh.length >= maxPerMin) {
    hub.pairRateLimits.set(key, fresh);
    const retryAfterSec = Math.max(1, Math.ceil((fresh[0] + 60_000 - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  fresh.push(now);
  hub.pairRateLimits.set(key, fresh);
  if (hub.pairRateLimits.size > 256) {
    for (const [k, list] of hub.pairRateLimits.entries()) {
      if (!list.some((ts) => ts > windowStart)) hub.pairRateLimits.delete(k);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

function pruneInboundPairRequests(hub) {
  const now = Date.now();
  for (const [id, item] of hub.inboundPairRequests.entries()) {
    if (!item || now > item.expiresAt) {
      hub.inboundPairRequests.delete(id);
    }
  }
}

function getActivePairingCodeSession(hub, stateFilePath = "") {
  const shared = getSharedPairCodeStore();
  if (stateFilePath) {
    const disk = readPairCodeStateFile(stateFilePath);
    if (disk) {
      if (disk.lastInvalidatedCode) shared.lastInvalidatedCode = disk.lastInvalidatedCode;
      shared.session = disk.session;
      hub.pairingCodeSession = disk.session;
    }
  }
  const sess = shared.session || hub.pairingCodeSession;
  if (!sess) {
    hub.pairingCodeSession = null;
    return null;
  }
  if (Date.now() > sess.expiresAt || sess.failedAttempts >= sess.maxAttempts) {
    clearSharedPairCodeSession(hub, sess.code, stateFilePath);
    return null;
  }
  hub.pairingCodeSession = sess;
  shared.session = sess;
  return sess;
}

function ensurePrecomputedPairCode(hub, opts = {}) {
  const now = typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now();
  const stateFilePath = typeof opts.stateFilePath === "string" ? opts.stateFilePath.trim() : "";
  const shared = getSharedPairCodeStore();
  const disk = stateFilePath ? readPairCodeStateFile(stateFilePath) : null;
  if (disk) {
    if (disk.lastInvalidatedCode) shared.lastInvalidatedCode = disk.lastInvalidatedCode;
    shared.session = disk.session;
    hub.pairingCodeSession = disk.session;
  }
  let sess = disk ? disk.session : (shared.session || hub.pairingCodeSession);
  const exclude = typeof opts.excludeCode === "string" ? opts.excludeCode.trim() : "";

  if (
    !opts.forceNew &&
    sess &&
    sess.failedAttempts < sess.maxAttempts &&
    now <= sess.expiresAt &&
    (!exclude || sess.code !== exclude)
  ) {
    let renewed = false;
    if (sess.expiresAt - now <= PAIR_CODE_RENEW_THRESHOLD_MS && sess.failedAttempts === 0) {
      sess.expiresAt = now + PAIR_CODE_TTL_MS;
      renewed = true;
    }
    setSharedPairCodeSession(hub, sess, (renewed || !disk?.session) ? stateFilePath : "");
    return {
      code: sess.code,
      expiresAt: new Date(sess.expiresAt).toISOString(),
      expiresInSec: Math.max(1, Math.round((sess.expiresAt - now) / 1000)),
    };
  }

  const avoid = new Set();
  if (exclude) avoid.add(exclude);
  if (shared.lastInvalidatedCode) avoid.add(shared.lastInvalidatedCode);
  if (opts.forceNew && sess?.code) avoid.add(sess.code);

  let code = String(randomInt(0, 1000000)).padStart(6, "0");
  for (let i = 0; i < 8 && avoid.has(code); i += 1) {
    code = String(randomInt(0, 1000000)).padStart(6, "0");
  }
  sess = {
    code,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + PAIR_CODE_TTL_MS,
    failedAttempts: 0,
    maxAttempts: PAIR_CODE_MAX_ATTEMPTS,
    precomputed: true,
  };
  setSharedPairCodeSession(hub, sess, stateFilePath);
  return {
    code: sess.code,
    expiresAt: new Date(sess.expiresAt).toISOString(),
    expiresInSec: Math.round(PAIR_CODE_TTL_MS / 1000),
  };
}

/** Direct HTTP JSON client over Node `http.request` (bypasses HTTP_PROXY/HTTPS_PROXY). */
async function requestCompanionJson(phoneHost, method, path, { token = "", body, timeoutMs = 3000 } = {}) {
  const normalized = normalizeCompanionHost(phoneHost);
  if (!normalized) throw new Error(`无效的手机伴侣地址：${phoneHost}`);
  const parsedUrl = new URL(`http://${normalized}`);
  const hostnameOnly = parsedUrl.hostname.replace(/^\[|\]$/g, "");
  const port = Number(parsedUrl.port) || DEFAULT_COMPANION_PORT;
  const payload = body !== undefined ? JSON.stringify(body) : "";

  return new Promise((resolve, reject) => {
    let settled = false;
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(payload, "utf8"));

    const req = http.request(
      {
        hostname: hostnameOnly,
        port,
        method: String(method || "GET").toUpperCase(),
        path: path.startsWith("/") ? path : `/${path}`,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          let out = {};
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              out = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { data: parsed };
            } catch {
              out = { ok: false, raw };
            }
          }
          const status = res.statusCode ?? 0;
          if (status >= 400 && out.ok === undefined) out.ok = false;
          Object.defineProperty(out, HTTP_STATUS_SYM, { value: status, enumerable: false });
          resolve(out);
        });
      },
    );

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const timer = setTimeout(() => {
      const err = new Error(`请求手机伴侣超时（>${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      req.destroy(err);
      fail(err);
    }, Math.max(50, timeoutMs));
    timer.unref?.();

    req.on("error", fail);
    if (body !== undefined) req.write(payload);
    req.end();
  });
}

function isTransportFailure(err) {
  const code = String(err?.code ?? "");
  return ["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "EPIPE"].includes(code)
    || /超时|timeout|socket hang up/i.test(String(err?.message ?? ""));
}

function cleanManifestStr(val) {
  return typeof val === "string" ? val.trim() : "";
}

function sanitizeManifestItems(arr, limit, kind) {
  if (kind === "ops" && arr && typeof arr === "object" && !Array.isArray(arr)) {
    return Object.keys(arr)
      .map((k) => cleanManifestStr(k))
      .filter(Boolean)
      .slice(0, limit);
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const item of arr) {
    if (out.length >= limit) break;
    if (typeof item === "string") {
      const s = item.trim();
      if (s) out.push(s);
    } else if (kind !== "ops" && item && typeof item === "object" && !Array.isArray(item)) {
      const clean = {};
      for (const k of ["id", "name", "displayName", "title", "description", "packageName", "appName", "app", "label"]) {
        const v = cleanManifestStr(item[k]);
        if (v) clean[k] = v;
      }
      if (Object.keys(clean).length > 0) out.push(clean);
    } else if (kind === "ops" && item && typeof item === "object") {
      const opName = cleanManifestStr(item.op || item.name);
      if (opName) out.push(opName);
    }
  }
  return out;
}

function hasTopLevelManifestKeys(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const hasOpsObj = Boolean(raw.ops && typeof raw.ops === "object" && !Array.isArray(raw.ops) && Object.keys(raw.ops).length > 0);
  return Boolean(
    cleanManifestStr(raw.mcpPath)
    || cleanManifestStr(raw.skillPath)
    || cleanManifestStr(raw.summary)
    || Array.isArray(raw.savedRecipes)
    || Array.isArray(raw.recentApps)
    || Array.isArray(raw.ops)
    || hasOpsObj,
  );
}

function normalizeCompanionManifest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const name = cleanManifestStr(raw.name) || cleanManifestStr(raw.deviceName);
  const cvRaw = Number(raw.contractVersion);
  const contractVersion = Number.isInteger(cvRaw) && cvRaw > 0 ? cvRaw : undefined;
  const portRaw = Number(raw.port);
  const port = Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : undefined;
  const mcpPath = cleanManifestStr(raw.mcpPath);
  const skillPath = cleanManifestStr(raw.skillPath);
  const summary = cleanManifestStr(raw.summary);
  const savedRecipes = sanitizeManifestItems(raw.savedRecipes, 32, "recipes");
  const recentApps = sanitizeManifestItems(raw.recentApps, 32, "apps");
  const ops = sanitizeManifestItems(raw.ops, 48, "ops");
  const hasAny = Boolean(
    name || mcpPath || skillPath || summary || savedRecipes.length > 0 || recentApps.length > 0 || ops.length > 0,
  );
  if (!hasAny) return null;
  const fetchedAt = cleanManifestStr(raw.fetchedAt) || new Date().toISOString();
  return {
    ...(name ? { name } : {}),
    ...(contractVersion !== undefined ? { contractVersion } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(mcpPath ? { mcpPath } : {}),
    ...(skillPath ? { skillPath } : {}),
    ...(summary ? { summary } : {}),
    savedRecipes,
    recentApps,
    ops,
    fetchedAt,
  };
}

async function fetchCompanionManifest(normalizedHost, token = "", timeoutMs = 1100) {
  if (!normalizedHost) return null;
  try {
    const res = await requestCompanionJson(normalizedHost, "GET", "/companion/manifest", { token, timeoutMs });
    const status = res?.[HTTP_STATUS_SYM] || 0;
    if (status >= 400 || res?.ok === false) return null;
    if (res?.manifest && typeof res.manifest === "object") {
      return normalizeCompanionManifest(res.manifest);
    }
    return normalizeCompanionManifest(res);
  } catch {
    return null;
  }
}

function buildMockRes() {
  const state = { statusCode: 200, headers: {}, chunks: [] };
  const res = {
    get statusCode() { return state.statusCode; },
    set statusCode(code) { state.statusCode = Number(code) || 200; },
    setHeader(k, v) { state.headers[String(k).toLowerCase()] = String(v); },
    getHeader(k) { return state.headers[String(k).toLowerCase()]; },
    write(chunk) {
      if (chunk !== undefined) state.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    },
    end(chunk) {
      if (chunk !== undefined) this.write(chunk);
      this.writableEnded = true;
    },
    writableEnded: false,
  };
  const readResult = () => {
    const text = Buffer.concat(state.chunks).toString("utf8").trim();
    let json = null;
    if (text) {
      try { json = JSON.parse(text); } catch { json = null; }
    }
    return { status: state.statusCode, text, json };
  };
  return { res, readResult };
}

function matchChassisRoute(routes, suffix) {
  let matched = routes.find((r) => r.kind !== "prefix" && r.suffix === suffix);
  if (!matched) {
    matched = routes.find((r) => r.kind === "prefix" && (suffix === r.suffix || suffix.startsWith(`${r.suffix}/`)));
  }
  return matched;
}

export default {
  id: "mobile-companion",
  name: "无线移动伴侣生态桥",
  summary: "热插拔无线移动伴侣生态桥：动态注册外勤轻骑与随身主脑、开放式手机操控工具，支持任意兼容移动伴侣客户端（如 ShellMind 随身外骨骼等）免防火墙直连、双向确认配对、局域网/热点自动发现与多工作区手机网页控制台。",
  async mount(chassis, env) {
    const config = env?.config ?? {};
    const pairCodeFilePath = env?.homeDir ? join(env.homeDir, "pair-code-session.json") : "";
    const cfgReader = createConfigReader(env.homeDir, config);
    const companionStore = createCompanionStore(env.homeDir, cfgReader);
    const disableLan = config.disableLanServer === true || config.companionGatewayEnabled === false;
    const disableLanDiscovery = config.disableLanDiscovery === true;
    const disableOutboundLoop = config.disableOutboundLoop === true;
    const disableUdpResponder = config.disableUdpResponder === true;
    const disableMdnsResponder = config.disableMdnsResponder === true || (Boolean(process.env.VITEST) && config.enableMdnsInTest !== true);
    const mdnsPort = Number.isInteger(config.mdnsPort) && config.mdnsPort > 0 ? config.mdnsPort : MDNS_PORT;
    const mdnsQueryTarget = typeof config.mdnsQueryTarget === "string" && config.mdnsQueryTarget.trim()
      ? config.mdnsQueryTarget.trim()
      : MDNS_MULTICAST_ADDR;
    const getCompanionPort = () => cfgReader.snapshot().companionPort;
    const getDiscoverUdpPort = () => cfgReader.snapshot().discoverUdpPort;

    const errandModel = resolveRoleModelFromConfig(env, "worker.errand");
    chassis.registerRole({
      id: "worker.errand",
      category: "worker",
      name: "外勤轻骑",
      icon: "🏃",
      color: "#0ea5e9",
      skipQa: true,
      promptInjection: "你是轻量外勤代理，可通过 wb_mobile（标准动作 mobile_catalog / mobile_search / mobile_open / mobile_snapshot / mobile_act / mobile_recipe / mobile_handoff / mobile_close，兼容旧别名 bg_*）操纵手机副屏执行外勤检索与比价，完成后直接输出 <1.2KB 的结构化结论（免 QA 审核）。",
      tools: {
        allow: ["wb_mobile", "wb_submit", "wb_sync", "wb_vault"],
        deny: [
          "ask_user_question",
          "ask_user",
          "ask_question",
          "user_questions",
          "wb_review",
          "wb_ticket",
          "wb_plan",
          "wb_role",
          "apply_patch",
          "str_replace_editor",
          "document_convert",
          "document_recalculate",
          "document_render",
          "plugin_manager",
          "cordis_inspect",
          "change_host",
          "enter_worktree",
          "exit_worktree",
          "session_send_message",
          "cua_run_code",
          "cua_reset",
          "cua_get_api_reference",
        ],
      },
      knowledgeMounts: ["workbench:capabilities", "workbench:lessons"],
      runtime: { preset: "standard", isolation: "none", ...(errandModel ? { model: errandModel } : {}) },
      workflowSteps: ["读取任务目标并操控手机副屏完成检索或操作", "提纯简洁结论直接返回（遇登录、验证码或支付保护立即暂停交还机主接管）"],
      rules: ["遇阻塞通过 wb_sync 上报主控，遇登录/验证码立即调 wb_mobile(op='mobile_handoff') 暂停并上报。"],
      qaHint: "外勤轻骑凭结构化结论免 QA 直结。",
    });

    chassis.registerRole({
      id: "companion.brain",
      category: "chat",
      name: "随身主脑",
      icon: "📱",
      color: "#a855f7",
      skipQa: true,
      promptInjection:
        "你是 📱 随身主脑，直接负责手机端推理、汇总与日常问答。对于任何手机 App 搜索、比价、订票或多步 UI 操作，严禁在主会话遍历 UI 树，请单次调用 wb_mobile({ op: \"delegate_errand\", goal, app }) 委派给外勤轻骑（worker.errand）执行并汇总返回的紧凑摘要；若收到 skipMobileTools 标记则直接推理回答；若收到 resumeAfterHandoff 标记说明机主已在手机前台完成登录/验证，必须继续调用 wb_mobile 重抓最新页面快照续跑原任务。",
      tools: {
        allow: ["wb_mobile", "wb_vault"],
        deny: ["wb_plan", "wb_ticket", "wb_submit", "wb_review", "wb_role", "wb_reload"],
      },
      runtime: { preset: "standard", isolation: "none" },
      rules: [
        "手机 App 搜索/比价/操作统一调 wb_mobile({ op: 'delegate_errand', goal, app }) 委派外勤轻骑执行。",
        "收到 skipMobileTools 标记时不再调用手机工具，直接基于已有上下文推理回答。",
        "收到 resumeAfterHandoff 标记说明机主已在手机前台完成登录/验证，请优先继续调用 wb_mobile 重抓最新画面续跑原任务。",
      ],
      qaHint: "随身主脑为日常对话角色，免 QA 审核。",
    });

    const initialStoredDevice = companionStore.getActiveDevice();
    let device = {
      online: false,
      guardState: "normal",
      ...(initialStoredDevice?.deviceId ? { deviceId: initialStoredDevice.deviceId } : {}),
      ...(initialStoredDevice?.deviceName ? { deviceName: initialStoredDevice.deviceName } : {}),
      ...(initialStoredDevice?.lastSeenAt ? { lastSeenAt: initialStoredDevice.lastSeenAt } : {}),
    };
    let lastPollMs = 0;
    let last8952PollMs = 0;
    const queue = [];
    const inflight = new Map();
    let pollWaiter = null;
    let disposed = false;

    // Outbound :8953 companion state
    let activePhoneHost = "";
    let activePhoneTransport = "";
    let outboundPaired = false;
    let virtualDisplayReady = false;
    let relayedCount = 0;
    let lastOutboundError = "";
    let consecutiveTransportFailures = 0;
    let lastAutoHealAtMs = 0;
    let lastNicSignature = computeNicSignature();
    let knownHotspotGatewayIps = new Set();
    const processedReqIds = new Set();
    let outboundTimer = null;
    let outboundTickRunning = false;
    const activeAbortControllers = new Set();
    let backgroundAppActive = false;
    let currentAppName = "";
    let handoffTriggeredInErrand = false;
    let lastHandoffInfo = null;

    // Direction A outbound approval state (PC initiated -> phone popup allow)
    let outboundPairRequest = null;
    let outboundPairPollTimer = null;

    const hub = getOrCreateHub();
    const wsKey = normalizeWorkspaceKey(env.workspaceDir);

    const getPrimaryStoredHost = () => {
      const dev = companionStore.getActiveDevice();
      const ordered = companionStore.listOrderedEndpoints(dev);
      return ordered[0]?.host || "";
    };

    const getSessionRuntime = () => {
      const runtimes = chassis.getRuntimes?.() ?? [];
      return (
        runtimes.find((r) => r && r.id === "dsh.session" && typeof r.spawn === "function") ||
        (config.sessionRuntime && typeof config.sessionRuntime.spawn === "function" ? config.sessionRuntime : null) ||
        runtimes.find((r) => r && typeof r.spawn === "function" && typeof r.send === "function") ||
        null
      );
    };

    const pushProgressToPhone = async (payload) => {
      if (disposed || chassis.signal.aborted) return;
      const snap = cfgReader.snapshot();
      const targetHost = activePhoneHost || getPrimaryStoredHost();
      if (!targetHost || !snap.token) return;
      try {
        await requestCompanionJson(targetHost, "POST", "/companion/progress", {
          token: snap.token,
          body: payload,
          timeoutMs: 2500,
        });
      } catch { /* best-effort progress push */ }
    };

    const emitMobileOpProgress = ({ op, stepText, appName, nextBackgroundActive, callCtx }) => {
      if (typeof appName === "string" && appName.trim()) currentAppName = appName.trim();
      if (typeof nextBackgroundActive === "boolean") backgroundAppActive = nextBackgroundActive;
      const turn = getActiveTurnFromRegistry(callCtx?.sessionId);
      const progressPayload = {
        requestId: turn?.requestId || "",
        mobileSessionId: turn?.mobileSessionId || "default",
        stepText,
        backgroundAppActive,
        appName: currentAppName,
        op,
        at: new Date().toISOString(),
      };
      try { chassis.emit("remote.progress", progressPayload); } catch { /* ignore */ }
      void pushProgressToPhone({
        requestId: progressPayload.requestId,
        mobileSessionId: progressPayload.mobileSessionId,
        stepText: progressPayload.stepText,
        backgroundAppActive: progressPayload.backgroundAppActive,
        appName: progressPayload.appName,
      });
    };

    const isHostAttached = () => {
      if (typeof config.isHostAttached === "function") {
        try { if (config.isHostAttached()) return true; } catch { /* ignore */ }
      }
      try {
        const raw = JSON.parse(readFileSync(join(env.workspaceDir, ".workbench", "sessions.json"), "utf8").replace(/^\uFEFF/, ""));
        if (raw && (raw.hostAttached === true || (typeof raw.hostSessionId === "string" && raw.hostSessionId.trim()))) return true;
      } catch { /* ignore */ }
      return config.primary === true || config.isPrimary === true;
    };

    const isEntryActiveInHub = () => !disposed && !disableLan && hub.workspaces.get(wsKey) === hubEntry;
    const activeLanPort = () => (isEntryActiveInHub() && hub.listening && hub.port > 0 ? hub.port : 0);

    // Precompute a ready 6-digit pairing code immediately when mobile-companion mounts.
    ensurePrecomputedPairCode(hub, { stateFilePath: pairCodeFilePath });

    const resolveCompanionLanUrl = (snap) => {
      const lanPort = activeLanPort();
      const hubUrls = computeCandidateUrls(lanPort);
      const firstOrigin = hubUrls[0] ? parseHubUrlInfo(hubUrls[0]).origin : "";
      if (firstOrigin) return firstOrigin;
      const fallbackPort = lanPort > 0 ? lanPort : (snap.lanPort > 0 ? snap.lanPort : 8952);
      const ranked = listRankedLanIpv4();
      return ranked[0]?.ip ? `http://${ranked[0].ip}:${fallbackPort}` : `http://127.0.0.1:${fallbackPort}`;
    };

    const buildCompanionBootstrapBundle = (opts = {}) => {
      const snap = cfgReader.snapshot();
      const pass = ensurePrecomputedPairCode(hub, { ...opts, stateFilePath: pairCodeFilePath });
      const lanUrl = resolveCompanionLanUrl(snap);
      const remoteMeta = typeof config.getRemotePairMeta === "function" ? config.getRemotePairMeta() : null;
      const base = {
        hostName: hostname(),
        lanUrl,
        apiToken: snap.token,
        remoteWebUrl: snap.remoteWebUrl || "",
        precomputedPairCode: pass.code,
      };
      if (!remoteMeta || typeof remoteMeta !== "object") return base;
      const lanUrls = Array.isArray(remoteMeta.lanUrls) && remoteMeta.lanUrls.length > 0 ? remoteMeta.lanUrls : [lanUrl];
      const payload = {
        v: 1,
        hostId: remoteMeta.hostId || "",
        hostName: remoteMeta.hostName || base.hostName,
        lanUrls,
        usbUrl: remoteMeta.usbUrl || "http://127.0.0.1:8955",
        remoteUrls: Array.isArray(remoteMeta.remoteUrls) ? remoteMeta.remoteUrls : [],
        token: snap.token,
        e2eeKey: remoteMeta.e2eeKey || "",
        keyId: remoteMeta.keyId || "",
        pairCode: pass.code,
      };
      const pairUri = payload.e2eeKey
        ? `exo://pair?v=1&d=${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`
        : "";
      return {
        ...base,
        hostId: payload.hostId,
        lanUrls,
        usbUrl: payload.usbUrl,
        remoteUrls: payload.remoteUrls,
        e2eeKey: payload.e2eeKey,
        keyId: payload.keyId,
        ...(pairUri ? { pairUri } : {}),
      };
    };

    /** Single source of truth for PC-side companion link status (eliminates 90s TTL vs live state conflicts). */
    const computeCompanionLinkState = () => {
      const stored = companionStore.getActiveDevice();
      const deviceId = (typeof device.deviceId === "string" && device.deviceId.trim() && device.deviceId !== "mobile-companion")
        ? device.deviceId.trim()
        : (stored?.deviceId || device.deviceId || "");
      const deviceName = String(device.manifest?.name || device.deviceName || stored?.deviceName || "").trim();
      const lastSeenAt = String(device.lastSeenAt || stored?.lastSeenAt || "").trim();

      if (activePhoneHost && outboundPaired) {
        const slot = activePhoneTransport || classifyEndpointSlot(activePhoneHost, "", knownHotspotGatewayIps);
        const transport = slot === "usb" || slot === "hotspot" ? slot : "lan";
        return {
          status: "connected",
          transport,
          deviceId,
          deviceName,
          lastSeenAt,
          activeEndpoint: `http://${activePhoneHost}`,
        };
      }

      const relayAlive = Boolean(pollWaiter) || (last8952PollMs > 0 && Date.now() - last8952PollMs < PRESENCE_TTL_MS);
      if (relayAlive) {
        const port = activeLanPort();
        return {
          status: "connected",
          transport: "relay",
          deviceId,
          deviceName,
          lastSeenAt,
          activeEndpoint: port > 0 ? `lan:${port}` : "relay",
        };
      }

      const hasPairedRecord = Boolean(stored?.paired || outboundPaired);
      if (hasPairedRecord) {
        const reconnecting = Boolean(outboundTickRunning || (consecutiveTransportFailures > 0 && consecutiveTransportFailures <= 5));
        return {
          status: reconnecting ? "reconnecting" : "offline",
          transport: "",
          deviceId,
          deviceName,
          lastSeenAt,
          activeEndpoint: "",
        };
      }

      return {
        status: "unpaired",
        transport: "",
        deviceId: "",
        deviceName: "",
        lastSeenAt: "",
        activeEndpoint: "",
      };
    };

    const getPresence = () => {
      const link = computeCompanionLinkState();
      return {
        ...device,
        online: link.status === "connected",
        ...(link.deviceId ? { deviceId: link.deviceId } : {}),
        ...(link.deviceName ? { deviceName: link.deviceName } : {}),
        ...(link.lastSeenAt ? { lastSeenAt: link.lastSeenAt } : {}),
        ...(device.capabilities ? { capabilities: [...device.capabilities] } : {}),
        ...(device.manifest ? {
          manifest: {
            ...device.manifest,
            ...(Array.isArray(device.manifest.savedRecipes) ? { savedRecipes: [...device.manifest.savedRecipes] } : {}),
            ...(Array.isArray(device.manifest.recentApps) ? { recentApps: [...device.manifest.recentApps] } : {}),
            ...(Array.isArray(device.manifest.ops) ? { ops: [...device.manifest.ops] } : {}),
          },
        } : {}),
      };
    };

    const getOutboundState = () => {
      const link = computeCompanionLinkState();
      return {
        active: Boolean(activePhoneHost && outboundPaired),
        ...(activePhoneHost ? { companionUrl: `http://${activePhoneHost}` } : {}),
        paired: link.status === "connected" ? true : outboundPaired,
        virtualDisplayReady,
        relayedCount,
        ...(lastOutboundError ? { error: lastOutboundError } : {}),
      };
    };

    const listPendingPairRequestsPublic = () => {
      pruneInboundPairRequests(hub);
      const out = [];
      for (const item of hub.inboundPairRequests.values()) {
        if (!item || item.status !== "pending") continue;
        out.push({
          requestId: item.requestId,
          deviceId: item.deviceId,
          deviceName: item.deviceName,
          verifyCode: item.verifyCode,
          companionPort: item.companionPort,
          companionUrls: [...item.companionUrls],
          peerIp: item.peerIp,
          createdAt: item.createdAt,
          expiresAt: new Date(item.expiresAt).toISOString(),
        });
      }
      return out;
    };

    const getOutboundPairRequestPublic = () => {
      if (!outboundPairRequest) return null;
      if (outboundPairRequest.status === "pending" && Date.now() > outboundPairRequest.expiresAt) {
        outboundPairRequest = { ...outboundPairRequest, status: "expired" };
      }
      return {
        requestId: outboundPairRequest.requestId,
        phoneHost: outboundPairRequest.phoneHost,
        deviceId: outboundPairRequest.deviceId,
        deviceName: outboundPairRequest.deviceName,
        verifyCode: outboundPairRequest.verifyCode,
        status: outboundPairRequest.status,
        ...(outboundPairRequest.error ? { error: outboundPairRequest.error } : {}),
        createdAt: outboundPairRequest.createdAt,
        expiresAt: new Date(outboundPairRequest.expiresAt).toISOString(),
      };
    };

    const broadcastHubEvent = (eventName, payload) => {
      const emitted = new Set();
      for (const entry of hub.workspaces.values()) {
        if (!entry?.chassis || emitted.has(entry.chassis)) continue;
        emitted.add(entry.chassis);
        try { entry.chassis.emit(eventName, payload); } catch { /* ignore */ }
      }
      if (!emitted.has(chassis)) {
        try { chassis.emit(eventName, payload); } catch { /* ignore */ }
      }
    };

    const emitProgress = (summary, data = {}) => {
      try { chassis.timeline.append({ kind: "system", topic: "mobile", actor: "mobile-companion", summary, data }); } catch { /* ignore */ }
      try {
        chassis.emit("mobile.updated", {
          ...getPresence(),
          outbound: getOutboundState(),
          companionLinkState: computeCompanionLinkState(),
          ...data,
          at: new Date().toISOString(),
        });
      } catch { /* ignore */ }
    };

    const checkAuth = (req, opts = {}) => {
      const peer = req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "";
      const isLoopback = isLoopbackAddr(peer) && !hasProxyHop(req);
      const auth = headerValue(req, "authorization");
      if (/^Bearer\s+/i.test(auth)) {
        const token = auth.replace(/^Bearer\s+/i, "").trim();
        if (opts.loopbackOnly && !isLoopback) {
          return { ok: false, status: 403, message: "出于安全保护，该操作只能在本机电脑执行。" };
        }
        if (cfgReader.verifyToken(token)) return { ok: true, status: 200, message: "ok" };
        return { ok: false, status: 401, message: "访问密钥不对，请在电脑端「手机遥控」里复制最新的密钥。" };
      }
      const cookieTok = extractCookieToken(req);
      if (cookieTok && cfgReader.verifyToken(cookieTok)) {
        if (opts.loopbackOnly && !isLoopback) {
          return { ok: false, status: 403, message: "出于安全保护，该操作只能在本机电脑执行。" };
        }
        if (!checkSameHostOrigin(req)) return { ok: false, status: 403, message: "请求来源不匹配。" };
        return { ok: true, status: 200, message: "ok" };
      }
      if (!isLoopback) {
        return { ok: false, status: 401, message: "需要访问密钥：请在请求头带上 Authorization: Bearer <token>。" };
      }
      if (!checkSameHostOrigin(req)) return { ok: false, status: 403, message: "请求来源不匹配。" };
      return { ok: true, status: 200, message: "ok" };
    };

    const checkPrivatePeerNoProxy = (req) => {
      const peer = normalizeIp(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "");
      if (hasProxyHop(req) || !isPrivateOrLoopbackPeer(peer)) {
        return { ok: false, peer, status: 403, message: "仅允许同一局域网、手机热点或本机回环发起配对请求。" };
      }
      return { ok: true, peer, status: 200, message: "ok" };
    };

    const checkPreviewAuth = (req, url) => {
      if (checkAuth(req).ok) return { ok: true };
      const qToken = url?.searchParams?.get("token")?.trim() ?? "";
      if (qToken && cfgReader.verifyToken(qToken)) return { ok: true, cookieToken: qToken };
      const cookieTok = extractCookieToken(req);
      if (cookieTok && cfgReader.verifyToken(cookieTok)) return { ok: true };
      return { ok: false };
    };

    const handleHttpRequest = async (req, res, url) => {
      const gwPath = classifyGatewayPath(url.pathname);
      if (!gwPath) { sendJson(res, 404, { ok: false, error: GATEWAY_ALLOWLIST_ERROR }); return; }
      if (gwPath.isExocortex) {
        const methodUpper = String(req?.method || "GET").toUpperCase();
        if (gwPath.allowedMethod && methodUpper !== gwPath.allowedMethod) {
          res.setHeader?.("allow", gwPath.allowedMethod);
          sendJson(res, 405, { ok: false, error: `请求方式不对，请使用 ${gwPath.allowedMethod}。` });
          return;
        }
        const gate = checkAuth(req);
        if (!gate.ok) {
          sendJson(res, gate.status, { ok: false, error: gate.message });
          return;
        }
        if (typeof config.exocortexDispatch === "function") {
          await config.exocortexDispatch(req, res);
          return;
        }
        await proxyExocortexToDaemon(req, res, url, {
          exocortexOrigin: config.exocortexOrigin,
          runtimeFilePath: config.exoskeletonRuntimeFile,
        });
        return;
      }
      if (gwPath.isPreview) {
        const pGate = checkPreviewAuth(req, url);
        if (!pGate.ok) {
          sendJson(res, 401, { ok: false, error: "预览沙盘需要访问密钥，请先在手机遥控页输入密钥解锁。" });
          return;
        }
        if (pGate.cookieToken) {
          res.setHeader?.("set-cookie", `dsh_wb_token=${encodeURIComponent(pGate.cookieToken)}; Path=/api/workbench-v2; HttpOnly; SameSite=Lax`);
        }
      }
      const routes = chassis.getRoutes?.() ?? [];
      const matched = matchChassisRoute(routes, gwPath.suffix);
      if (!matched) { sendJson(res, 404, { ok: false, error: `未知远程路由：${gwPath.suffix}` }); return; }
      await matched.handler({ req, res, url });
    };

    const hubEntry = {
      wsKey,
      workspaceDir: env.workspaceDir,
      chassis,
      cfgReader,
      handleHttpRequest,
      isHostAttached,
      getPresence,
      computeCompanionLinkState,
      last8952PollAt: 0,
    };

    const buildHubOpts = (snap) => ({
      strictLanPort: snap.strictLanPort,
      udpDiscoverPort: snap.discoverUdpPort,
      disableUdpResponder,
      mdnsPort,
      disableMdnsResponder,
    });

    const unregisterFromHub = () => {
      hub.chain = hub.chain.then(async () => {
        if (hub.workspaces.get(wsKey) === hubEntry) {
          hub.workspaces.delete(wsKey);
        }
        if (hub.workspaces.size === 0) {
          const snap = cfgReader.snapshot();
          await applyHubServerState(hub, snap.lanPort, buildHubOpts(snap));
        }
      }).catch(() => {});
      return hub.chain;
    };

    // Unlink LAN gateway door from remote notification toggle (`enabled`): mounting mobile-companion opens the door by default.
    const syncLan = () => {
      hub.chain = hub.chain.then(async () => {
        const snap = cfgReader.snapshot();
        if (disposed || disableLan) {
          if (hub.workspaces.get(wsKey) === hubEntry) hub.workspaces.delete(wsKey);
          if (hub.workspaces.size === 0) await applyHubServerState(hub, snap.lanPort, buildHubOpts(snap));
          return;
        }
        hub.workspaces.set(wsKey, hubEntry);
        await applyHubServerState(hub, snap.lanPort, buildHubOpts(snap));
      }).catch(() => {});
      return hub.chain;
    };

    const probeCompanionHost = async (rawHost, timeoutMs = 1200) => {
      const host = normalizeCompanionHost(rawHost, getCompanionPort());
      if (!host) return null;
      try {
        const res = await requestCompanionJson(host, "GET", "/companion/ping", { timeoutMs });
        if (res?.ok === true && (
          res.service === "mobile-companion"
          || Number(res.contractVersion) >= 2
          || (typeof res.service === "string" && res.service.endsWith("-mobile"))
        )) {
          return { host, ping: res };
        }
      } catch { /* unreachable */ }
      return null;
    };

    const probeLoopbackCompanions = async (timeoutMs = 350) => {
      const companionPort = getCompanionPort();
      const loopbackHosts = [...new Set([`127.0.0.1:${companionPort}`, "127.0.0.1:18953"])];
      for (const host of loopbackHosts) {
        const hit = await probeCompanionHost(host, timeoutMs);
        if (hit) return { ...hit, transport: "usb" };
      }
      return null;
    };

    const trySetupAdbTunnel = async () => {
      const skipAdb = disableLanDiscovery
        || config.disableAdb === true
        || (Boolean(process.env.VITEST) && config.enableAdbInTest !== true);
      if (skipAdb || disposed || chassis.signal.aborted) return false;
      const adbBin = findAdbBinary();
      const devRes = await runAdbCommand(adbBin, ["devices"], 1500);
      if (!devRes.ok || !/^\S+\s+device(?:\s|$)/m.test(devRes.stdout)) return false;
      const companionPort = getCompanionPort();
      if (hub.listening && hub.port > 0) {
        await runAdbCommand(adbBin, ["reverse", `tcp:${hub.port}`, `tcp:${hub.port}`], 1500);
      }
      await runAdbCommand(adbBin, ["forward", "tcp:18953", `tcp:${companionPort}`], 1500);
      return true;
    };

    const checkNicChangeAndReload = async () => {
      if (disposed || chassis.signal.aborted) return false;
      const nextSig = computeNicSignature();
      if (nextSig === lastNicSignature) return false;
      lastNicSignature = nextSig;
      if (!disableMdnsResponder && hub.listening) {
        if (hub.mdnsSocket) {
          for (const nic of listRankedLanIpv4()) {
            if (nic.isVirtual) continue;
            try { hub.mdnsSocket.addMembership(MDNS_MULTICAST_ADDR, nic.ip); } catch { /* ignore already joined */ }
          }
        } else {
          await openHubMdnsResponder(hub, mdnsPort);
        }
      }
      void trySetupAdbTunnel();
      return true;
    };

    const discoverViaMdns = async (timeoutMs = 1200) => {
      if (disposed || chassis.signal.aborted) return [];
      const now = Date.now();
      const discovered = new Map();
      const addHost = (host) => {
        const norm = normalizeCompanionHost(host, getCompanionPort());
        if (norm) discovered.set(norm, true);
      };
      for (const [host, rec] of hub.mdnsDiscoveredPeers.entries()) {
        if (now - rec.seenAt <= MDNS_PEER_TTL_MS) addHost(host);
        else hub.mdnsDiscoveredPeers.delete(host);
      }

      const skipActiveMdns = Boolean(process.env.VITEST) && config.enableMdnsInTest !== true && !config.mdnsQueryTarget;
      if (!skipActiveMdns) {
        await new Promise((resolveDone) => {
          let finished = false;
          let sock = null;
          let timer = null;
          const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            chassis.signal.removeEventListener("abort", finish);
            try { sock?.close(); } catch { /* ignore */ }
            resolveDone();
          };
          chassis.signal.addEventListener("abort", finish, { once: true });
          try {
            sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
          } catch {
            finish();
            return;
          }
          sock.on("error", finish);
          sock.on("message", (msg, rinfo) => {
            if (finished || !isPrivateOrLoopbackPeer(rinfo?.address)) return;
            const records = parseMdnsServiceRecords(msg, MDNS_COMPANION_SERVICE_TYPE, rinfo?.address || "");
            for (const rec of records) {
              addHost(rec.host);
              hub.mdnsDiscoveredPeers.set(rec.host, { ...rec, seenAt: Date.now() });
            }
          });
          sock.bind(0, () => {
            if (finished) return;
            try { sock.setMulticastTTL?.(255); } catch { /* ignore */ }
            const pkt = buildMdnsBrowsePacket(MDNS_COMPANION_SERVICE_TYPE, randomInt(1, 65535));
            try { sock.send(pkt, mdnsPort, mdnsQueryTarget); } catch { /* ignore */ }
            for (const nic of listRankedLanIpv4()) {
              if (nic.isVirtual || mdnsQueryTarget !== MDNS_MULTICAST_ADDR) continue;
              try {
                sock.setMulticastInterface?.(nic.ip);
                sock.send(pkt, mdnsPort, MDNS_MULTICAST_ADDR);
              } catch { /* ignore */ }
            }
            sock.unref?.();
          });
          timer = setTimeout(finish, Math.max(250, timeoutMs));
          timer.unref?.();
        });
      }

      const hosts = [...discovered.keys()].slice(0, 16);
      if (hosts.length === 0) return [];
      const probed = await Promise.all(hosts.map((h) => probeCompanionHost(h, Math.min(1400, timeoutMs))));
      return probed.filter(Boolean).map((hit) => ({
        ...hit,
        transport: classifyEndpointSlot(hit.host, "", knownHotspotGatewayIps),
        stage: "mdns",
      }));
    };

    const discoverViaNeighborsAndGateways = async (timeoutMs = 1800) => {
      if (disposed || chassis.signal.aborted) return [];
      const companionPort = getCompanionPort();
      const localNics = listRankedLanIpv4().filter((r) => !r.isVirtual);
      const ownIps = new Set(localNics.map((n) => n.ip));
      const nicMeta = localNics.map((n) => {
        const ipInt = ipv4ToUint32(n.ip);
        const maskInt = ipv4ToUint32(n.netmask);
        const parts = n.ip.split(".");
        const prefix = parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : "";
        return { ip: n.ip, ipInt, maskInt, prefix, isWifi: n.isWifi, bcast: computeBroadcastIpv4(n.ip, n.netmask) };
      });
      const isAllowedTargetIp = (ip) => {
        if (!ip || ownIps.has(ip)) return false;
        if (!isPrivateOrLoopbackPeer(ip) || ip.startsWith("127.") || ip.startsWith("169.254.") || isFakeIp19818(ip)) return false;
        const octets = ip.split(".").map(Number);
        if (octets.length !== 4 || octets[0] >= 224 || octets[3] === 0 || octets[3] === 255) return false;
        const ipInt = ipv4ToUint32(ip);
        if (ipInt === null) return false;
        if (nicMeta.length === 0) return true;
        return nicMeta.some((n) => {
          if (n.bcast && ip === n.bcast) return false;
          if (n.ipInt !== null && n.maskInt !== null && n.maskInt !== 0 && n.maskInt !== 0xffffffff) {
            if (((n.ipInt & n.maskInt) >>> 0) === ((ipInt & n.maskInt) >>> 0)) {
              return ipInt !== ((n.ipInt & n.maskInt) >>> 0);
            }
          }
          return Boolean(n.prefix && ip.startsWith(`${n.prefix}.`));
        });
      };

      const cmdTimeout = Math.min(1800, Math.max(600, timeoutMs));
      const rawOutputs = process.platform === "win32"
        ? await Promise.all([
            execCommandAsync("route", ["print", "-4"], cmdTimeout),
            execCommandAsync("arp", ["-a"], cmdTimeout),
          ])
        : await Promise.all([
            execCommandAsync("ip", ["route"], cmdTimeout),
            execCommandAsync("ip", ["neigh"], cmdTimeout),
            execCommandAsync("netstat", ["-rn"], cmdTimeout),
            execCommandAsync("arp", ["-a"], cmdTimeout),
          ]);

      const gateways = [];
      const prefixGateways = [];
      const neighbors = [];
      const hotspotIps = new Set();
      const seenIp = new Set();
      const pushUnique = (list, ip) => {
        if (seenIp.has(ip) || !isAllowedTargetIp(ip)) return;
        seenIp.add(ip);
        list.push(ip);
      };

      const routeText = process.platform === "win32"
        ? rawOutputs[0]?.stdout || ""
        : `${rawOutputs[0]?.stdout || ""}\n${rawOutputs[2]?.stdout || ""}`;
      for (const line of routeText.split(/\r?\n/)) {
        const mWin = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\b/.exec(line);
        const mIp = /\bdefault\s+via\s+(\d+\.\d+\.\d+\.\d+)\b/i.exec(line);
        const mBsd = /^(?:default|0\.0\.0\.0)\s+(\d+\.\d+\.\d+\.\d+)\b/i.exec(line.trim());
        const gw = (mWin?.[1] || mIp?.[1] || mBsd?.[1] || "").trim();
        if (gw) {
          pushUnique(gateways, gw);
          if (nicMeta.some((n) => n.isWifi && n.prefix && gw.startsWith(`${n.prefix}.`))) hotspotIps.add(gw);
        }
      }

      for (const n of nicMeta) {
        if (n.prefix) {
          const gw = `${n.prefix}.1`;
          pushUnique(prefixGateways, gw);
          if (n.isWifi) hotspotIps.add(gw);
        }
      }

      const arpText = process.platform === "win32"
        ? rawOutputs[1]?.stdout || ""
        : `${rawOutputs[1]?.stdout || ""}\n${rawOutputs[3]?.stdout || ""}`;
      for (const ip of parseArpNeighbors(arpText, { ownIps, isAllowedIp: isAllowedTargetIp })) {
        pushUnique(neighbors, ip);
      }

      if (hotspotIps.size > 0) knownHotspotGatewayIps = hotspotIps;

      const targets = [...gateways, ...prefixGateways, ...neighbors]
        .slice(0, 48)
        .map((ip) => ({ host: `${ip}:${companionPort}`, ip }));
      if (targets.length === 0) return [];

      const probed = await Promise.all(targets.map(async (t) => {
        const hit = await probeCompanionHost(t.host, timeoutMs);
        if (!hit) return null;
        return {
          ...hit,
          transport: hotspotIps.has(t.ip) ? "hotspot" : classifyEndpointSlot(hit.host, "", hotspotIps),
          stage: "neighbor",
        };
      }));
      return probed.filter(Boolean);
    };

    const discoverViaUdp = async (timeoutMs = 800) => {
      if (disposed || chassis.signal.aborted) return [];
      const companionPort = getCompanionPort();
      const discoverPort = getDiscoverUdpPort();
      const targets = new Set(["255.255.255.255"]);
      for (const r of listRankedLanIpv4()) {
        if (r.isVirtual) continue;
        const bcast = computeBroadcastIpv4(r.ip, r.netmask);
        if (bcast) targets.add(bcast);
      }

      return new Promise((resolveDone) => {
        let finished = false;
        let sock = null;
        let timer = null;
        let pendingProbes = 0;
        const hits = [];
        const seenHosts = new Set();

        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          chassis.signal.removeEventListener("abort", onAbort);
          try { sock?.close(); } catch { /* ignore */ }
          resolveDone(hits);
        };
        const onAbort = () => finish();
        chassis.signal.addEventListener("abort", onAbort, { once: true });

        try {
          sock = dgram.createSocket("udp4");
        } catch {
          finish();
          return;
        }

        sock.on("error", () => finish());
        sock.on("message", (msg, rinfo) => {
          if (finished) return;
          let parsed = null;
          try { parsed = JSON.parse(msg.toString("utf8")); } catch { parsed = null; }
          const ip = parsed && typeof parsed.ip === "string" && parsed.ip.trim() ? parsed.ip.trim() : rinfo.address;
          const port = parsed && Number(parsed.port) > 0 ? Number(parsed.port) : companionPort;
          const candidate = normalizeCompanionHost(`${ip}:${port}`, companionPort);
          if (!candidate || seenHosts.has(candidate)) return;
          seenHosts.add(candidate);
          pendingProbes += 1;
          void probeCompanionHost(candidate, 1200).then((hit) => {
            pendingProbes -= 1;
            if (hit) hits.push({ ...hit, transport: classifyEndpointSlot(hit.host, "", knownHotspotGatewayIps), stage: "udp" });
            if (pendingProbes <= 0 && !timer) finish();
          });
        });

        sock.bind(0, () => {
          if (finished) return;
          try { sock.setBroadcast(true); } catch { /* ignore */ }
          const packet = Buffer.from("DSH_EXOSKELETON_DISCOVER", "utf8");
          for (const addr of targets) {
            try { sock.send(packet, discoverPort, addr); } catch { /* ignore */ }
          }
          sock.unref?.();
        });

        timer = setTimeout(() => {
          timer = null;
          if (pendingProbes <= 0) finish();
          else {
            const grace = setTimeout(() => finish(), 500);
            grace.unref?.();
          }
        }, timeoutMs);
        timer.unref?.();
      });
    };

    const discoverCompanion = async ({ quickOnly = false } = {}) => {
      const candidates = [];
      const seen = new Set();
      const hits = [];
      const recordHit = (hit, stage, transportHint = "") => {
        if (!hit || !hit.host) return;
        const transport = transportHint || hit.transport || classifyEndpointSlot(hit.host, "", knownHotspotGatewayIps);
        if (!seen.has(hit.host)) {
          seen.add(hit.host);
          candidates.push(hit.host);
          hits.push({ host: hit.host, ping: hit.ping, stage: stage || hit.stage || "unknown", transport });
        }
      };

      // Stage 1: Known endpoints from mobile-companion.json (invalidate unreachable temporary endpoints)
      const knownOrder = [];
      const seenKnown = new Set();
      const pushKnown = (host, deviceId = "") => {
        const norm = normalizeCompanionHost(host, getCompanionPort());
        if (!norm || seenKnown.has(norm)) return;
        seenKnown.add(norm);
        knownOrder.push({ host: norm, deviceId });
      };
      if (activePhoneHost) pushKnown(activePhoneHost, device.deviceId || "");
      for (const dev of companionStore.listDevices()) {
        for (const ep of companionStore.listOrderedEndpoints(dev)) {
          pushKnown(ep.host, dev.deviceId);
        }
      }
      for (const item of knownOrder) {
        const hit = await probeCompanionHost(item.host, 1200);
        if (hit) {
          recordHit(hit, "known");
        } else if (item.deviceId) {
          companionStore.invalidateEndpoint(item.deviceId, item.host);
        }
      }
      if (hits.length > 0 && quickOnly) {
        return { found: hits[0].host, ping: hits[0].ping, stage: hits[0].stage, hits, candidates };
      }

      if (disableLanDiscovery) {
        const first = hits[0] || null;
        return { found: first?.host || null, ping: first?.ping, stage: first?.stage, hits, candidates };
      }

      // Stage 2: Loopback / Existing ADB Tunnel Probe
      const loopbackHit = await probeLoopbackCompanions(350);
      if (loopbackHit) recordHit(loopbackHit, "loopback", "usb");

      // Stage 2.2: mDNS _shellmind._tcp.local. dynamic port discovery + ARP/Gateway + UDP in parallel
      const [mdnsHits, neighborHits, udpHits] = await Promise.all([
        discoverViaMdns(1200),
        discoverViaNeighborsAndGateways(1800),
        discoverViaUdp(800),
      ]);
      for (const h of mdnsHits) recordHit(h, "mdns", h.transport);
      for (const h of neighborHits) recordHit(h, "neighbor", h.transport);
      for (const h of udpHits) recordHit(h, "udp", h.transport);

      // Stage 4: Auto-configure ADB USB Tunnel if online Android device present
      if (hits.length === 0 && await trySetupAdbTunnel()) {
        const adbHit = await probeCompanionHost("127.0.0.1:18953", 350);
        if (adbHit) recordHit(adbHit, "adb", "usb");
      }

      const first = hits[0] || null;
      return { found: first?.host || null, ping: first?.ping, stage: first?.stage, hits, candidates };
    };

    const getCurrentHubBinding = () => {
      const lanPort = activeLanPort();
      if (!lanPort || lanPort <= 0) return { hubLanPort: 0, hubOrigin: "" };
      const urls = computeCandidateUrls(lanPort);
      const firstInfo = urls[0] ? parseHubUrlInfo(urls[0]) : { origin: "" };
      return {
        hubLanPort: lanPort,
        hubOrigin: firstInfo.origin || `http://127.0.0.1:${lanPort}`,
      };
    };

    const isPhoneBoundToOtherLocalHub = async (pingRes, storedDev) => {
      const myLanPort = activeLanPort();
      if (!myLanPort || myLanPort <= 0) return { boundToOther: false };
      const bound = extractPingBoundHub(pingRes);
      if (!bound.explicitlyOffline && bound.port > 0 && bound.port !== myLanPort) {
        if (!bound.hostname || isLocalHostOrLanIp(bound.hostname)) {
          return {
            boundToOther: true,
            otherPort: bound.port,
            otherOrigin: bound.origin,
            source: "ping",
          };
        }
      }
      const recordedPort = Number(storedDev?.hubLanPort || 0);
      if (!bound.explicitlyOffline && recordedPort > 0 && recordedPort !== myLanPort) {
        if (await probeLocalWorkbenchPort(recordedPort, 250)) {
          return {
            boundToOther: true,
            otherPort: recordedPort,
            otherOrigin: typeof storedDev?.hubOrigin === "string" ? storedDev.hubOrigin : "",
            source: "ledger-alive",
          };
        }
      }
      return { boundToOther: false };
    };

    const updateDeviceFromCompanion = (normalizedHost, pingRes = {}, opts = {}) => {
      lastPollMs = Date.now();
      virtualDisplayReady = Boolean(pingRes.virtualDisplayReady ?? virtualDisplayReady);
      const guardRaw = typeof pingRes.guardState === "string" ? pingRes.guardState.trim() : "";
      const guardState =
        guardRaw === "normal" || guardRaw === "captcha_or_login" || guardRaw === "payment_blocked"
          ? guardRaw
          : (device.guardState || "normal");
      const incomingManifest = pingRes.manifest && typeof pingRes.manifest === "object"
        ? normalizeCompanionManifest(pingRes.manifest)
        : hasTopLevelManifestKeys(pingRes)
          ? normalizeCompanionManifest(pingRes)
          : null;
      const nextManifest = incomingManifest || device.manifest || null;
      const caps = Array.isArray(pingRes.capabilities)
        ? pingRes.capabilities.filter((c) => typeof c === "string" && c.trim().length > 0)
        : device.capabilities || (nextManifest?.ops?.length ? [...nextManifest.ops] : undefined);
      const nextDeviceName = typeof pingRes.deviceName === "string" && pingRes.deviceName.trim()
        ? pingRes.deviceName.trim()
        : (nextManifest?.name || device.deviceName || "");
      const nextDeviceId = typeof pingRes.deviceId === "string" && pingRes.deviceId.trim()
        ? pingRes.deviceId.trim()
        : (device.deviceId || companionStore.getActiveDevice()?.deviceId || "mobile-companion");
      const transportSlot = opts.transport || classifyEndpointSlot(normalizedHost, "", knownHotspotGatewayIps);
      if (normalizedHost && normalizedHost === activePhoneHost) {
        activePhoneTransport = transportSlot;
      }
      const seenIso = new Date(lastPollMs).toISOString();
      device = {
        ...device,
        online: true,
        deviceId: nextDeviceId,
        ...(nextDeviceName ? { deviceName: nextDeviceName } : {}),
        ...(caps ? { capabilities: caps } : {}),
        ...(nextManifest ? { manifest: nextManifest } : {}),
        guardState,
        transport: "outbound-8953",
        companionUrl: `http://${normalizedHost}`,
        paired: outboundPaired,
        lastSeenAt: seenIso,
      };
      if (opts.persist !== false && (outboundPaired || opts.paired === true)) {
        const hubBinding = opts.claimHub === true ? getCurrentHubBinding() : {};
        companionStore.upsertDevice({
          deviceId: nextDeviceId,
          deviceName: nextDeviceName,
          paired: true,
          lastSeenAt: seenIso,
          ...hubBinding,
          endpoint: normalizedHost,
          transportHint: transportSlot,
          hotspotIps: knownHotspotGatewayIps,
          setActive: true,
        });
      }
    };

    const scheduleNextOutboundTick = (delayMs) => {
      if (disableOutboundLoop || disposed || chassis.signal.aborted) return;
      if (outboundTimer) {
        clearTimeout(outboundTimer);
        outboundTimer = null;
      }
      outboundTimer = setTimeout(() => {
        outboundTimer = null;
        void runOutboundTick();
      }, delayMs);
      outboundTimer.unref?.();
    };

    const activatePairedCompanion = async (normalizedHost, pingRes = {}, opts = {}) => {
      const snap = cfgReader.snapshot();
      activePhoneHost = normalizedHost;
      activePhoneTransport = opts.transport || classifyEndpointSlot(normalizedHost, "", knownHotspotGatewayIps);
      outboundPaired = true;
      consecutiveTransportFailures = 0;
      lastOutboundError = "";
      const pingManifest = pingRes.manifest && typeof pingRes.manifest === "object"
        ? normalizeCompanionManifest(pingRes.manifest)
        : hasTopLevelManifestKeys(pingRes)
          ? normalizeCompanionManifest(pingRes)
          : null;
      const fetchedManifest = pingManifest ? null : await fetchCompanionManifest(normalizedHost, snap.token, 1100);
      updateDeviceFromCompanion(
        normalizedHost,
        fetchedManifest ? { ...pingRes, manifest: fetchedManifest } : pingRes,
        { persist: true, paired: true, transport: activePhoneTransport, claimHub: opts.claimHub === true },
      );
      scheduleNextOutboundTick(50);
    };

    const pushUpdatedHubEndpointsToPairedPhone = async (normalizedHost, snap, opts = {}) => {
      const lanPort = activeLanPort();
      const hubUrls = computeCandidateUrls(lanPort);
      if (!snap.token || lanPort <= 0) return { ok: true };
      if (opts.manual !== true) {
        const conflict = await isPhoneBoundToOtherLocalHub(opts.pingRes, opts.storedDev);
        if (conflict.boundToOther) {
          return {
            ok: true,
            skippedOtherHub: true,
            otherPort: conflict.otherPort,
            source: conflict.source,
          };
        }
      }
      try {
        const bootstrapBundle = buildCompanionBootstrapBundle();
        const res = await requestCompanionJson(normalizedHost, "POST", "/companion/pair", {
          token: snap.token,
          body: {
            pairingCode: "",
            hubUrl: hubUrls[0] || "",
            hubUrls,
            lanPort,
            activePort: lanPort,
            hubToken: snap.token,
            desktopName: hostname(),
            pcDeviceId: companionStore.getPcDeviceId(),
            remoteWebUrl: bootstrapBundle.remoteWebUrl,
            bootstrapBundle,
          },
          timeoutMs: 2200,
        });
        const st = res?.[HTTP_STATUS_SYM] || 0;
        if (st === 401 || st === 403) return { ok: false, authRejected: true, status: st };
        return { ok: true };
      } catch {
        return { ok: true }; // best-effort refresh
      }
    };

    const connectAndPairPhone = async (rawHost, pairingCode = "", opts = {}) => {
      const normalizedHost = normalizeCompanionHost(rawHost, getCompanionPort());
      if (!normalizedHost) {
        return {
          ok: false,
          status: 400,
          error: "无效的手机伴侣地址，请输入合法的局域网 IP[:端口]（例如 192.168.x.x:8953）。",
        };
      }

      let pingRes;
      try {
        pingRes = await requestCompanionJson(normalizedHost, "GET", "/companion/ping", { timeoutMs: 2500 });
      } catch (err) {
        const msg = humanizeTransportError(err, normalizedHost);
        lastOutboundError = msg;
        return { ok: false, status: 502, error: `无法连接手机伴侣（${normalizedHost}）：${msg}` };
      }

      if (pingRes?.ok !== true) {
        const msg = typeof pingRes?.error === "string" ? pingRes.error : "手机伴侣健康检查未返回 ok: true";
        lastOutboundError = msg;
        return { ok: false, status: 502, error: `手机伴侣响应异常（${normalizedHost}）：${msg}` };
      }

      const snap = cfgReader.snapshot();
      const code = String(pairingCode ?? "").trim();
      if (snap.token || code || pingRes.paired !== true) {
        let pairRes;
        try {
          const lanPort = activeLanPort();
          const hubUrls = computeCandidateUrls(lanPort);
          const bootstrapBundle = buildCompanionBootstrapBundle();
          pairRes = await requestCompanionJson(normalizedHost, "POST", "/companion/pair", {
            token: snap.token,
            body: {
              pairingCode: code,
              hubUrl: hubUrls[0] || "",
              hubUrls,
              lanPort,
              activePort: lanPort,
              hubToken: snap.token,
              desktopName: hostname(),
              pcDeviceId: companionStore.getPcDeviceId(),
              remoteWebUrl: bootstrapBundle.remoteWebUrl,
              bootstrapBundle,
            },
            timeoutMs: 3000,
          });
        } catch (err) {
          const msg = humanizeTransportError(err, normalizedHost);
          lastOutboundError = msg;
          return { ok: false, status: 502, error: `手机配对请求失败（${normalizedHost}）：${msg}` };
        }
        const pairStatus = pairRes?.[HTTP_STATUS_SYM] || 0;
        const accepted = pairRes?.ok === true || (!code && pingRes.paired === true);
        if (!accepted) {
          const errStatus = pairStatus >= 400 && pairStatus < 500 ? pairStatus : 400;
          const msg = typeof pairRes?.error === "string" && pairRes.error.trim()
            ? pairRes.error.trim()
            : "配对码不正确或手机端拒绝了本次配对。";
          lastOutboundError = msg;
          return { ok: false, status: errStatus, error: msg };
        }
      }

      await activatePairedCompanion(normalizedHost, pingRes, { transport: opts.transport, claimHub: true });
      emitProgress(`已直连配对手机伴侣 ${device.manifest?.name || device.deviceName || normalizedHost}`, {
        deviceId: device.deviceId,
        companionUrl: `http://${normalizedHost}`,
      });
      return {
        ok: true,
        status: 200,
        host: normalizedHost,
        device: getPresence(),
        outbound: getOutboundState(),
        companionLinkState: computeCompanionLinkState(),
      };
    };

    const stopOutboundPairPoll = () => {
      if (outboundPairPollTimer) {
        clearTimeout(outboundPairPollTimer);
        outboundPairPollTimer = null;
      }
    };

    /** Direction A: PC initiates 1-tap approval request to phone -> polls GET /companion/pair/status up to 60s. */
    const initiateOutboundPairApproval = async ({ phoneHost, deviceId = "", deviceName = "", transport = "" }) => {
      const normalizedHost = normalizeCompanionHost(phoneHost, getCompanionPort());
      if (!normalizedHost) {
        return { ok: false, status: 400, error: "无效的手机伴侣地址。" };
      }
      const snap = cfgReader.snapshot();
      const lanPort = activeLanPort();
      const hubUrls = computeCandidateUrls(lanPort);
      const requestId = randomUUID();
      const verifyCode = String(randomInt(0, 10000)).padStart(4, "0");
      const pcDeviceId = companionStore.getPcDeviceId();
      const desktopName = hostname();

      let reqRes;
      try {
        const bootstrapBundle = buildCompanionBootstrapBundle();
        reqRes = await requestCompanionJson(normalizedHost, "POST", "/companion/pair/request", {
          body: {
            requestId,
            pcDeviceId,
            desktopName,
            verifyCode,
            hubUrl: hubUrls[0] || "",
            hubUrls,
            lanPort,
            hubToken: snap.token,
            remoteWebUrl: bootstrapBundle.remoteWebUrl,
            bootstrapBundle,
          },
          timeoutMs: 3000,
        });
      } catch (err) {
        const msg = humanizeTransportError(err, normalizedHost);
        return { ok: false, status: 502, error: `发送连接请求失败（${normalizedHost}）：${msg}` };
      }

      const httpStatus = reqRes?.[HTTP_STATUS_SYM] || 0;
      if (httpStatus === 404 || httpStatus === 405 || httpStatus === 501) {
        return {
          ok: false,
          status: 200,
          unsupported: true,
          fallbackToCode: true,
          error: "对方手机版本暂不支持弹窗一键允许，请改用下方备用 6 位配对码直连。",
        };
      }
      if (httpStatus >= 400 || reqRes?.ok === false) {
        return {
          ok: false,
          status: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 400,
          error: typeof reqRes?.error === "string" && reqRes.error.trim()
            ? reqRes.error.trim()
            : "手机端暂未接受本次连接请求。",
        };
      }

      stopOutboundPairPoll();
      const targetName = String(reqRes?.deviceName || deviceName || normalizedHost).trim();
      const targetDeviceId = String(reqRes?.deviceId || deviceId || "").trim();
      const now = Date.now();
      outboundPairRequest = {
        requestId,
        phoneHost: normalizedHost,
        deviceId: targetDeviceId,
        deviceName: targetName,
        verifyCode,
        transport: transport || classifyEndpointSlot(normalizedHost, "", knownHotspotGatewayIps),
        status: reqRes?.status === "approved" ? "approved" : "pending",
        createdAt: new Date(now).toISOString(),
        expiresAt: now + PAIR_REQUEST_TTL_MS,
      };

      const finishApproved = async (statusPayload = {}) => {
        stopOutboundPairPoll();
        const pingHit = await probeCompanionHost(normalizedHost, 2000);
        const mergedPing = {
          ...(pingHit?.ping || {}),
          ...(statusPayload.deviceId ? { deviceId: statusPayload.deviceId } : targetDeviceId ? { deviceId: targetDeviceId } : {}),
          ...(statusPayload.deviceName ? { deviceName: statusPayload.deviceName } : targetName ? { deviceName: targetName } : {}),
          paired: true,
        };
        await activatePairedCompanion(normalizedHost, mergedPing, { transport: outboundPairRequest?.transport, claimHub: true });
        if (outboundPairRequest && outboundPairRequest.requestId === requestId) {
          outboundPairRequest = {
            ...outboundPairRequest,
            deviceId: device.deviceId || targetDeviceId,
            deviceName: device.deviceName || targetName,
            status: "approved",
          };
        }
        emitProgress(`手机「${device.deviceName || targetName}」已允许连接，双向通道已激活`, {
          deviceId: device.deviceId,
          companionUrl: `http://${normalizedHost}`,
          requestId,
        });
      };

      if (reqRes?.status === "approved") {
        await finishApproved(reqRes);
        return {
          ok: true,
          status: 200,
          requestId,
          verifyCode,
          phoneHost: normalizedHost,
          deviceName: device.deviceName || targetName,
          pairStatus: "approved",
          device: getPresence(),
          outbound: getOutboundState(),
          companionLinkState: computeCompanionLinkState(),
        };
      }

      const pollOnce = async () => {
        if (disposed || chassis.signal.aborted) return;
        if (!outboundPairRequest || outboundPairRequest.requestId !== requestId || outboundPairRequest.status !== "pending") return;
        if (Date.now() > outboundPairRequest.expiresAt) {
          outboundPairRequest = { ...outboundPairRequest, status: "expired", error: "等待手机确认已超时（60 秒），请重新发起连接。" };
          emitProgress("手机连接请求已超时", { requestId, pairStatus: "expired" });
          return;
        }
        try {
          const stRes = await requestCompanionJson(
            normalizedHost,
            "GET",
            `/companion/pair/status?requestId=${encodeURIComponent(requestId)}`,
            { timeoutMs: 2500 },
          );
          const st = String(stRes?.status || "").trim().toLowerCase();
          if (st === "approved") {
            await finishApproved(stRes);
            return;
          }
          if (st === "rejected" || st === "denied") {
            stopOutboundPairPoll();
            outboundPairRequest = { ...outboundPairRequest, status: "rejected", error: "手机端已拒绝本次连接请求。" };
            emitProgress(`手机「${targetName}」拒绝了连接请求`, { requestId, pairStatus: "rejected" });
            return;
          }
          if (st === "expired") {
            stopOutboundPairPoll();
            outboundPairRequest = { ...outboundPairRequest, status: "expired", error: "连接请求已过期，请重试。" };
            emitProgress("手机连接请求已过期", { requestId, pairStatus: "expired" });
            return;
          }
        } catch { /* transient poll hiccup; continue until deadline */ }
        if (!disposed && !chassis.signal.aborted && outboundPairRequest?.requestId === requestId && outboundPairRequest.status === "pending") {
          outboundPairPollTimer = setTimeout(() => { void pollOnce(); }, 1000);
          outboundPairPollTimer.unref?.();
        }
      };

      outboundPairPollTimer = setTimeout(() => { void pollOnce(); }, 600);
      outboundPairPollTimer.unref?.();
      broadcastHubEvent("mobile.updated", {
        outboundPairRequest: getOutboundPairRequestPublic(),
        companionLinkState: computeCompanionLinkState(),
        at: new Date().toISOString(),
      });

      return {
        ok: true,
        status: 200,
        requestId,
        verifyCode,
        phoneHost: normalizedHost,
        deviceName: targetName,
        pairStatus: "pending",
        expiresInSec: Math.round(PAIR_REQUEST_TTL_MS / 1000),
        message: `已向手机「${targetName}」发送连接请求，请在手机弹窗核对数字 ${verifyCode} 后点「允许」…`,
      };
    };

    const invokeChassisRoute = async (route, method, url, body) => {
      const snap = cfgReader.snapshot();
      const { res, readResult } = buildMockRes();
      const req = {
        method,
        headers: {
          "content-type": "application/json",
          host: "127.0.0.1",
          ...(snap.token ? { authorization: `Bearer ${snap.token}` } : {}),
        },
        socket: { remoteAddress: "127.0.0.1" },
        connection: { remoteAddress: "127.0.0.1" },
        ...(method !== "GET" && method !== "HEAD" ? { body: body ?? {} } : {}),
      };
      await route.handler({ req, res, url });
      return readResult();
    };

    const executeRelayedPayload = async (rawPayload) => {
      const payload = rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload) ? rawPayload : {};
      let rawPath = typeof payload.path === "string" ? payload.path.trim() : "";
      if (rawPath.startsWith("/api/workbench-v2/")) {
        rawPath = rawPath.slice("/api/workbench-v2".length);
      } else if (rawPath === "/api/workbench-v2") {
        rawPath = "/";
      }

      const buildTargetUrl = (pathPart) => {
        const u = new URL(`http://127.0.0.1/api/workbench-v2${pathPart}`);
        if (payload.query && typeof payload.query === "object" && !Array.isArray(payload.query)) {
          for (const [k, v] of Object.entries(payload.query)) {
            if (v !== undefined && v !== null && String(v) !== "" && !u.searchParams.has(k)) {
              u.searchParams.set(k, String(v));
            }
          }
        }
        if (typeof payload.workspaceDir === "string" && payload.workspaceDir.trim() && !u.searchParams.has("workspaceDir")) {
          u.searchParams.set("workspaceDir", payload.workspaceDir.trim());
        }
        return u;
      };

      const resolveRoutesForUrl = (targetUrl) => {
        const wsParam = targetUrl?.searchParams?.get("workspaceDir")?.trim();
        if (wsParam) {
          const entry = hub.workspaces.get(normalizeWorkspaceKey(wsParam));
          if (entry?.chassis?.getRoutes) return entry.chassis.getRoutes();
        }
        return chassis.getRoutes?.() ?? [];
      };

      // 1) Normalize legacy bare /dialogue or { target, message } payload into /remote/dialogue
      const isBareDialogue = rawPath === "/dialogue" || rawPath.startsWith("/dialogue?")
        || (typeof payload.target === "string" && typeof payload.message === "string" && !rawPath);
      const effectivePath = isBareDialogue
        ? (rawPath.startsWith("/dialogue") ? `/remote${rawPath}` : "/remote/dialogue")
        : rawPath;

      // 2) Explicit workbench route (/remote/command, /remote/approve, /remote/mobile/artifact, /remote/dialogue, /remote/replies, /remote/state, etc.)
      if (effectivePath.startsWith("/")) {
        const targetUrl = buildTargetUrl(effectivePath);
        const suffix = targetUrl.pathname.slice("/api/workbench-v2".length);
        const routes = resolveRoutesForUrl(targetUrl);
        const route = matchChassisRoute(routes, suffix)
          || (suffix === "/remote/dialogue" ? matchChassisRoute(routes, "/dialogue") : null);
        if (route) {
          const bodyObj = payload.body && typeof payload.body === "object" && !Array.isArray(payload.body)
            ? payload.body
            : (() => {
                const copy = { ...payload };
                delete copy.path;
                delete copy.method;
                delete copy.query;
                if (isBareDialogue && !copy.actor) copy.actor = copy.senderId || "human:mobile";
                return copy;
              })();
          const isDialogueGet = suffix === "/remote/dialogue" && !(typeof bodyObj.message === "string" && bodyObj.message.trim());
          const defaultGet = suffix === "/state"
            || suffix === "/remote/state"
            || suffix === "/remote/ping"
            || suffix === "/remote/discover"
            || suffix === "/remote/guide"
            || suffix === "/remote/skill.md"
            || suffix === "/remote/replies"
            || isDialogueGet;
          const method = typeof payload.method === "string" && payload.method.trim()
            ? payload.method.trim().toUpperCase()
            : defaultGet ? "GET" : "POST";
          const res = await invokeChassisRoute(route, method, targetUrl, bodyObj);
          const ok = res.status < 400 && res.json?.ok !== false;
          const reply = typeof res.json?.reply === "string"
            ? res.json.reply
            : typeof res.json?.humanReason === "string"
              ? res.json.humanReason
              : typeof res.json?.message === "string"
                ? res.json.message
                : typeof res.json?.error === "string"
                  ? res.json.error
                  : ok ? "ok" : `HTTP ${res.status}`;
          const tier = typeof res.json?.effectiveTier === "string"
            ? res.json.effectiveTier
            : suffix === "/remote/dialogue"
              ? "dialogue"
              : "route";
          return { ok, status: res.status, reply, tier, data: res.json ?? res.text };
        }
        if (suffix.startsWith("/remote/") || suffix === "/sessions/recycle" || suffix === "/state") {
          return {
            ok: false,
            status: 404,
            reply: `未找到工作台路由：${suffix}`,
            tier: "route",
            data: { ok: false, error: `Unknown route: ${suffix}` },
          };
        }
      }

      // 3) Legacy remote command without path -> wb_remote
      const wbRemote = (chassis.getTools?.() ?? []).find((t) => t.name === "wb_remote");
      if (!wbRemote) return { ok: false, status: 404, reply: "wb_remote 工具当前未启用", tier: "remote", data: null };
      const text = payload.text || payload.command || payload.message;
      const normalizedArgs = {
        action: typeof payload.action === "string" && payload.action.trim() ? payload.action.trim() : (payload.questionId ? "resolve_question" : "command"),
        ...(text ? { text: String(text) } : {}),
        ...(payload.questionId !== undefined ? { questionId: payload.questionId } : {}),
        ...(payload.answer !== undefined ? { answer: payload.answer } : {}),
        channel: typeof payload.channel === "string" && payload.channel.trim() ? payload.channel.trim() : "mobile-companion",
        senderId: typeof payload.senderId === "string" && payload.senderId.trim() ? payload.senderId.trim() : "mobile",
      };
      try {
        const res = await wbRemote.execute(normalizedArgs, { actor: normalizedArgs.senderId, role: "coordinator", workspaceDir: env.workspaceDir });
        const ok = res?.ok !== false;
        const reply = typeof res?.reply === "string" ? res.reply : (typeof res?.message === "string" ? res.message : JSON.stringify(res ?? {}));
        const tier = typeof res?.effectiveTier === "string" ? res.effectiveTier : (typeof res?.mode === "string" ? res.mode : "remote");
        return { ok, status: ok ? 200 : 400, reply, tier, data: res };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, status: 500, reply: msg, tier: "error", data: { ok: false, error: msg } };
      }
    };

    const tryProbeStoredEndpoints = async (timeoutMs = 1000) => {
      const snap = cfgReader.snapshot();
      const activeDev = companionStore.getActiveDevice();
      if (!activeDev || !activeDev.paired) return null;
      const ordered = companionStore.listOrderedEndpoints(activeDev);
      for (const ep of ordered) {
        const hit = await probeCompanionHost(ep.host, timeoutMs);
        if (hit) {
          const hitId = typeof hit.ping?.deviceId === "string" ? hit.ping.deviceId.trim() : "";
          if (activeDev.deviceId !== "mobile-companion" && hitId && hitId !== activeDev.deviceId) {
            continue;
          }
          if (hit.ping?.paired === false) {
            companionStore.markPaired(activeDev.deviceId, false);
            outboundPaired = false;
            return null;
          }
          const conflict = await isPhoneBoundToOtherLocalHub(hit.ping, activeDev);
          if (conflict.boundToOther) {
            consecutiveTransportFailures = 0;
            return { ...hit, skippedOtherHub: true, otherPort: conflict.otherPort };
          }
          activePhoneHost = hit.host;
          activePhoneTransport = ep.transport;
          outboundPaired = Boolean(hit.ping.paired || snap.token);
          consecutiveTransportFailures = 0;
          lastOutboundError = "";
          updateDeviceFromCompanion(hit.host, hit.ping, { persist: true, paired: true, transport: ep.transport, claimHub: true });
          void pushUpdatedHubEndpointsToPairedPhone(hit.host, snap, { pingRes: hit.ping, storedDev: activeDev });
          return hit;
        }
        companionStore.invalidateEndpoint(activeDev.deviceId, ep.host);
      }
      return null;
    };

    const tryAutoHealCompanionHost = async (snap) => {
      if (disableLanDiscovery || disposed || chassis.signal.aborted) return false;
      const activeDev = companionStore.getActiveDevice();
      if (!activeDev || !activeDev.paired || consecutiveTransportFailures < 1) return false;
      const now = Date.now();
      if (now - lastAutoHealAtMs < 20_000) return false;
      lastAutoHealAtMs = now;

      const knownId = activeDev.deviceId && activeDev.deviceId !== "mobile-companion"
        ? activeDev.deviceId
        : (typeof device.deviceId === "string" && device.deviceId !== "mobile-companion" ? device.deviceId.trim() : "");

      const candidates = [];
      const lo = await probeLoopbackCompanions(350);
      if (lo) candidates.push(lo);
      if (candidates.length === 0) {
        const [mdnsHits, neighborHits, udpHits] = await Promise.all([
          discoverViaMdns(1200),
          discoverViaNeighborsAndGateways(1800),
          discoverViaUdp(800),
        ]);
        candidates.push(...mdnsHits, ...neighborHits, ...udpHits);
      }

      const match = candidates.find((hit) => {
        if (!hit?.ping) return false;
        const hitId = typeof hit.ping.deviceId === "string" ? hit.ping.deviceId.trim() : "";
        if (knownId && hitId && hitId !== knownId) return false;
        // Only auto-reconnect previously paired phones (never brute-force unpaired devices)
        return hit.ping.paired === true;
      });
      if (!match) return false;

      const conflict = await isPhoneBoundToOtherLocalHub(match.ping, activeDev);
      if (conflict.boundToOther) {
        consecutiveTransportFailures = 0;
        return false;
      }

      const pushRes = await pushUpdatedHubEndpointsToPairedPhone(match.host, snap, { pingRes: match.ping, storedDev: activeDev });
      if (pushRes.skippedOtherHub) return false;
      if (pushRes.authRejected) {
        companionStore.markPaired(activeDev.deviceId, false);
        outboundPaired = false;
        return false;
      }

      activePhoneHost = match.host;
      activePhoneTransport = match.transport || classifyEndpointSlot(match.host, "", knownHotspotGatewayIps);
      outboundPaired = true;
      consecutiveTransportFailures = 0;
      lastOutboundError = "";
      updateDeviceFromCompanion(match.host, match.ping, { persist: true, paired: true, transport: activePhoneTransport, claimHub: true });
      emitProgress(`自动重连手机伴侣 ${device.manifest?.name || device.deviceName || match.host}`, {
        deviceId: device.deviceId,
        companionUrl: `http://${match.host}`,
      });
      return true;
    };

    const runOutboundTick = async () => {
      if (outboundTickRunning || disableOutboundLoop || disposed || chassis.signal.aborted) return;
      outboundTickRunning = true;
      const snap = cfgReader.snapshot();
      try {
        const nicChanged = await checkNicChangeAndReload();
        if (nicChanged && !activePhoneHost) {
          lastAutoHealAtMs = 0;
        }

        const activeDev = companionStore.getActiveDevice();
        if (!activePhoneHost && activeDev?.paired) {
          const hit = await tryProbeStoredEndpoints(1200);
          if (!hit) {
            consecutiveTransportFailures += 1;
            await tryAutoHealCompanionHost(snap);
          }
        }

        if (activePhoneHost && !device.manifest) {
          const m = await fetchCompanionManifest(activePhoneHost, snap.token, 1100);
          if (m) {
            device = {
              ...device,
              manifest: m,
              ...(!device.capabilities && m.ops?.length ? { capabilities: [...m.ops] } : {}),
              ...(!device.deviceName && m.name ? { deviceName: m.name } : {}),
            };
          }
        }

        if (activePhoneHost && snap.token) {
          const outboxRes = await requestCompanionJson(activePhoneHost, "GET", "/companion/outbox", {
            token: snap.token,
            timeoutMs: 4000,
          });
          const status = outboxRes?.[HTTP_STATUS_SYM] || 0;
          if (status === 200) {
            consecutiveTransportFailures = 0;
            lastOutboundError = "";
            updateDeviceFromCompanion(activePhoneHost, outboxRes, { persist: false });
            const requests = Array.isArray(outboxRes?.requests) ? outboxRes.requests : [];
            for (const item of requests) {
              if (disposed || chassis.signal.aborted) break;
              const reqId = typeof item?.reqId === "string" ? item.reqId.trim() : "";
              if (!reqId || processedReqIds.has(reqId)) continue;
              if (processedReqIds.size >= OUTBOX_MAX_PROCESSED) {
                const oldest = processedReqIds.values().next().value;
                if (oldest !== undefined) processedReqIds.delete(oldest);
              }
              processedReqIds.add(reqId);

              const execRes = await executeRelayedPayload(item?.payload);
              try {
                await requestCompanionJson(activePhoneHost, "POST", "/companion/inbox", {
                  token: snap.token,
                  body: {
                    reqId,
                    ok: execRes.ok,
                    status: execRes.status,
                    reply: execRes.reply,
                    tier: execRes.tier,
                    data: execRes.data,
                  },
                  timeoutMs: 4000,
                });
                relayedCount += 1;
                try {
                  chassis.emit("mobile.updated", {
                    ...getPresence(),
                    outbound: getOutboundState(),
                    companionLinkState: computeCompanionLinkState(),
                    direction: "outbound",
                    actorRole: "coordinator",
                    op: execRes.tier || "relay",
                    ...(typeof item?.payload?.ticketId === "string" && item.payload.ticketId.trim()
                      ? { ticketId: item.payload.ticketId.trim() }
                      : {}),
                    at: new Date().toISOString(),
                  });
                } catch { /* ignore */ }
              } catch (err) {
                lastOutboundError = humanizeTransportError(err, activePhoneHost || getPrimaryStoredHost());
              }
            }
          } else {
            lastOutboundError = typeof outboxRes?.error === "string" ? outboxRes.error : `手机伴侣通道暂不可用（HTTP ${status}）`;
            if (status === 401 || status === 403) {
              outboundPaired = false;
              if (device.deviceId) companionStore.markPaired(device.deviceId, false);
            }
          }
        }
      } catch (err) {
        const failedHost = activePhoneHost || getPrimaryStoredHost();
        lastOutboundError = humanizeTransportError(err, failedHost);
        if (isTransportFailure(err)) {
          if (failedHost) companionStore.invalidateEndpoint(device.deviceId || "", failedHost);
          activePhoneHost = "";
          activePhoneTransport = "";
          consecutiveTransportFailures += 1;
          await tryAutoHealCompanionHost(snap);
        }
      } finally {
        outboundTickRunning = false;
        scheduleNextOutboundTick(activePhoneHost ? 1500 : 12_000);
      }
    };

    const saveAndRegisterArtifact = async ({
      imageJpegB64 = "",
      audioWavB64 = "",
      mediaBase64 = "",
      mimeType = "",
      html = "",
      label = "",
      ticketId = "",
      note = "",
      actor = "mobile-companion",
      notifyTicket = false,
    }) => {
      const rawImg = typeof imageJpegB64 === "string" ? imageJpegB64.trim() : "";
      const cleanImgB64 = rawImg.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, "").trim();
      const rawAudio = typeof audioWavB64 === "string" ? audioWavB64.trim() : "";
      const cleanAudioB64 = rawAudio.replace(/^data:audio\/[a-z0-9+.-]+;base64,/i, "").trim();
      const rawMedia = typeof mediaBase64 === "string" ? mediaBase64.trim() : "";
      const cleanMediaB64 = rawMedia.replace(/^data:[^;]+;base64,/i, "").trim();
      const normMime = typeof mimeType === "string" ? mimeType.trim().toLowerCase() : "";
      const rawHtml = typeof html === "string" ? html : "";
      if (!cleanImgB64 && !cleanAudioB64 && !cleanMediaB64 && !rawHtml.trim()) {
        throw new Error("需要提供 imageJpegB64、audioWavB64、mediaBase64 或 html 内容");
      }
      const assetId = `mob-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
      const previewDir = join(env.workspaceDir, ".workbench", "preview");
      mkdirSync(previewDir, { recursive: true });

      let imageFile;
      let imageFileName = "";
      let audioFile;
      let audioFileName = "";
      let mediaFile;
      let mediaFileName = "";
      const effectiveImgB64 = cleanImgB64 || (normMime.startsWith("image/") ? cleanMediaB64 : "");
      if (effectiveImgB64) {
        const imgBuf = Buffer.from(effectiveImgB64, "base64");
        if (imgBuf.length === 0) throw new Error("imageJpegB64 解码结果为空");
        const imgExt = normMime === "image/png" ? "png" : "jpg";
        imageFileName = `${assetId}.${imgExt}`;
        writeFileSync(join(previewDir, imageFileName), imgBuf);
        imageFile = `.workbench/preview/${imageFileName}`;
      }
      const effectiveAudioB64 = cleanAudioB64 || (!effectiveImgB64 && normMime.startsWith("audio/") ? cleanMediaB64 : "");
      if (effectiveAudioB64) {
        const audioBuf = Buffer.from(effectiveAudioB64, "base64");
        if (audioBuf.length === 0) throw new Error("audioWavB64 解码结果为空");
        const audioExt = normMime.includes("mp3") || normMime.includes("mpeg") ? "mp3" : normMime.includes("ogg") ? "ogg" : "wav";
        audioFileName = `${assetId}.${audioExt}`;
        writeFileSync(join(previewDir, audioFileName), audioBuf);
        audioFile = `.workbench/preview/${audioFileName}`;
      } else if (!effectiveImgB64 && cleanMediaB64) {
        const mediaBuf = Buffer.from(cleanMediaB64, "base64");
        if (mediaBuf.length === 0) throw new Error("mediaBase64 解码结果为空");
        mediaFileName = `${assetId}.bin`;
        writeFileSync(join(previewDir, mediaFileName), mediaBuf);
        mediaFile = `.workbench/preview/${mediaFileName}`;
      }

      const cleanTicketId = typeof ticketId === "string" ? ticketId.trim() : "";
      const displayLabel = (typeof label === "string" && label.trim())
        || (cleanTicketId ? `手机回传 (${cleanTicketId})` : (audioFile ? "手机语音回传" : "手机实拍产物"));
      const noteText = typeof note === "string" ? note.trim() : "";
      const htmlContent = rawHtml.trim()
        ? rawHtml
        : [
            "<!doctype html>",
            '<html lang="zh-CN">',
            '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
            `<title>${escapeHtmlText(displayLabel)}</title>`,
            "<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;padding:16px;box-sizing:border-box}img{max-width:100%;max-height:85vh;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.45)}audio{width:min(420px,100%);margin-top:12px}.meta{margin-top:12px;font-size:13px;opacity:.85}</style>",
            "</head>",
            "<body>",
            ...(imageFileName ? [`<img src="${imageFileName}" alt="${escapeHtmlText(displayLabel)}">`] : []),
            ...(audioFileName ? [`<audio controls src="${audioFileName}"></audio>`] : []),
            ...(mediaFileName ? [`<a href="${mediaFileName}" style="color:#38bdf8">下载媒体附件 (${mediaFileName})</a>`] : []),
            ...(noteText ? [`<div class="meta">${escapeHtmlText(noteText)}</div>`] : []),
            "</body></html>",
          ].join("\n");
      const entryFile = `.workbench/preview/${assetId}.html`;
      writeFileSync(join(previewDir, `${assetId}.html`), htmlContent, "utf8");

      const versionId = assetId;
      let previewRegistered = false;
      const wbPlan = (chassis.getTools?.() ?? []).find((t) => t.name === "wb_plan");
      if (wbPlan) {
        await wbPlan.execute(
          { action: "preview", op: "register", versionId, label: displayLabel, filePath: entryFile, entryFile },
          { actor: actor || "mobile-companion", role: "coordinator", workspaceDir: env.workspaceDir },
        );
        await wbPlan.execute(
          { action: "preview", op: "switch", versionId },
          { actor: actor || "mobile-companion", role: "coordinator", workspaceDir: env.workspaceDir },
        );
        previewRegistered = true;
      }

      if (notifyTicket && cleanTicketId) {
        const syncMsg = noteText
          ? `手机回传实拍/产物（${displayLabel}，预览：${entryFile}）：${noteText}`
          : `手机回传实拍/产物（${displayLabel}，预览：${entryFile}）`;
        const event = chassis.timeline.append({
          kind: "sync",
          topic: "mobile.artifact",
          actor: "mobile-companion",
          to: `@${cleanTicketId}`,
          summary: syncMsg,
          data: {
            ticketId: cleanTicketId,
            assetId,
            versionId,
            entryFile,
            ...(imageFile ? { imageFile } : {}),
            ...(audioFile ? { audioFile } : {}),
            ...(mediaFile ? { mediaFile } : {}),
            ...(normMime ? { mimeType: normMime } : {}),
            ...(noteText ? { note: noteText } : {}),
          },
        });
        chassis.emit("agent.sync", {
          ...event,
          actor: "mobile-companion",
          to: `@${cleanTicketId}`,
          ticketId: cleanTicketId,
          topic: "mobile.artifact",
          message: syncMsg,
        });
      }

      return {
        assetId,
        versionId,
        label: displayLabel,
        entryFile,
        ...(imageFile ? { imageFile } : {}),
        ...(audioFile ? { audioFile } : {}),
        ...(mediaFile ? { mediaFile } : {}),
        ...(normMime ? { mimeType: normMime } : {}),
        previewRegistered,
      };
    };

    chassis.registerRoute?.("/remote/ping", ({ req, res }) => handleRemotePing(req, res, {
      lanPort: activeLanPort(),
      lanListening: isEntryActiveInHub() && hub.listening,
      workspaceCount: hub.workspaces.size,
      checkPrivatePeer: true,
    }));

    const localArtifactIdem = new Map();
    const getArtifactCached = (key) => {
      const clean = typeof key === "string" ? key.trim() : "";
      if (!clean) return undefined;
      const scope = `artifact:${wsKey}`;
      const shared = globalThis[SHARED_IDEMPOTENCY_KEY];
      if (shared && typeof shared.get === "function") {
        const hit = shared.get(scope, clean);
        if (hit) return hit;
      }
      const localHit = localArtifactIdem.get(clean);
      if (!localHit) return undefined;
      if (Date.now() - localHit.at > ARTIFACT_IDEM_TTL_MS) {
        localArtifactIdem.delete(clean);
        return undefined;
      }
      localArtifactIdem.delete(clean);
      localArtifactIdem.set(clean, localHit);
      return localHit.value;
    };
    const rememberArtifactCached = (key, value) => {
      const clean = typeof key === "string" ? key.trim() : "";
      if (!clean) return;
      const scope = `artifact:${wsKey}`;
      const shared = globalThis[SHARED_IDEMPOTENCY_KEY];
      if (shared && typeof shared.set === "function") {
        try { shared.set(scope, clean, value); } catch { /* fallback below */ }
      }
      localArtifactIdem.delete(clean);
      if (localArtifactIdem.size >= ARTIFACT_IDEM_MAX) {
        const oldest = localArtifactIdem.keys().next().value;
        if (oldest !== undefined) localArtifactIdem.delete(oldest);
      }
      localArtifactIdem.set(clean, { at: Date.now(), value });
    };

    const processArtifactInThisWorkspace = async (body) => {
      const idKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
      if (idKey) {
        const cached = getArtifactCached(idKey);
        if (cached) return { status: 200, body: { ...cached, duplicate: true } };
      }
      const artifact = await saveAndRegisterArtifact({
        imageJpegB64: typeof body.imageJpegB64 === "string" ? body.imageJpegB64 : (typeof body.screenshotJpegB64 === "string" ? body.screenshotJpegB64 : ""),
        audioWavB64: typeof body.audioWavB64 === "string" ? body.audioWavB64 : "",
        mediaBase64: typeof body.mediaBase64 === "string" ? body.mediaBase64 : "",
        mimeType: typeof body.mimeType === "string" ? body.mimeType : "",
        html: typeof body.html === "string" ? body.html : "",
        label: typeof body.label === "string" ? body.label : "",
        ticketId: typeof body.ticketId === "string" ? body.ticketId : "",
        note: typeof body.note === "string" ? body.note : "",
        actor: "mobile-companion",
        notifyTicket: true,
      });
      lastPollMs = Date.now();
      last8952PollMs = lastPollMs;
      hubEntry.last8952PollAt = lastPollMs;
      device = { ...device, online: true, lastSeenAt: new Date(lastPollMs).toISOString() };
      emitProgress(`手机端回传实拍产物 (${artifact.label})`, {
        assetId: artifact.assetId,
        versionId: artifact.versionId,
        ...(typeof body.ticketId === "string" && body.ticketId.trim() ? { ticketId: body.ticketId.trim() } : {}),
      });

      let wakeFields = {};
      if (body.wakeCoordinator === true) {
        const rawWake = typeof body.wakeText === "string" ? body.wakeText.trim() : "";
        const noteText = typeof body.note === "string" ? body.note.trim() : "";
        const wakeMsg = rawWake
          ? (rawWake.includes(artifact.entryFile) ? rawWake : `${rawWake}\n（已上传至本工作区原型沙盘：${artifact.entryFile}，标签：${artifact.label}）`)
          : `手机回传图片「${artifact.label}」（已入本工作区原型沙盘：${artifact.entryFile}）${noteText ? `：${noteText}` : ""}，请查看并处理。`;
        const wakeActor = typeof body.actor === "string" && body.actor.trim() ? body.actor.trim() : "human:mobile";
        const routes = chassis.getRoutes?.() ?? [];
        const dlgRoute = matchChassisRoute(routes, "/dialogue") || matchChassisRoute(routes, "/remote/dialogue");
        if (dlgRoute) {
          try {
            const dlgRes = await invokeChassisRoute(
              dlgRoute,
              "POST",
              new URL("http://127.0.0.1/api/workbench-v2/dialogue"),
              {
                target: "@coordinator",
                message: wakeMsg,
                actor: wakeActor,
                ...(typeof body.ticketId === "string" && body.ticketId.trim() ? { ticketId: body.ticketId.trim() } : {}),
              },
            );
            const woken = dlgRes.status < 400 && dlgRes.json?.ok === true;
            wakeFields = {
              coordinatorWoken: woken,
              ...(typeof dlgRes.json?.sessionId === "string" && dlgRes.json.sessionId ? { coordinatorSessionId: dlgRes.json.sessionId } : {}),
              ...(!woken ? { wakeError: String(dlgRes.json?.error || dlgRes.json?.reply || "唤醒主控失败") } : {}),
            };
          } catch (err) {
            wakeFields = {
              coordinatorWoken: false,
              wakeError: err instanceof Error ? err.message : String(err),
            };
          }
        } else {
          wakeFields = {
            coordinatorWoken: false,
            wakeError: "当前工作区未启用会话编排对话路由，无法自动唤醒主控",
          };
        }
      }

      const payload = {
        ok: true,
        workspaceDir: env.workspaceDir,
        ...artifact,
        ...wakeFields,
      };
      if (idKey) rememberArtifactCached(idKey, payload);
      return { status: 200, body: payload };
    };
    hubEntry.processArtifact = processArtifactInThisWorkspace;

    const registerMobileRoute = (path, opts, handler) => {
      const { method: expected = "POST", allowOptions = true, auth = "token", parseBody = expected === "POST", maxBodyBytes, tooLarge413 = false, rateLimit = null } = opts || {};
      chassis.registerRoute?.(path, async ({ req, res, url }) => {
        const m = String(req?.method ?? "GET").toUpperCase();
        if (allowOptions && m === "OPTIONS") { res.statusCode = 204; res.end?.(); return; }
        if (m !== expected) {
          res.setHeader?.("allow", allowOptions ? `${expected}, OPTIONS` : expected);
          sendJson(res, 405, { ok: false, error: `仅支持 ${expected}` });
          return;
        }
        let netGate = null;
        if (auth === "token" || auth === "loopback") {
          const gate = checkAuth(req, auth === "loopback" ? { loopbackOnly: true } : undefined);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.message }); return; }
        } else if (auth === "private") {
          netGate = checkPrivatePeerNoProxy(req);
          if (!netGate.ok) { sendJson(res, netGate.status, { ok: false, error: netGate.message }); return; }
          if (rateLimit) {
            const rl = checkPairRateLimit(hub, rateLimit.bucket, netGate.peer, rateLimit.limit);
            if (!rl.allowed) {
              res.setHeader?.("retry-after", String(rl.retryAfterSec));
              sendJson(res, 429, { ok: false, error: `${rateLimit.msg}，请 ${rl.retryAfterSec} 秒后再试。` });
              return;
            }
          }
        }
        let body = {};
        if (parseBody) {
          try { body = maxBodyBytes ? await readJsonBody(req, maxBodyBytes) : await readJsonBody(req); } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            sendJson(res, tooLarge413 && msg.includes("上限") ? 413 : 400, { ok: false, error: msg });
            return;
          }
        }
        await handler({ req, res, url, body, netGate });
      });
    };

    registerMobileRoute("/remote/mobile/artifact", { maxBodyBytes: 12 * 1024 * 1024, tooLarge413: true }, async ({ res, url, body }) => {
      try {
        const explicitWs = (typeof body.workspaceDir === "string" && body.workspaceDir.trim())
          || (url?.searchParams?.get("workspaceDir")?.trim() || "");
        if (explicitWs) {
          const targetKey = normalizeWorkspaceKey(explicitWs);
          if (targetKey !== wsKey) {
            const targetEntry = hub.workspaces.get(targetKey);
            if (!targetEntry || typeof targetEntry.processArtifact !== "function") {
              sendJson(res, 404, { ok: false, error: `未找到目标工作区：${explicitWs}` });
              return;
            }
            const delegated = await targetEntry.processArtifact(body);
            sendJson(res, delegated.status, delegated.body);
            return;
          }
        }
        const out = await processArtifactInThisWorkspace(body);
        sendJson(res, out.status, out.body);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });

    registerMobileRoute("/remote/mobile/discover", {}, async ({ res, body }) => {
      const disc = await discoverCompanion({ quickOnly: false });
      const snap = cfgReader.snapshot();
      const explicitCode = typeof body.pairingCode === "string" ? body.pairingCode.trim() : "";
      const hits = Array.isArray(disc.hits) ? disc.hits : [];
      let pairError;
      let autoReconnectedHost = "";
      const manifestByHost = new Map();

      for (const hit of hits) {
        const hitId = typeof hit.ping?.deviceId === "string" ? hit.ping.deviceId.trim() : "";
        const storedById = hitId ? companionStore.getDevice(hitId) : null;
        const storedByHost = companionStore.findDeviceByHost(hit.host);
        const stored = storedById || storedByHost;
        const isKnownPaired = Boolean(stored?.paired && hit.ping?.paired === true);

        let m = (hit.ping?.manifest && typeof hit.ping.manifest === "object" ? normalizeCompanionManifest(hit.ping.manifest) : null)
          || (hasTopLevelManifestKeys(hit.ping) ? normalizeCompanionManifest(hit.ping) : null);

        if (isKnownPaired && !autoReconnectedHost) {
          // Silent reconnect for previously paired phones unless actively owned by another local workbench port
          const pushRes = await pushUpdatedHubEndpointsToPairedPhone(hit.host, snap, { pingRes: hit.ping, storedDev: stored });
          if (pushRes.skippedOtherHub) {
            // Do not hijack phone's serviceUrl from another active local workbench instance during passive scan
          } else if (pushRes.authRejected) {
            if (stored?.deviceId) companionStore.markPaired(stored.deviceId, false);
          } else {
            await activatePairedCompanion(hit.host, hit.ping, { transport: hit.transport, claimHub: true });
            autoReconnectedHost = hit.host;
            m = device.manifest || m;
          }
        } else if (explicitCode && hit.host === disc.found) {
          const pairRes = await connectAndPairPhone(hit.host, explicitCode, { transport: hit.transport });
          if (!pairRes.ok) pairError = pairRes.error;
          else {
            autoReconnectedHost = hit.host;
            m = device.manifest || m;
          }
        }
        // IMPORTANT: Never call /companion/pair without pairingCode for unpaired new phones (eliminates 403).
        if (!m && isKnownPaired) {
          m = await fetchCompanionManifest(hit.host, snap.token, 1100);
        }
        if (m) manifestByHost.set(hit.host, m);
      }

      const presence = getPresence();
      const devices = hits.map((hit) => {
        const hitId = typeof hit.ping?.deviceId === "string" ? hit.ping.deviceId.trim() : "";
        const stored = (hitId ? companionStore.getDevice(hitId) : null) || companionStore.findDeviceByHost(hit.host);
        const isPaired = Boolean(autoReconnectedHost === hit.host || (stored?.paired && hit.ping?.paired === true));
        const m = manifestByHost.get(hit.host);
        const name = String(m?.name || hit.ping?.deviceName || stored?.deviceName || hit.host);
        return {
          host: hit.host,
          name,
          deviceName: name,
          ...(hitId ? { deviceId: hitId } : {}),
          paired: isPaired,
          requiresApproval: !isPaired,
          transport: hit.transport || classifyEndpointSlot(hit.host, "", knownHotspotGatewayIps),
          stage: hit.stage,
          ...(m ? { manifest: m, ...(m.summary ? { summary: m.summary } : {}) } : {}),
        };
      });

      const firstDev = devices[0];
      const msg = disc.found
        ? (pairError
            ? `发现手机 ${disc.found}（${pairError}）`
            : autoReconnectedHost
              ? `已自动重连已配对手机「${firstDev?.name || autoReconnectedHost}」`
              : `发现未配对手机「${firstDev?.name || disc.found}」（${disc.found}），请点击「🔗 请求连接（手机弹窗允许）」或使用备用 6 位配对码`)
        : "未在局域网或热点中发现开启伴侣服务的手机";

      sendJson(res, 200, {
        ok: true,
        found: disc.found,
        phoneHost: disc.found || "",
        ...(disc.stage ? { stage: disc.stage } : {}),
        ...(pairError ? { pairError } : {}),
        autoConnected: Boolean(autoReconnectedHost),
        message: msg,
        devices,
        device: presence,
        outbound: getOutboundState(),
        companionLinkState: computeCompanionLinkState(),
        candidates: disc.candidates,
      });
    });

    registerMobileRoute("/remote/mobile/pair", {}, async ({ res, body }) => {
      const rawPhoneHost = typeof body.phoneHost === "string" ? body.phoneHost.trim() : "";
      const pairingCode = typeof body.pairingCode === "string" ? body.pairingCode.trim() : "";

      let targetHost = rawPhoneHost;
      if (!targetHost) {
        const disc = await discoverCompanion({ quickOnly: false });
        if (!disc.found) {
          sendJson(res, 404, {
            ok: false,
            error: "局域网或热点中未发现开启无线移动伴侣的手机，请确认手机与电脑处于同一 Wi-Fi 或手机热点后重试，或手动输入手机端显示的局域网地址。",
            candidates: disc.candidates,
          });
          return;
        }
        targetHost = disc.found;
      }

      const pairRes = await connectAndPairPhone(targetHost, pairingCode);
      if (!pairRes.ok) {
        sendJson(res, pairRes.status || 400, { ok: false, error: pairRes.error });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        device: pairRes.device,
        outbound: pairRes.outbound,
        companionLinkState: pairRes.companionLinkState,
        bootstrapBundle: buildCompanionBootstrapBundle(),
      });
    });

    // Direction A: PC initiates 1-tap approval request -> phone popup allow
    registerMobileRoute("/remote/mobile/pair/initiate", {}, async ({ res, body }) => {
      const out = await initiateOutboundPairApproval({
        phoneHost: typeof body.phoneHost === "string" ? body.phoneHost.trim() : "",
        deviceId: typeof body.deviceId === "string" ? body.deviceId.trim() : "",
        deviceName: typeof body.deviceName === "string" ? body.deviceName.trim() : "",
        transport: typeof body.transport === "string" ? body.transport.trim() : "",
      });
      sendJson(res, out.status || (out.ok ? 200 : 400), out);
    });

    registerMobileRoute("/remote/mobile/pair/initiate/status", { method: "GET", allowOptions: false, parseBody: false }, ({ res, url }) => {
      const reqId = url?.searchParams?.get("requestId")?.trim() || "";
      const cur = getOutboundPairRequestPublic();
      if (!cur || (reqId && cur.requestId !== reqId)) {
        sendJson(res, 404, { ok: false, status: "not_found", error: "未找到对应的配对请求" });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        ...cur,
        companionLinkState: computeCompanionLinkState(),
      });
    });

    // Direction B: Phone initiates connection -> PC renders on-demand Tier-2 strip + panel card
    registerMobileRoute("/remote/mobile/pair/request", {
      auth: "private",
      maxBodyBytes: 64 * 1024,
      rateLimit: { bucket: "pair_request", limit: PAIR_REQ_RATE_LIMIT_PER_MIN, msg: "配对请求过于频繁" },
    }, ({ res, body, netGate }) => {
      const requestId = typeof body.requestId === "string" && body.requestId.trim() ? body.requestId.trim() : "";
      const deviceId = typeof body.deviceId === "string" && body.deviceId.trim() ? body.deviceId.trim() : "";
      if (!requestId || !deviceId) {
        sendJson(res, 400, { ok: false, error: "缺少必填字段 requestId 或 deviceId。" });
        return;
      }
      const deviceName = typeof body.deviceName === "string" && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 64)
        : deviceId;
      const rawCode = typeof body.verifyCode === "string" ? body.verifyCode.trim() : "";
      const verifyCode = rawCode || String(randomInt(0, 10000)).padStart(4, "0");
      const rawPort = Number(body.companionPort);
      const companionPort = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : DEFAULT_COMPANION_PORT;
      const companionUrls = Array.isArray(body.companionUrls)
        ? body.companionUrls
            .map((u) => normalizeCompanionHost(u, companionPort))
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const peerEndpoint = netGate.peer && !netGate.peer.startsWith("127.")
        ? normalizeCompanionHost(`${netGate.peer}:${companionPort}`, companionPort)
        : "";
      if (peerEndpoint && !companionUrls.includes(peerEndpoint)) {
        companionUrls.unshift(peerEndpoint);
      }

      pruneInboundPairRequests(hub);
      // Replace any earlier pending request from the same deviceId so retries don't exhaust queue slots
      for (const [oldId, oldItem] of hub.inboundPairRequests.entries()) {
        if (oldItem.status === "pending" && oldItem.deviceId === deviceId && oldId !== requestId) {
          hub.inboundPairRequests.delete(oldId);
        }
      }
      const pendingCount = [...hub.inboundPairRequests.values()].filter((x) => x.status === "pending").length;
      if (pendingCount >= PAIR_REQ_MAX_PENDING && !hub.inboundPairRequests.has(requestId)) {
        sendJson(res, 429, { ok: false, error: "当前电脑端待确认的连接请求已达上限（3 条），请稍后再试。" });
        return;
      }

      const now = Date.now();
      const record = {
        requestId,
        deviceId,
        deviceName,
        verifyCode,
        companionPort,
        companionUrls,
        peerIp: netGate.peer,
        status: "pending",
        createdAt: new Date(now).toISOString(),
        expiresAt: now + PAIR_REQUEST_TTL_MS,
      };
      hub.inboundPairRequests.set(requestId, record);

      broadcastHubEvent("mobile.pair_request", {
        event: "mobile.pair_request",
        requestId,
        deviceId,
        deviceName,
        verifyCode,
        expiresAt: new Date(record.expiresAt).toISOString(),
        at: record.createdAt,
      });
      broadcastHubEvent("mobile.updated", {
        pendingPairRequests: listPendingPairRequestsPublic(),
        at: record.createdAt,
      });

      sendJson(res, 200, {
        ok: true,
        status: "pending",
        requestId,
        verifyCode,
        desktopName: hostname(),
        expiresInSec: Math.round(PAIR_REQUEST_TTL_MS / 1000),
      });
    });

    registerMobileRoute("/remote/mobile/pair/decide", { auth: "loopback" }, ({ res, body }) => {
      const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
      const rawDecision = typeof body.decision === "string" ? body.decision.trim().toLowerCase() : "";
      const decision = rawDecision === "approved" || rawDecision === "allow" || body.allow === true
        ? "approved"
        : (rawDecision === "rejected" || rawDecision === "reject" || rawDecision === "deny" || body.allow === false)
          ? "rejected"
          : "";
      if (!requestId || !decision) {
        sendJson(res, 400, { ok: false, error: "需要提供 requestId 与 decision（approved 或 rejected）。" });
        return;
      }

      pruneInboundPairRequests(hub);
      const item = hub.inboundPairRequests.get(requestId);
      if (!item || item.status !== "pending") {
        sendJson(res, 404, { ok: false, error: "该连接请求不存在、已过期或已处理。" });
        return;
      }

      item.status = decision;
      item.decidedAt = new Date().toISOString();
      item.expiresAt = Date.now() + PAIR_REQUEST_TTL_MS;

      if (decision === "approved") {
        const nowIso = new Date().toISOString();
        companionStore.upsertDevice({
          deviceId: item.deviceId,
          deviceName: item.deviceName,
          paired: true,
          lastSeenAt: nowIso,
          ...getCurrentHubBinding(),
          endpoints: item.companionUrls,
          hotspotIps: knownHotspotGatewayIps,
          setActive: true,
        });
        device = {
          ...device,
          deviceId: item.deviceId,
          deviceName: item.deviceName,
          paired: true,
          lastSeenAt: nowIso,
        };
        emitProgress(`已允许手机「${item.deviceName}」连接（核对码 ${item.verifyCode}）`, {
          requestId,
          deviceId: item.deviceId,
          decision: "approved",
        });
        scheduleNextOutboundTick(150);
      } else {
        emitProgress(`已拒绝手机「${item.deviceName}」的连接请求`, {
          requestId,
          deviceId: item.deviceId,
          decision: "rejected",
        });
      }

      broadcastHubEvent("mobile.updated", {
        pendingPairRequests: listPendingPairRequestsPublic(),
        companionLinkState: computeCompanionLinkState(),
        at: new Date().toISOString(),
      });

      sendJson(res, 200, {
        ok: true,
        requestId,
        decision,
        deviceId: item.deviceId,
        deviceName: item.deviceName,
        companionLinkState: computeCompanionLinkState(),
        ...(decision === "approved" ? { bootstrapBundle: buildCompanionBootstrapBundle() } : {}),
      });
    });

    registerMobileRoute("/remote/mobile/pair/status", { method: "GET", auth: "private", parseBody: false }, ({ res, url }) => {
      const requestId = url?.searchParams?.get("requestId")?.trim() || "";
      if (!requestId) {
        sendJson(res, 400, { ok: false, error: "缺少 requestId 查询参数。" });
        return;
      }

      pruneInboundPairRequests(hub);
      const item = hub.inboundPairRequests.get(requestId);
      if (!item) {
        sendJson(res, 404, { ok: false, status: "expired", error: "连接请求已过期、不存在或已被消费。" });
        return;
      }
      if (item.status === "pending") {
        sendJson(res, 200, {
          ok: true,
          status: "pending",
          verifyCode: item.verifyCode,
          desktopName: hostname(),
        });
        return;
      }
      if (item.status === "rejected") {
        hub.inboundPairRequests.delete(requestId);
        sendJson(res, 200, {
          ok: true,
          status: "rejected",
          desktopName: hostname(),
        });
        return;
      }

      // Approved: return credentials ONCE and immediately destroy requestId to prevent replay
      hub.inboundPairRequests.delete(requestId);
      const snap = cfgReader.snapshot();
      const lanPort = activeLanPort();
      const hubUrls = computeCandidateUrls(lanPort);
      const bootstrapBundle = buildCompanionBootstrapBundle();
      sendJson(res, 200, {
        ok: true,
        status: "approved",
        hubToken: snap.token,
        hubUrl: hubUrls[0] || "",
        hubUrls,
        lanPort,
        desktopName: hostname(),
        remoteWebUrl: bootstrapBundle.remoteWebUrl,
        bootstrapBundle,
      });
    });

    // Symmetric 6-digit timed pairing code (PC generates, phone submits within 5 min / max 5 failures)
    registerMobileRoute("/remote/mobile/pair/code/generate", { auth: "loopback", parseBody: false }, ({ res }) => {
      const pass = ensurePrecomputedPairCode(hub, { forceNew: true, stateFilePath: pairCodeFilePath });
      broadcastHubEvent("mobile.updated", {
        hasActivePairingCode: true,
        pairingCodeExpiresAt: pass.expiresAt,
        at: new Date().toISOString(),
      });
      sendJson(res, 200, {
        ok: true,
        pairingCode: pass.code,
        precomputedPairCode: pass.code,
        expiresInSec: Math.round(PAIR_CODE_TTL_MS / 1000),
        expiresAt: pass.expiresAt,
        precomputedExpiresAt: pass.expiresAt,
        maxAttempts: PAIR_CODE_MAX_ATTEMPTS,
      });
    });

    registerMobileRoute("/remote/mobile/pair/code", {
      auth: "private",
      maxBodyBytes: 64 * 1024,
      rateLimit: { bucket: "pair_code", limit: PAIR_CODE_RATE_LIMIT_PER_MIN, msg: "配对码尝试过于频繁" },
    }, ({ res, body, netGate }) => {
      const submitted = typeof body.pairingCode === "string" ? body.pairingCode.trim() : "";
      const deviceId = typeof body.deviceId === "string" && body.deviceId.trim() ? body.deviceId.trim() : "";
      if (!submitted || !deviceId) {
        sendJson(res, 400, { ok: false, error: "缺少必填字段 pairingCode 或 deviceId。" });
        return;
      }
      const sess = getActivePairingCodeSession(hub, pairCodeFilePath);
      if (!sess) {
        sendJson(res, 403, { ok: false, error: "电脑端未生成 6 位配对码或配对码已过期，请在电脑端「📱 手机遥控」重新生成。" });
        return;
      }
      const a = Buffer.from(submitted, "utf8");
      const b = Buffer.from(sess.code, "utf8");
      const matched = a.length === b.length && timingSafeEqual(a, b);
      if (!matched) {
        sess.failedAttempts += 1;
        if (sess.failedAttempts >= sess.maxAttempts) {
          clearSharedPairCodeSession(hub, sess.code, pairCodeFilePath);
          broadcastHubEvent("mobile.updated", { hasActivePairingCode: false, at: new Date().toISOString() });
          sendJson(res, 403, {
            ok: false,
            invalidated: true,
            remainingAttempts: 0,
            error: "配对码连续输错 5 次已立即作废，请在电脑端重新生成新配对码。",
          });
          return;
        }
        setSharedPairCodeSession(hub, sess, pairCodeFilePath);
        const rem = sess.maxAttempts - sess.failedAttempts;
        sendJson(res, 403, {
          ok: false,
          remainingAttempts: rem,
          error: `配对码不正确（剩余 ${rem} 次机会）。`,
        });
        return;
      }

      // Success: consume matched code immediately so it cannot be reused, then precompute next fresh code for bundle
      const consumedCode = sess.code;
      clearSharedPairCodeSession(hub, consumedCode, pairCodeFilePath);
      const deviceName = typeof body.deviceName === "string" && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 64)
        : deviceId;
      const rawPort = Number(body.companionPort);
      const companionPort = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : DEFAULT_COMPANION_PORT;
      const companionUrls = Array.isArray(body.companionUrls)
        ? body.companionUrls.map((u) => normalizeCompanionHost(u, companionPort)).filter(Boolean).slice(0, 8)
        : [];
      const peerEndpoint = netGate.peer && !netGate.peer.startsWith("127.")
        ? normalizeCompanionHost(`${netGate.peer}:${companionPort}`, companionPort)
        : "";
      if (peerEndpoint && !companionUrls.includes(peerEndpoint)) companionUrls.unshift(peerEndpoint);

      const nowIso = new Date().toISOString();
      companionStore.upsertDevice({
        deviceId,
        deviceName,
        paired: true,
        lastSeenAt: nowIso,
        ...getCurrentHubBinding(),
        endpoints: companionUrls,
        hotspotIps: knownHotspotGatewayIps,
        setActive: true,
      });
      device = {
        ...device,
        deviceId,
        deviceName,
        paired: true,
        lastSeenAt: nowIso,
      };
      const bootstrapBundle = buildCompanionBootstrapBundle({ excludeCode: consumedCode });
      emitProgress(`手机「${deviceName}」通过 6 位限时配对码配对成功`, { deviceId, method: "pair_code" });
      broadcastHubEvent("mobile.updated", {
        hasActivePairingCode: true,
        companionLinkState: computeCompanionLinkState(),
        at: nowIso,
      });
      scheduleNextOutboundTick(150);

      const snap = cfgReader.snapshot();
      const lanPort = activeLanPort();
      const hubUrls = computeCandidateUrls(lanPort);
      sendJson(res, 200, {
        ok: true,
        hubToken: snap.token,
        hubUrl: hubUrls[0] || "",
        hubUrls,
        lanPort,
        desktopName: hostname(),
        remoteWebUrl: bootstrapBundle.remoteWebUrl,
        bootstrapBundle,
      });
    });

    registerMobileRoute("/remote/mobile/poll", { allowOptions: false }, async ({ req, res, body }) => {
      const incomingManifest = body.manifest && typeof body.manifest === "object"
        ? normalizeCompanionManifest(body.manifest)
        : null;
      const nextManifest = incomingManifest || device.manifest || null;
      const deviceId = typeof body.deviceId === "string" && body.deviceId.trim() ? body.deviceId.trim() : device.deviceId || "mobile-companion";
      const deviceName = typeof body.deviceName === "string" && body.deviceName.trim()
        ? body.deviceName.trim()
        : (device.deviceName || nextManifest?.name);
      const caps = Array.isArray(body.capabilities)
        ? body.capabilities.filter((c) => typeof c === "string" && c.trim().length > 0)
        : device.capabilities || (nextManifest?.ops?.length ? [...nextManifest.ops] : undefined);
      const wasOnline = getPresence().online;
      lastPollMs = Date.now();
      last8952PollMs = lastPollMs;
      hubEntry.last8952PollAt = lastPollMs;
      const pollGuardRaw = typeof body.guardState === "string" ? body.guardState.trim() : "";
      const nextGuardState =
        pollGuardRaw === "normal" || pollGuardRaw === "captcha_or_login" || pollGuardRaw === "payment_blocked"
          ? pollGuardRaw
          : (device.guardState || "normal");
      device = {
        ...device,
        online: true,
        deviceId,
        ...(deviceName ? { deviceName } : {}),
        ...(caps ? { capabilities: caps } : {}),
        ...(nextManifest ? { manifest: nextManifest } : {}),
        guardState: nextGuardState,
        lastSeenAt: new Date(lastPollMs).toISOString(),
      };
      const pollHub = getCurrentHubBinding();
      if (pollHub.hubLanPort > 0) {
        const storedPollDev = companionStore.getDevice(deviceId);
        if (storedPollDev && storedPollDev.paired && storedPollDev.hubLanPort !== pollHub.hubLanPort) {
          companionStore.upsertDevice({
            deviceId,
            deviceName: deviceName || storedPollDev.deviceName,
            paired: true,
            lastSeenAt: device.lastSeenAt,
            ...pollHub,
            setActive: true,
          });
        }
      }
      if (!wasOnline) emitProgress(`手机伴侣 ${nextManifest?.name || deviceName || deviceId} 已上线就绪`, { deviceId });

      const immediate = queue.shift();
      if (immediate) { sendJson(res, 200, { ok: true, contractVersion: 2, action: immediate, serverTime: new Date().toISOString() }); return; }
      const rawWait = typeof body.waitMs === "number" ? body.waitMs : Number(body.waitMs ?? 0);
      const waitMs = Number.isFinite(rawWait) ? Math.min(25_000, Math.max(0, Math.floor(rawWait))) : 0;
      if (waitMs <= 0) { sendJson(res, 200, { ok: true, contractVersion: 2, action: null, serverTime: new Date().toISOString() }); return; }

      if (pollWaiter) { clearTimeout(pollWaiter.timer); pollWaiter.resolve(null); pollWaiter = null; }
      const action = await new Promise((resolve) => {
        const finish = (act) => {
          clearTimeout(timer);
          req.off?.("close", onClose);
          chassis.signal.removeEventListener("abort", onClose);
          if (pollWaiter?.resolve === finish) pollWaiter = null;
          resolve(act);
        };
        const onClose = () => finish(null);
        const timer = setTimeout(() => finish(null), waitMs);
        timer.unref?.();
        pollWaiter = { resolve: finish, timer };
        req.on?.("close", onClose);
        chassis.signal.addEventListener("abort", onClose, { once: true });
      });
      sendJson(res, 200, { ok: true, contractVersion: 2, action, serverTime: new Date().toISOString() });
    });

    registerMobileRoute("/remote/mobile/result", { allowOptions: false, maxBodyBytes: 8 * 1024 * 1024, tooLarge413: true }, ({ res, body }) => {
      const actionId = typeof body.actionId === "string" ? body.actionId.trim() : "";
      if (!actionId) { sendJson(res, 400, { ok: false, error: "缺少 actionId" }); return; }
      const guardRaw = typeof body.guardState === "string" ? body.guardState.trim() : "";
      const guardState = guardRaw === "captcha_or_login" || guardRaw === "payment_blocked" ? guardRaw : "normal";
      lastPollMs = Date.now();
      last8952PollMs = lastPollMs;
      hubEntry.last8952PollAt = lastPollMs;
      device = { ...device, online: true, guardState, lastSeenAt: new Date(lastPollMs).toISOString() };
      emitProgress(`手机伴侣回传结果 (${actionId})`, { actionId, guardState });
      const waiter = inflight.get(actionId);
      if (waiter) {
        inflight.delete(actionId);
        clearTimeout(waiter.timer);
        waiter.resolve(body);
      }
      sendJson(res, 200, { ok: true, actionId, guardState });
    });

    const formatMobileStepText = (op, args = {}, appName = "") => {
      const appLabel = appName || String(args.app || args.appName || args.packageName || "").trim();
      const canonical = mapOpToMcpToolName(op);
      if (op === "delegate_errand") return `🏃 正在派发外勤轻骑${appLabel ? `（${appLabel}）` : ""}…`;
      if (canonical === "mobile_open") return `📱 正在后台打开 ${appLabel || "目标应用"}…`;
      if (canonical === "mobile_search") {
        const q = String(args.query || args.keyword || args.goal || "").trim().slice(0, 24);
        return `🔍 正在${appLabel ? `在 ${appLabel} 中` : ""}检索${q ? `「${q}」` : ""}…`;
      }
      if (canonical === "mobile_scroll_collect") {
        const q = String(args.query || args.keyword || args.goal || "").trim().slice(0, 24);
        return `📜 正在${appLabel ? `在 ${appLabel} 中` : ""}翻页采集${q ? `「${q}」` : ""}…`;
      }
      if (canonical === "mobile_act") return `👆 正在操作${appLabel || "手机副屏"}界面…`;
      if (canonical === "mobile_snapshot") return `📸 正在读取${appLabel || "手机副屏"}当前画面…`;
      if (canonical === "mobile_handoff") return "⏸️ 需要机主接管完成登录或验证码验证…";
      if (canonical === "mobile_close") return "🧹 已关闭手机副屏应用";
      return `📱 正在执行 ${op}…`;
    };

    const executeMobileOp = async (op, args = {}, callCtx = {}) => {
      const timeoutRaw = typeof args.timeoutMs === "number" ? args.timeoutMs : 25_000;
      const timeoutMs = Math.min(45_000, Math.max(500, Math.floor(timeoutRaw)));
      const ticketId = typeof args.ticketId === "string" && args.ticketId.trim() ? args.ticketId.trim() : undefined;
      const actorRole = (typeof callCtx?.roleId === "string" && callCtx.roleId.trim())
        || (typeof callCtx?.role === "string" && callCtx.role.trim())
        || "coordinator";
      const registerPreview = args.registerPreview === true;
      const previewLabel = typeof args.previewLabel === "string" ? args.previewLabel.trim() : "";
      const params = { ...args };
      delete params.op;
      delete params.timeoutMs;
      delete params.allowQueueOffline;
      delete params.registerPreview;
      delete params.previewLabel;
      if (registerPreview && params.includeScreenshot === undefined && params.screenshot === undefined) {
        params.includeScreenshot = true;
      }

      const canonicalTool = mapOpToMcpToolName(op);
      const explicitApp = String(args.app || args.appName || args.packageName || "").trim();
      const explicitPkg = String(args.packageName || "").trim();
      const nextActive = canonicalTool === "mobile_close"
        ? false
        : /^(?:mobile_open|mobile_search|mobile_scroll_collect|mobile_act|mobile_snapshot|mobile_handoff|mobile_recipe)$/i.test(canonicalTool)
          ? true
          : undefined;
      if (canonicalTool === "mobile_handoff") {
        handoffTriggeredInErrand = true;
        lastHandoffInfo = {
          packageName: explicitPkg,
          appName: explicitApp || currentAppName,
          guardState: "captcha_or_login",
          reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "需要人工接管登录或验证",
          at: new Date().toISOString(),
        };
      }
      emitMobileOpProgress({
        op,
        stepText: formatMobileStepText(op, args, explicitApp),
        appName: explicitApp,
        nextBackgroundActive: nextActive,
        callCtx,
      });

      const action = { actionId: `mob-${randomUUID().slice(0, 8)}`, op, params, createdAt: new Date().toISOString(), ...(ticketId ? { ticketId } : {}) };
      const snap = cfgReader.snapshot();

      if (!activePhoneHost) {
        await tryProbeStoredEndpoints(900);
      }

      const buildResult = async (res, extraTransport) => {
        const { screenshotJpegB64, imageJpegB64, _mcpImages, actionId: _aid, ok: resOk, ...rest } = res ?? {};
        const rawB64 = typeof screenshotJpegB64 === "string" && screenshotJpegB64.trim()
          ? screenshotJpegB64.trim()
          : typeof imageJpegB64 === "string" && imageJpegB64.trim()
            ? imageJpegB64.trim()
            : "";
        const guardState = typeof res?.guardState === "string" ? res.guardState : device.guardState;
        let handoffExtra = {};
        if (guardState === "captcha_or_login" || guardState === "payment_blocked" || canonicalTool === "mobile_handoff") {
          const resTarget = res?.handoffTarget && typeof res.handoffTarget === "object" && !Array.isArray(res.handoffTarget)
            ? res.handoffTarget
            : {};
          const pkg = String(resTarget.packageName || res?.packageName || (typeof res?.handoffPackage === "string" ? res.handoffPackage : "") || explicitPkg || "").trim();
          const appLabel = String(resTarget.appName || res?.appName || explicitApp || currentAppName || "").trim();
          const hReason = String(resTarget.reason || res?.reason || (typeof args.reason === "string" ? args.reason : "") || "触发登录、验证码或支付保护").trim();
          const hGuard = guardState === "payment_blocked" ? "payment_blocked" : "captcha_or_login";
          handoffTriggeredInErrand = true;
          lastHandoffInfo = { packageName: pkg, appName: appLabel, guardState: hGuard, reason: hReason };
          handoffExtra = { handoffTarget: lastHandoffInfo, handoffPackage: pkg };
        }
        const out = {
          ok: resOk !== false,
          actionId: action.actionId,
          op,
          guardState,
          ...(extraTransport ? { transport: extraTransport } : {}),
          ...rest,
          ...handoffExtra,
        };
        if (Array.isArray(_mcpImages) && _mcpImages.length > 0) {
          out.images = _mcpImages;
        } else if (rawB64) {
          out.images = [{ mimeType: "image/jpeg", base64: rawB64 }];
        }
        if (registerPreview && (rawB64 || (typeof res?.html === "string" && res.html.trim()))) {
          out.preview = await saveAndRegisterArtifact({
            imageJpegB64: rawB64,
            mimeType: Array.isArray(_mcpImages) && _mcpImages[0]?.mimeType ? _mcpImages[0].mimeType : "image/jpeg",
            html: typeof res?.html === "string" ? res.html : "",
            label: previewLabel || `手机截图 · ${op}`,
            ticketId: ticketId || "",
            note: typeof res?.note === "string" ? res.note : "",
            actor: callCtx?.actor || actorRole,
            notifyTicket: false,
          });
        }
        return out;
      };

      if (activePhoneHost) {
        const targetHost = activePhoneHost;
        emitProgress(`向手机副屏直连下发 ${op}`, {
          actionId: action.actionId,
          op,
          direction: "outbound",
          actorRole,
          transport: "outbound-8953",
          actor: callCtx?.actor,
          ...(ticketId ? { ticketId } : {}),
        });
        try {
          const mcpPathRaw = typeof device.manifest?.mcpPath === "string" ? device.manifest.mcpPath.trim() : "";
          const mcpPath = mcpPathRaw.startsWith("/") ? mcpPathRaw : "/mcp";
          let res = null;
          let usedTransport = "outbound-8953";

          // Prefer standard Streamable-HTTP POST /mcp (JSON-RPC 2.0 tools/call), fallback to legacy /companion/exec if unsupported.
          const mcpArgs = { ...params, ...(ticketId ? { ticketId } : {}) };
          const mcpRes = await requestCompanionJson(targetHost, "POST", mcpPath, {
            token: snap.token,
            body: {
              jsonrpc: "2.0",
              id: action.actionId,
              method: "tools/call",
              params: {
                name: canonicalTool,
                arguments: mcpArgs,
              },
            },
            timeoutMs,
          });
          const mcpStatus = mcpRes?.[HTTP_STATUS_SYM] || 0;
          const mcpUnsupported =
            mcpStatus === 404 ||
            mcpStatus === 405 ||
            mcpStatus === 501 ||
            mcpRes?.error?.code === -32601 ||
            (mcpRes?.jsonrpc !== "2.0" && mcpRes?.result === undefined && mcpRes?.error === undefined);

          if (!mcpUnsupported) {
            usedTransport = "outbound-mcp";
            if (mcpRes?.error && typeof mcpRes.error === "object") {
              res = {
                ok: false,
                error: typeof mcpRes.error.message === "string" ? mcpRes.error.message : "手机 MCP 工具调用失败",
              };
            } else {
              res = parseMcpToolResult(mcpRes);
            }
          } else {
            res = await requestCompanionJson(targetHost, "POST", "/companion/exec", {
              token: snap.token,
              body: {
                actionId: action.actionId,
                ...(ticketId ? { ticketId } : {}),
                op,
                ...(params.includeScreenshot === true ? { includeScreenshot: true } : {}),
                params,
              },
              timeoutMs,
            });
          }

          const guardRaw = typeof res?.guardState === "string" ? res.guardState.trim() : "";
          const guardState = guardRaw === "captcha_or_login" || guardRaw === "payment_blocked" ? guardRaw : "normal";
          lastOutboundError = "";
          updateDeviceFromCompanion(targetHost, { ...res, guardState });
          emitProgress(`手机伴侣直连回传结果 (${action.actionId})`, {
            actionId: action.actionId,
            op,
            actorRole,
            guardState,
            transport: usedTransport,
            ...(ticketId ? { ticketId } : {}),
          });
          return await buildResult({ ...res, guardState }, usedTransport);
        } catch (err) {
          const errMsg = humanizeTransportError(err, targetHost);
          lastOutboundError = errMsg;
          if (isTransportFailure(err)) {
            companionStore.invalidateEndpoint(device.deviceId || "", targetHost);
            activePhoneHost = "";
            activePhoneTransport = "";
          }
          const has8952Fallback = Boolean(pollWaiter)
            || (last8952PollMs > 0 && Date.now() - last8952PollMs < PRESENCE_TTL_MS);
          if (!has8952Fallback) {
            emitProgress(`❌ 手机伴侣直连执行 ${op} 失败：${errMsg}`, {
              actionId: action.actionId,
              op,
              ok: false,
              actorRole,
              transport: "outbound-8953",
              error: errMsg,
              ...(ticketId ? { ticketId } : {}),
            });
            throw new Error(`手机伴侣直连执行 ${op} 失败 (${targetHost})：${errMsg}`);
          }
          emitProgress(`⚠️ 手机伴侣直连执行 ${op} 失败，改走队列通道重试`, {
            actionId: action.actionId,
            op,
            actorRole,
            transport: "outbound-8953",
            error: errMsg,
            ...(ticketId ? { ticketId } : {}),
          });
        }
      }

      const presence = getPresence();
      if (!presence.online && !pollWaiter && args.allowQueueOffline !== true) {
        emitProgress(`❌ 手机伴侣执行 ${op} 失败：当前无在线的 ShellMind（随身外骨骼）伴侣`, {
          actionId: action.actionId,
          op,
          ok: false,
          actorRole,
          ...(ticketId ? { ticketId } : {}),
        });
        throw new Error("当前无在线的移动伴侣客户端，请先在手机端开启伴侣连接或传 allowQueueOffline: true。");
      }
      emitProgress(`向手机副屏下发 ${op}`, {
        actionId: action.actionId,
        op,
        direction: "outbound",
        actorRole,
        actor: callCtx?.actor,
        ...(ticketId ? { ticketId } : {}),
      });

      const resPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          inflight.delete(action.actionId);
          const qIdx = queue.findIndex((item) => item.actionId === action.actionId);
          if (qIdx >= 0) queue.splice(qIdx, 1);
          emitProgress(`⏱️ 手机伴侣执行 ${op} 超时（>${timeoutMs}ms）`, {
            actionId: action.actionId,
            op,
            ok: false,
            actorRole,
            timeoutMs,
            ...(ticketId ? { ticketId } : {}),
          });
          reject(new Error(`手机伴侣执行 ${op} 超时（>${timeoutMs}ms）`));
        }, timeoutMs);
        timer.unref?.();
        inflight.set(action.actionId, { resolve, reject, timer });
      });

      if (pollWaiter) {
        const waiter = pollWaiter;
        pollWaiter = null;
        clearTimeout(waiter.timer);
        waiter.resolve(action);
      } else {
        queue.push(action);
      }

      const res = await resPromise;
      return await buildResult(res);
    };

    const runDelegateErrand = async (args = {}, callCtx = {}) => {
      const goal = String(args.goal || args.text || args.query || "").trim();
      const app = String(args.app || args.appName || args.packageName || "").trim();
      if (!goal) {
        return { ok: false, op: "delegate_errand", failureKind: "invalid_args", humanReason: "delegate_errand 需要非空的 goal 参数。" };
      }

      if (!activePhoneHost) {
        await tryProbeStoredEndpoints(900);
      }
      const phoneOnline = computeCompanionLinkState().status === "connected";
      if (!phoneOnline) {
        emitProgress("❌ 外勤轻骑无法出发：ShellMind 手机伴侣当前未连上电脑", {
          op: "delegate_errand",
          ok: false,
          failureKind: "phone_offline",
          ...(app ? { app } : {}),
        });
        return { ok: false, op: "delegate_errand", failureKind: "phone_offline", humanReason: "手机后台伴侣当前未连上电脑" };
      }

      const rt = getSessionRuntime();
      if (!rt || typeof rt.spawn !== "function" || typeof rt.send !== "function") {
        emitProgress("❌ 外勤轻骑启动失败：电脑端会话引擎尚未就绪", {
          op: "delegate_errand",
          ok: false,
          failureKind: "runtime_unavailable",
          ...(app ? { app } : {}),
        });
        return { ok: false, op: "delegate_errand", failureKind: "runtime_unavailable", humanReason: "电脑端会话引擎尚未就绪" };
      }

      emitMobileOpProgress({
        op: "delegate_errand",
        stepText: formatMobileStepText("delegate_errand", args, app),
        appName: app,
        callCtx,
      });

      const errandCwd = join(env.homeDir, "mobile-errand-tmp");
      mkdirSync(errandCwd, { recursive: true });
      const activeTurn = getActiveTurnFromRegistry(callCtx?.sessionId);
      const isResumingAfterHandoff = args.resumeAfterHandoff === true || activeTurn?.resumeAfterHandoff === true;
      const preferFlash = args.preferFallbackFlash === true || shouldPreferFlashFromRegistry(callCtx?.sessionId);
      const roleModelObj = chassis.getRoles?.().find((r) => r.id === "worker.errand")?.runtime?.model;
      const roleConfigured = roleModelObj && typeof roleModelObj.model === "string" && roleModelObj.model.trim() ? roleModelObj : null;
      const configuredErrand = resolveRoleModelFromConfig(env, "worker.errand") || roleConfigured || null;
      const primaryModel = preferFlash ? { ...FALLBACK_FLASH_MODEL } : configuredErrand;
      const totalTimeoutMs = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
        ? Math.min(180_000, Math.max(5_000, Math.floor(args.timeoutMs)))
        : 90_000;

      const isFallbackTrigger = (errText, replyText) =>
        /429|rate[_\s-]?limit|quota|RESOURCE_EXHAUSTED|capacity|外部 ACP 路由.*异常|external-agy/i.test(
          `${errText || ""}\n${replyText || ""}`,
        );

      const runAttempt = async (modelSpec) => {
        handoffTriggeredInErrand = false;
        lastHandoffInfo = null;
        let sid = "";
        let replyText = "";
        let replyModel = "";
        let replyProvider = "";
        let toolError = "";
        let stepReached = "spawn";
        try {
          const spawned = await rt.spawn({
            roleId: "worker.errand",
            title: "🏃 外勤轻骑",
            cwd: errandCwd,
            ...(modelSpec ? { model: modelSpec } : {}),
          });
          sid = typeof spawned?.sessionId === "string" ? spawned.sessionId.trim() : "";
          if (!sid) throw new Error("创建外勤轻骑会话未返回 sessionId");
          stepReached = "send";
          let cursor = -1;
          if (typeof rt.getState === "function") {
            cursor = (await rt.getState(sid).catch(() => null))?.cursor ?? -1;
          }
          const prompt = [
            `【外勤任务】${goal}`,
            ...(app ? [`【目标应用】${app}`] : []),
            ...(isResumingAfterHandoff ? ["【续跑提示】机主已在手机前台完成登录/验证，请优先调用 wb_mobile({ op: \"mobile_snapshot\" }) 重抓当前最新页面再继续完成任务。"] : []),
            "请调用 wb_mobile（标准动作：mobile_catalog / mobile_search / mobile_open / mobile_snapshot / mobile_act / mobile_recipe / mobile_handoff / mobile_close，兼容旧别名 bg_*）完成任务。",
            "- 若遇到登录页、验证码或支付保护，立即调用 wb_mobile({ op: \"mobile_handoff\", reason: \"...\" }) 并说明阻塞位置。",
            "- 完成后仅返回 <1.2KB 的结构化结论，勿输出整棵 UI 树。",
          ].join("\n");
          const sent = await rt.send(sid, prompt, "queue");
          if (sent?.accepted === false) {
            toolError = sent.reply || "外勤会话暂忙";
          } else if (typeof rt.waitForReply === "function") {
            stepReached = "wait";
            const deadline = Date.now() + totalTimeoutMs;
            let graceUsed = false;
            while (!chassis.signal.aborted) {
              const rem = deadline - Date.now();
              if (rem <= 0) { toolError = "外勤任务执行超时"; break; }
              const waited = await rt.waitForReply(sid, {
                afterSeq: cursor,
                timeoutMs: Math.min(30_000, rem),
                maxMessages: 50,
                signal: chassis.signal,
              });
              if (typeof waited?.cursor === "number" && waited.cursor > cursor) cursor = waited.cursor;
              if (Array.isArray(waited?.stepSummaries) && waited.stepSummaries.length > 0) {
                stepReached = waited.stepSummaries[waited.stepSummaries.length - 1];
              }
              if (waited?.reason === "idle") {
                if (waited.lastToolError) {
                  toolError = waited.lastToolError;
                  break;
                }
                const txt = typeof waited.reply === "string" ? waited.reply.trim() : "";
                if (txt) {
                  replyText = txt;
                  if (typeof waited.model === "string") replyModel = waited.model.trim();
                  if (typeof waited.provider === "string") replyProvider = waited.provider.trim();
                  break;
                }
                const st = typeof rt.getState === "function" ? await rt.getState(sid).catch(() => null) : null;
                if (st?.running) continue;
                if (!graceUsed) { graceUsed = true; continue; }
                toolError = "外勤轻骑未返回结果";
                break;
              }
              if (waited?.reason === "input-required") {
                toolError = "approval_required";
                break;
              }
              if (waited?.reason === "timeout") continue;
              toolError = waited?.lastToolError || waited?.reason || "errand_interrupted";
              break;
            }
          } else {
            replyText = typeof sent?.reply === "string" ? sent.reply.trim() : "";
          }
          return {
            ok: !toolError && Boolean(replyText) && !isFallbackTrigger("", replyText),
            replyText,
            replyModel,
            replyProvider,
            toolError: toolError || (isFallbackTrigger("", replyText) ? replyText : ""),
            stepReached,
            modelSpec,
          };
        } catch (err) {
          return {
            ok: false,
            replyText,
            replyModel,
            replyProvider,
            toolError: err instanceof Error ? err.message : String(err),
            stepReached,
            modelSpec,
          };
        } finally {
          if (backgroundAppActive && !handoffTriggeredInErrand && device.guardState === "normal") {
            await executeMobileOp("mobile_close", { ...(currentAppName ? { app: currentAppName } : {}), timeoutMs: 3000 }, callCtx).catch(() => {});
          }
          if (sid && typeof rt.deleteSession === "function") {
            await rt.deleteSession(sid).catch(() => {});
          }
        }
      };

      let attempt = await runAttempt(primaryModel);
      const canFallback =
        !primaryModel ||
        primaryModel.provider !== FALLBACK_FLASH_MODEL.provider ||
        primaryModel.model !== FALLBACK_FLASH_MODEL.model;
      if (!attempt.ok && canFallback && !handoffTriggeredInErrand && (isFallbackTrigger(attempt.toolError, attempt.replyText) || !attempt.replyText)) {
        emitMobileOpProgress({
          op: "delegate_errand",
          stepText: "⚡ 外勤主模型暂时受限，正在自动切换极速备选模型重试…",
          appName: app,
          callCtx,
        });
        attempt = await runAttempt({ ...FALLBACK_FLASH_MODEL });
      }

      const summary = clipUtf8Bytes(attempt.replyText, 1150);
      if (handoffTriggeredInErrand || device.guardState === "captcha_or_login" || device.guardState === "payment_blocked") {
        const handoffTarget = {
          packageName: String(lastHandoffInfo?.packageName || args.packageName || "").trim(),
          appName: String(lastHandoffInfo?.appName || currentAppName || app || "").trim(),
          guardState: String(lastHandoffInfo?.guardState || (device.guardState !== "normal" ? device.guardState : "captcha_or_login")).trim(),
          reason: String(lastHandoffInfo?.reason || "手机端遇到登录或验证码，已保留现场交由机主处理。").trim(),
        };
        emitProgress(`⏸️ 外勤轻骑需人工接管（${handoffTarget.appName || "手机端"}）`, {
          op: "delegate_errand",
          ok: false,
          failureKind: "handoff_required",
          ...(app ? { app } : {}),
        });
        return {
          ok: false,
          op: "delegate_errand",
          failureKind: "handoff_required",
          stepReached: "mobile_handoff",
          humanReason: "手机端遇到登录或验证码，已保留现场交由机主处理。",
          handoffTarget,
          handoffPackage: handoffTarget.packageName,
          ...(summary ? { summary } : {}),
        };
      }
      if (!attempt.ok) {
        const errLower = `${attempt.toolError}\n${attempt.replyText}`;
        const failureKind = /phone_offline|未连上|无在线/.test(errLower)
          ? "phone_offline"
          : /429|rate|quota|RESOURCE_EXHAUSTED|external-agy/i.test(errLower)
            ? "model_rate_limit"
            : /approval_required|防误杀|权限/.test(errLower)
              ? "approval_required"
              : /timeout|超时/i.test(errLower)
                ? "tool_timeout"
                : "tool_failed";
        const humanReason = attempt.toolError || "外勤任务未完成，请稍后重试。";
        emitProgress(`❌ 外勤轻骑未完成：${humanReason}`, {
          op: "delegate_errand",
          ok: false,
          failureKind,
          stepReached: attempt.stepReached,
          ...(app ? { app } : {}),
        });
        return {
          ok: false,
          op: "delegate_errand",
          failureKind,
          stepReached: attempt.stepReached,
          humanReason,
          ...(summary ? { summary } : {}),
        };
      }
      const modelUsed = attempt.modelSpec?.model || attempt.replyModel || "";
      const providerUsed = attempt.modelSpec?.provider || attempt.replyProvider || "";
      return {
        ok: true,
        op: "delegate_errand",
        summary,
        ...(modelUsed ? { modelUsed } : {}),
        ...(providerUsed ? { providerUsed } : {}),
      };
    };

    chassis.registerTool({
      name: "wb_mobile",
      description: "ShellMind（随身外骨骼）开放式无线移动伴侣工具（优先走标准 POST /mcp 直连手机副屏，支持 delegate_errand 双层外勤调度、真机 QA 验收与截图直入原型沙盘）。",
      roles: ["coordinator", "worker", "qa", "chat", "companion.brain"],
      parameters: {
        op: { type: "string", description: "手机副屏标准动作名（delegate_errand / mobile_catalog / mobile_open / mobile_search / mobile_scroll_collect / mobile_snapshot / mobile_act / mobile_recipe / mobile_handoff / mobile_close，兼容旧别名 bg_* / bg_scroll_collect 或自定义扩展 op）", required: true },
        goal: { type: "string", description: "可选：委派外勤轻骑执行的任务目标（delegate_errand 时使用）" },
        app: { type: "string", description: "可选：目标手机应用名称（如 小红书 / 美团 / 淘宝）" },
        query: { type: "string", description: "可选：搜索词或采集目标关键词（mobile_search / mobile_scroll_collect 时使用）" },
        maxPages: { type: "number", description: "可选：翻页采集最大页数（mobile_scroll_collect / bg_scroll_collect 时使用）" },
        stopKeywords: { type: "array", description: "可选：翻页采集命中即停止的关键词列表（mobile_scroll_collect / bg_scroll_collect 时使用）", items: { type: "string" } },
        preferFallbackFlash: { type: "boolean", description: "可选：delegate_errand 时优先使用极速备选模型 deepseek-flash" },
        packageName: { type: "string", description: "可选：目标应用包名" },
        steps: { type: "array", description: "可选：批量 UI 操作步骤数组", items: { type: "object", additionalProperties: true } },
        recipeId: { type: "string", description: "可选：经验配方 ID" },
        reason: { type: "string", description: "可选：交由机主接管说明" },
        ticketId: { type: "string", description: "可选：关联工单号" },
        readOnly: { type: "boolean", description: "可选：只读标志" },
        includeScreenshot: { type: "boolean", description: "可选：要求手机伴侣回传当前画面截图（registerPreview 为 true 时自动开启）" },
        registerPreview: { type: "boolean", description: "可选：将手机回传截图保存至原型目录并注册到原型沙盘（wb_plan preview）" },
        previewLabel: { type: "string", description: "可选：注册到原型沙盘时的可读标签" },
        timeoutMs: { type: "number", description: "可选：等待手机回传超时毫秒（默认 25000，上限 45000）" },
        allowQueueOffline: { type: "boolean", description: "可选：允许设备未轮询上线前预先入队" },
      },
      async execute(args, callCtx) {
        const op = typeof args.op === "string" ? args.op.trim() : "";
        if (!op) throw new Error("wb_mobile 需要非空的 op 参数。");
        if (op === "delegate_errand") {
          return runDelegateErrand(args, callCtx);
        }
        return executeMobileOp(op, args, callCtx);
      },
    });

    const buildCompanionSummary = () => {
      const presence = getPresence();
      const link = computeCompanionLinkState();
      const m = presence.manifest;
      const name = m?.name || link.deviceName || presence.deviceName || "无线移动伴侣";
      const statusLabel = link.status === "connected"
        ? "在线"
        : link.status === "reconnecting"
          ? "重连中"
          : link.status === "offline"
            ? "离线"
            : "未配对";
      const parts = [`${name}（${statusLabel}）`];
      if (m?.summary) parts.push(`能力简介：${m.summary}`);
      const formatEntry = (x) => {
        if (typeof x === "string") return x;
        if (x && typeof x === "object") return x.displayName || x.name || x.title || x.appName || x.app || x.label || x.id || x.packageName || "";
        return "";
      };
      const recipes = Array.isArray(m?.savedRecipes) ? m.savedRecipes.map(formatEntry).filter(Boolean) : [];
      if (recipes.length > 0) parts.push(`已存配方：${recipes.slice(0, 12).join("、")}`);
      const apps = Array.isArray(m?.recentApps) ? m.recentApps.map(formatEntry).filter(Boolean) : [];
      if (apps.length > 0) parts.push(`最近应用：${apps.slice(0, 12).join("、")}`);
      const ops = Array.isArray(m?.ops) && m.ops.length > 0
        ? m.ops
        : Array.isArray(presence.capabilities) ? presence.capabilities : [];
      if (ops.length > 0) parts.push(`可用操作：${ops.slice(0, 24).join(", ")}`);
      parts.push("单步快查可直调 wb_mobile（如 mobile_search / mobile_snapshot），多步翻页或长链路 UI 操作请委派轻量隔离角色 worker.errand 执行并只回传结构化摘要，避免原始 UI 树污染主控上下文。");
      return parts.join(" | ");
    };

    chassis.contributeState?.("mobileCompanion", () => {
      const listening = isEntryActiveInHub() && hub.listening;
      const port = activeLanPort();
      const snap = cfgReader.snapshot();
      const linkState = computeCompanionLinkState();
      const pass = ensurePrecomputedPairCode(hub, { stateFilePath: pairCodeFilePath });
      return {
        contractVersion: 2,
        lanPort: port,
        requestedLanPort: snap.lanPort,
        ...(hub.fallbackFrom && listening ? { lanFallbackFrom: hub.fallbackFrom } : {}),
        lanListening: listening,
        workspaceCount: hub.workspaces.size,
        ...(hub.error && !listening ? { lanError: hub.error } : {}),
        candidateUrls: computeCandidateUrls(port),
        hostName: hostname(),
        lanUrl: resolveCompanionLanUrl(snap),
        remoteWebUrl: snap.remoteWebUrl || "",
        mobileDevice: getPresence(),
        companionLinkState: linkState,
        pendingPairRequests: listPendingPairRequestsPublic(),
        ...(getOutboundPairRequestPublic() ? { outboundPairRequest: getOutboundPairRequestPublic() } : {}),
        hasActivePairingCode: true,
        pairingCodeExpiresAt: pass.expiresAt,
        precomputedPairCode: pass.code,
        precomputedExpiresAt: pass.expiresAt,
        knownDevices: companionStore.listDevices(),
        companionSummary: buildCompanionSummary(),
        pendingMobileActions: queue.map((a) => ({ actionId: a.actionId, op: a.op, createdAt: a.createdAt, ...(a.ticketId ? { ticketId: a.ticketId } : {}) })),
        outbound: getOutboundState(),
      };
    });

    const pushRemoteReplyToPhone = async (rec) => {
      if (disposed || chassis.signal.aborted || !rec || typeof rec !== "object") return;
      const snap = cfgReader.snapshot();
      const targetHost = activePhoneHost || getPrimaryStoredHost();
      if (!targetHost || !snap.token) return;
      const postOnce = async (host, token) => {
        const res = await requestCompanionJson(host, "POST", "/companion/reply", {
          token,
          body: rec,
          timeoutMs: 4000,
        });
        const status = res?.[HTTP_STATUS_SYM] || 0;
        if (status >= 500 || status === 429) {
          throw new Error(`HTTP ${status}`);
        }
        return res;
      };
      try {
        await postOnce(targetHost, snap.token);
      } catch (err) {
        if (disposed || chassis.signal.aborted) return;
        await new Promise((r) => {
          const t = setTimeout(r, 1500);
          t.unref?.();
        });
        if (disposed || chassis.signal.aborted) return;
        const nextSnap = cfgReader.snapshot();
        const retryHost = activePhoneHost || getPrimaryStoredHost() || targetHost;
        try {
          await postOnce(retryHost, nextSnap.token || snap.token);
        } catch (retryErr) {
          lastOutboundError = humanizeTransportError(retryErr, retryHost);
        }
      }
    };

    const offRemoteReply = chassis.on("remote.reply", (rec) => {
      void pushRemoteReplyToPhone(rec);
    });

    const offRemoteApproval = chassis.on("remote.approval", (ev) => {
      if (!ev || typeof ev !== "object" || ev.resolved === true) return;
      void pushProgressToPhone({
        requestId: ev.requestId || "",
        mobileSessionId: ev.mobileSessionId || "default",
        stepText: ev.reason || "⏸️ 电脑端操作需要你确认授权",
        backgroundAppActive,
        appName: currentAppName,
        approvalId: ev.approvalId,
      });
    });

    const offRemoteUpdated = chassis.on("remote.updated", () => {
      if (!disposed) {
        void syncLan();
        if (getPrimaryStoredHost()) scheduleNextOutboundTick(50);
      }
    });

    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      offRemoteReply();
      offRemoteApproval();
      offRemoteUpdated();
      stopOutboundPairPoll();
      if (outboundTimer) { clearTimeout(outboundTimer); outboundTimer = null; }
      for (const ctrl of activeAbortControllers) {
        try { ctrl.abort(); } catch { /* ignore */ }
      }
      activeAbortControllers.clear();
      if (pollWaiter) { clearTimeout(pollWaiter.timer); pollWaiter.resolve(null); pollWaiter = null; }
      for (const [id, w] of inflight.entries()) {
        clearTimeout(w.timer);
        w.reject(new Error("mobile-companion 正在卸载，手机操作已中断"));
        inflight.delete(id);
      }
      queue.length = 0;
      await syncLan();
      await unregisterFromHub();
    };

    chassis.signal.addEventListener("abort", () => { void dispose(); }, { once: true });
    await syncLan();
    if (!disableOutboundLoop) {
      scheduleNextOutboundTick(getPrimaryStoredHost() ? 50 : 12_000);
    }
    return dispose;
  },
};

export {
  buildMdnsBrowsePacket,
  classifyEndpointSlot,
  createCompanionStore,
  isFakeIp19818,
  isVirtualNicName,
  parseArpNeighbors,
  parseMdnsServiceRecords,
};
