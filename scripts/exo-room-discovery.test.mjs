const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { discoverDiscussRoom } from "./exo-room.mjs";

const query = { actor: "codex", sessionId: "fixture", selfId: "me", to: "校对者" };
const peer = { id: "p-one", name: "校对者", hostId: "codex" };
const one = "group-alpha", two = "group-bravo";

function directory(rooms) {
  return async (path, request) => {
    assert.equal(path, "/api/exoskeleton/project-room");
    if (request.action === "projects") {
      return { ok: true, projects: Object.keys(rooms).map(workspaceDir => ({ workspaceDir })) };
    }
    const { workspaceDir } = request;
    assert.deepEqual(request, {
      actor: query.actor, sessionId: query.sessionId, workspaceDir, action: "history", participantsOnly: true,
    });
    return { ok: true, workspaceDir, participantsOnly: true, participants: rooms[workspaceDir] };
  };
}

test("只列共同群与目标，不取正文、不写入，重复姓名可按成员号选择", async () => {
  const api = directory({ [one]: [{ ...peer, canSend: false }, { ...peer, id: "p-two" }], [two]: [peer], "@all": [peer] });
  const result = await discoverDiscussRoom(api, { ...query, preview: true });
  assert.equal(result.sent, false);
  assert.deepEqual(result.choices.map(c => [c.workspaceDir, c.target.id]), [
    [one, "p-one"], [one, "p-two"], [two, "p-one"], ["@all", "p-one"],
  ]);
  await assert.rejects(discoverDiscussRoom(api, { ...query, explicitWs: one }), /多人同名/);
  const selected = await discoverDiscussRoom(api, { ...query, explicitWs: one, to: "p-two" });
  assert.equal(selected.target.id, "p-two");
  assert.match(selected.visibility, /所有成员可见/);
});

test("同一个人分属两个群也不猜，唯一共同群可直达，总群不会被隐式选中", async () => {
  await assert.rejects(discoverDiscussRoom(directory({ [one]: [peer], [two]: [peer] }), query), /多个共同群/);
  const api = directory({ [one]: [peer], "@all": [peer] });
  assert.equal((await discoverDiscussRoom(api, query)).workspaceDir, one);
  const global = directory({ "@all": [peer] });
  await assert.rejects(discoverDiscussRoom(global, query), /@all/);
  assert.equal((await discoverDiscussRoom(global, { ...query, explicitWs: "@all" })).workspaceDir, "@all");
});

test("成员查询失败时不能偷偷选择剩下的群或降级读历史", async () => {
  const api = directory({ [one]: [peer], [two]: [peer] });
  let failedReads = 0;
  await assert.rejects(discoverDiscussRoom(async (path, request) => {
    if (request.workspaceDir !== two) return api(path, request);
    failedReads++;
    assert.equal(request.participantsOnly, true);
    return { ok: false, status: 400 };
  }, query), /未核对到群成员/);
  assert.equal(failedReads, 1);
});
