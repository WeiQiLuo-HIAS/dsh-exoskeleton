import { acquireSingleInstanceGate, ALREADY_RUNNING_CODE } from "../single-instance-gate.mjs";
import { recordFor, untilReady } from "./records.mjs";
import { adapterFor } from "./codex.mjs";
import { runOnce } from "./restart.mjs";

async function takeOver({ home, host, requestId }) {
  const record = recordFor({ home, host, requestId });
  const job = record.read();
  if (job?.phase !== "preparing") return;
  const save = patch => record.update(job, patch);
  let gate;
  try {
    gate = await acquireSingleInstanceGate({ exoHome: record.root, getInfo: () => ({ pid: process.pid, requestId }) });
    if (record.read().phase !== "preparing" || Date.now() - job.createdAt > 30000) return;
    const adapter = adapterFor(host, home);
    save({ phase: "ready", workerPid: process.pid });
    await untilReady(() => record.approved(process.pid), 22000);
    save({ phase: "accepted", acceptedAt: Date.now() });
    await runOnce(adapter, job, save);
  } catch (err) {
    if (record.read().phase !== job.phase) return;
    const reason = err.code === ALREADY_RUNNING_CODE ? "此宿主已有另一个重启任务在接手，未再次启动。" : err.message;
    save({ phase: job.closeRequestedAt ? "incomplete" : "stopped", ok: false, reason, finishedAt: Date.now() });
  } finally { await gate?.release(); }
}

await takeOver(JSON.parse(Buffer.from(process.argv[2], "base64url").toString("utf8")));
