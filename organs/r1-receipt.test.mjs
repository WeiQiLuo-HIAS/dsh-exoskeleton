import assert from "node:assert/strict";
import { applyPlan } from "./team/participation.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

for (const action of ["submit","review"]) {
  test(action+" 完成后回执写入中断，只回查本会话的原号，不重复工作", async () => {
    for (const persisted of [false,true]) {
      let count = 0;
      const events = [];
      const api = {actor:"codex",sessionId:"here",team:{ref:"v1"},timeline:{
        readAll:()=>events,
        append(e) {
          events.push({...e,id:"other",data:{...e.data,participantSessionId:"there"}});
          if (persisted) events.push({...e,id:"mine"});
          throw Error("lost acknowledgement");
        }
      }};
      const run = ()=>applyPlan(api,action,{requestId:"sample",ticketId:"T-0010"},async()=>{
        count++;
        return {ticketId:"T-0010",deliveryVersion:"v1"};
      },true);
      const result = await run();
      if (persisted) {
        assert.equal(result.receiptId,"mine");
        assert.equal((await run()).replay,true);
      } else {
        assert.equal(result.receiptState,"unknown");
        assert.equal(result.refreshRequired,true);
        assert.equal(result.receiptId,undefined);
      }
      assert.equal(count,1);
    }
  });
}
