import { execFile } from "node:child_process";

// Only the binary just matched to the running app-server by inspectWindows.
// Doctor is an independent probe. Never copy its environment diagnostics into the receipt.
export function doctorResult(stdout, error) {
  const rows = String(stdout).split(/\r?\n/).map(line => line.trim());
  const ws = rows.filter(s => /^\[[^\]]+\]\s+websocket\s/i.test(s));
  const websocket101 = ws.length === 1 &&
    /^\[ok\]\s+websocket\s+connected\s+\(HTTP 101(?: Switching Protocols)?\)(?:\s|$)/i.test(ws[0]);
  const http = rows.some(s => /^\[ok\]\s+reachability\s/i.test(s));
  const ok = !error && websocket101;
  return { ok, websocket101, http, ...(ok ? {} : {
    reason: error?.killed ? "独立网络检查超时。" : error ? "独立网络检查未正常结束。" : "没有确认长连接握手成功。",
  }) };
}

export function checkNetwork(codexBin, run = execFile) {
  return new Promise(resolve => {
    run(codexBin, ["doctor", "--network-only", "--no-color", "--ascii", "--summary"],
      { windowsHide: true, shell: false, timeout: 45000, maxBuffer: 256 * 1024, encoding: "utf8" },
      (err, stdout) => resolve(doctorResult(stdout, err)));
  });
}
