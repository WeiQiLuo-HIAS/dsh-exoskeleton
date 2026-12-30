import { connectDesktop } from "./activity.mjs";
import { checkNetwork } from "./network.mjs";
import { confirmResponse } from "./response.mjs";
import * as windows from "./windows.mjs";

export function codexAdapter(home, { open = connectDesktop, os = windows, doctor = checkNetwork } = {}) {
  return {
    async open() {
      const bridge = await open(home);
      return {
        activity: bridge.activity, dispose: bridge.close,
        inspect: () => os.inspectWindows(bridge.meta),
        onNewWork: listener => bridge.subscribe(event => {
          if (!event || event.method === "turn/started" || event.method === "thread/started" ||
              event.method === "item/started" && event.params?.item?.type === "userMessage") listener();
        }),
        network: () => doctor(bridge.meta.codexBin),
        respond: options => confirmResponse({ ...options, rpc: bridge.rpc, subscribe: bridge.subscribe }),
      };
    },
    close: os.closeWindows, state: os.windowsState, launch: os.launchWindows,
  };
}

export function adapterFor(host, home) {
  if (host !== "codex" || process.platform !== "win32") throw new Error("当前支持 Windows 上的 Codex 桌面端。");
  return codexAdapter(home);
}
