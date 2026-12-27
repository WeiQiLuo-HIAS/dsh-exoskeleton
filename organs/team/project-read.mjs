// A fresh board for a single handover. Use the kernel's own identity and
// contributions; do not enumerate unrelated sessions, tools' clients or devices.
import { check, same } from "./common.mjs";

const names = { tickets:"工单", blueprint:"蓝图", previews:"预览", questions:"待决问题" };

export function readProjectBoard(kernel, ws) {
  const chassis = kernel.getChassis?.();
  const contributions = chassis?.getStateContributions?.();
  const timeline = chassis?.timeline;
  if (!kernel.workspaceDir || !chassis?.getTools || !timeline ||
      !Object.keys(names).every(key => typeof contributions?.[key] === "function")) {
    // Older hosts may expose only the full state.
    const full = kernel.getState();
    check(same(full?.workspaceDir, ws), "未确认工作区");
    return full;
  }
  check(same(kernel.workspaceDir, ws), "未确认工作区");
  const board = { workspaceDir:kernel.workspaceDir, tools:chassis.getTools() };
  for (const [key, title] of Object.entries(names)) {
    try {
      board[key] = contributions[key]();
    } catch (error) {
      const detail = key === "blueprint" && /^蓝图节点/.test(error?.message)
        ? "。" + error.message.slice(0, 260) : "，请核对项目原件。";
      throw new Error("无法读取当前项目的" + title + detail, { cause:error });
    }
  }
  board.timelineTail = (timeline.readView?.() ?? timeline.readAll()).slice(-40);
  return board;
}
