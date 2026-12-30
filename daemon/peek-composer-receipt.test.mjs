import assert from "node:assert/strict";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import { runInNewContext } from "node:vm";
import { setImmediate as tick } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { installPeekComposer } from "./peek-attachments.mjs";
import { renderPeekHtml } from "./peek-ui.mjs";

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const files = [
  { name:"proof.png", mimeType:"image/png", type:"image/png", dataB64:pixel },
  { name:"稿.md", content:"长".repeat(3100) + "稿件末句" },
];

// Exercise the serialized composer used by /peek without touching a user's shell or browser.
async function fixture(direct = false) {
  class Element {
    constructor(text, value = "") {
      this.textContent = text;
      this.value = value;
      this.style = {};
      this.classList = { toggle() {} };
      this.children = [];
      this.events = {};
    }
    appendChild(child) { this.children.push(child); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this.value = children[0]?.value || ""; }
    addEventListener(name, cb) { this.events[name] = cb; }
    focus() {}
  }
  const page = renderPeekHtml({});
  const elements = new Map([...page.matchAll(/\sid="([^"]+)"/g)].map(m => [m[1], new Element()]));
  const get = id => { assert.ok(elements.has(id), id); return elements.get(id); };
  const logs = [], sends = [], flow = {
    choices:[{id:"this",label:"原目标",direct},{id:"other",label:"另一目标",direct:!direct}],
    answer:() => ({ok:false,status:0}),
  };
  const win = new Element();
  win.__EXO_DESKTOP__ = { onPeekDrop(callback) { win.drop = callback; } };
  win.confirm = () => { flow.prompted = true; return false; };
  const input = get("msgInput"), sendBtn = get("sendBtn"), target = get("materialTarget");
  const attBar = get("attBar");
  const api = {
    input, sendBtn, attBar, dropMask:get("dropMask"),
    addMsg(role, text) { logs.push({role, text}); },
    async postJson(path, body) {
      if (body.action === "targets") return {ok:true,data:{ok:true,choices:flow.choices}};
      sends.push({path,body});
      return flow.answer();
    },
    async reqJson() { throw Error("unexpected automatic routing"); },
  };
  runInNewContext("(" + installPeekComposer.toString() + ")(api)", {
    api, window:win, document:{getElementById:get,createElement:() => new Element()},
    crypto:{randomUUID}, Option:Element, atob, btoa,
  });
  input.value = "检查稿件";
  win.drop({kind:"drop",files});
  await tick();
  assert.equal(sendBtn.disabled,true);
  target.value = "this";
  target.onchange();
  assert.equal(sendBtn.disabled,false);
  const receipt = direct ? {
    ok:true,target:"this",reply:"模型已反馈",
    attachmentsAccepted:{total:2,textCount:1,binaryCount:1,binaryBytes:Buffer.from(pixel,"base64").length},
  } : {
    ok:true,target:"this",attachmentsAccepted:true,acceptedAttachmentCount:2,
    deliveryId:"demo-delivery",queued:true,
  };
  function reply(overrides = {}) {
    flow.answer = () => ({ok:true,data:{...receipt,...overrides}});
  }
  function retained() {
    assert.equal(input.value,"检查稿件");
    assert.equal(attBar.children.length,2);
    assert.equal(logs.at(-1).role, "assistant");
    assert.match(logs.at(-1).text, /草稿已保留/);
  }
  return {flow,receipt,reply,retained,get,logs,sends,input,target,attBar,send:sendBtn.events.click};
}

test("quick composer does not clear on wrong target, blank delivery reference or an incomplete count", async () => {
  const f = await fixture();
  for (const bad of [{target:"other"},{deliveryId:"  "},{acceptedAttachmentCount:1},{attachmentsAccepted:false}]) {
    f.reply(bad);
    await f.send();
    f.retained();
  }
  f.reply();
  await f.send();
  assert.equal(f.input.value, "");
  assert.match(f.logs.at(-1).text, /已排队，尚未确认/);
  assert.doesNotMatch(f.logs.at(-1).text, /投递号/);
});

test("direct mixed media requires the exact selection, byte total, counts and readable reply", async () => {
  for (const bad of [{target:"other"},{reply:" "},{binaryBytes:0},{total:3},{textCount:0},{binaryCount:0}]) {
    const f = await fixture(true);
    f.reply("target" in bad || "reply" in bad ? bad : { attachmentsAccepted:{...f.receipt.attachmentsAccepted,...bad} });
    await f.send();
    f.retained();
    await f.send();
    assert.equal(f.flow.prompted,true);
    assert.equal(f.sends.length,1);
  }
  const ok = await fixture(true);
  ok.reply();
  await ok.send();
  assert.equal(ok.input.value,"");
  assert.match(ok.logs.at(-1).text,/模型已反馈/);
});

test("session retry keeps one request ID across lost acknowledgement and reselection", async () => {
  const f = await fixture();
  await f.send();
  f.retained();
  const first = f.sends[0];
  f.flow.choices = [f.flow.choices[1]];
  await f.get("reloadTargets").onclick();
  await tick();
  assert.equal(f.get("sendBtn").disabled,true);
  assert.equal(f.target.value,"");
  f.flow.choices.push({id:"this",label:"原目标"});
  await f.get("reloadTargets").onclick();
  await tick();
  f.target.value = "this";
  f.target.onchange();
  f.reply();
  await f.send();
  assert.ok(first.body.requestId);
  assert.equal(first.body.requestId,f.sends[1].body.requestId);
  assert.equal(f.input.value,"");
});

test("removing the last image does not redirect remaining text to an automatic host", async () => {
  for (const direct of [true,false]) {
    const f = await fixture(direct);
    f.attBar.children[0].children.at(-1).onclick();
    assert.equal(f.target.value,"this");
    assert.equal(f.get("materialChoice").hidden,false);
    f.reply(direct ? {attachmentsAccepted:{total:1,textCount:1,binaryCount:0,binaryBytes:0}} : {acceptedAttachmentCount:1});
    await f.send();
    const {body} = f.sends[0];
    assert.equal(body.target || body.directTarget,"this");
    assert.ok(body.attachments[0].content.endsWith("稿件末句"));
    assert.equal(f.input.value,"");
  }
});
