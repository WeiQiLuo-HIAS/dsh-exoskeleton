import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

const NET_CACHE_TTL_MS = 10_000;
let cachedIfaces: { at: number; value: NodeJS.Dict<NetworkInterfaceInfo[]> } | null = null;
let cachedTunnels: { at: number; key: string; value: string[] } | null = null;

function isTestRuntime(): boolean {
  return Boolean(
    process.env?.VITEST
    || String(process.env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || process.env?.NODE_TEST_CONTEXT,
  );
}

export function getCachedNetworkInterfaces(): NodeJS.Dict<NetworkInterfaceInfo[]> {
  if (!isTestRuntime() && cachedIfaces && Date.now() - cachedIfaces.at < NET_CACHE_TTL_MS) {
    return cachedIfaces.value;
  }
  const value = networkInterfaces();
  if (!isTestRuntime()) cachedIfaces = { at: Date.now(), value };
  return value;
}

export function getCachedPathProbe(key: string, probe: () => string[]): string[] {
  if (!isTestRuntime() && cachedTunnels && cachedTunnels.key === key && Date.now() - cachedTunnels.at < NET_CACHE_TTL_MS) {
    return cachedTunnels.value;
  }
  const value = probe();
  if (!isTestRuntime()) cachedTunnels = { at: Date.now(), key, value };
  return value;
}
