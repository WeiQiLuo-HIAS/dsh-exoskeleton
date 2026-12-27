import assert from "node:assert/strict";
import { overview, handover } from "./handover.mjs";
import { projectTeam } from "./coordination.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const now=Date.parse("2026-12-26T12:00:00Z");
const until=new Date(now+50000).toISOString();
const card=(id,nodeId="one")=>({ticketId:"T-"+id,title:"展览 "+id,nodeId,executionMode:"participants",
  createdAt:new Date(now+id).toISOString()});
const claim=(i,ticket,session,fields={})=>({
  id:"ev-"+i,seq:i,actor:"codex",recordedAt:new Date(now-100).toISOString(),
  data:{protocol:"exo.project-team.v1",participantSessionId:session,
    team:{action:"claim",ticketId:ticket.ticketId,scope:"room/"+i,until,...fields}}});
function fixture() {
  const a=card(1),b=card(2,"two"),c={...card(3),deliveryVersion:"v2",deliveredBy:"codex"};
  const events=[claim(1,a,"session-alpha"),claim(2,b,"session-beta")];
  const letters=[];
  const cols={inProgress:[a,b],inReview:[c]};
  const state={workspaceDir:"temporary",tickets:{columns:cols},blueprint:{nodes:[]},questions:[]};
  function view(sessionId,actor="codex",selection={},at=now) {
    const timeline={readAll:()=>events};
    const team=projectTeam(timeline,state.workspaceDir,at);
    return overview({actor,sessionId,timeline,team,letters:()=>letters},state,selection);
  }
  return {a,b,c,events,letters,view,cols,state};
}

test("a project with a full queue of one's own submissions keeps both active sessions on their own work",()=>{
  const {a,b,c,view,cols}=fixture();
  for(let i=4;i<16;i++)cols.inReview.push({...card(i),deliveredBy:"codex",deliveryVersion:"last"});
  const first=view("session-alpha"),second=view("session-beta"),other=view("session-alpha","antigravity");
  for(const [board,ticket] of [[first,a],[second,b]]) {
    assert.equal(board.summary.activeTicketId,ticket.ticketId);
    assert.deepEqual(board.summary.claimedTicketIds,[ticket.ticketId]);
    assert.equal(board.summary.claimedHere,true);
    assert.equal(handover(board).claimedHere,true);
    assert.deepEqual(board.summary.candidates.map(x=>x.ticketId),[ticket.ticketId]);
    assert.equal(board.summary.pendingReviews.length,8);
    assert.ok(board.summary.pendingReviews.every(r=>r.submittedHere));
    assert.doesNotMatch(JSON.stringify([board.summary,handover(board)]),/session-alpha|session-beta/);
    assert.equal(board.summary.activityRef,other.summary.activityRef);
  }
  assert.equal(other.summary.claimedHere,false);
  assert.equal(other.summary.activeTicketId,"T-15");
  assert.match(other.summary.next,/独立实测/);
  for(const id of [undefined,"session-new",""]) {
    const s=view(id).summary;
    assert.deepEqual(s.claimedTicketIds,[]);
    assert.equal(s.claimedHere,false);
    assert.equal(s.submittedHere,true);
    assert.match(s.next,/另一端/);
  }
  const exact=view("session-alpha","codex",{ticketId:c.ticketId});
  assert.equal(handover(exact).ticketId,c.ticketId);
  assert.equal(handover(exact).submittedHere,true);
  assert.equal(handover(exact).currentPass,false);
  assert.match(handover(exact).next,/本端已交卷.*另一端/);
  const subset=view("session-alpha","codex",{nodeId:"two"});
  assert.equal(subset.summary.activeTicketId,b.ticketId);
  assert.deepEqual(subset.summary.claimedTicketIds,[]);
});

test("release, replacement, expiry and missing claimant proof never leave a personal task behind",()=>{
  const {a,b,events,view}=fixture();
  const initial=view("session-alpha").summary;
  events.push(claim(3,b,"session-alpha",{replacesClaimId:"ev-1",until:new Date(now+20).toISOString()}));
  const replaced=view("session-alpha").summary;
  assert.deepEqual(replaced.claimedTicketIds,[b.ticketId]);
  const expired=view("session-alpha","codex",{},now+25).summary;
  assert.deepEqual(expired.claimedTicketIds,[]);
  assert.notEqual(expired.activityRef,replaced.activityRef);
  assert.notEqual(replaced.activityRef,initial.activityRef);
  assert.deepEqual(view("session-beta","codex",{},now+25).summary.claimedTicketIds,[b.ticketId]);
  events.push({id:"ev-4",seq:4,actor:"codex",data:{protocol:"exo.project-team.v1",participantSessionId:"session-beta",
    team:{action:"release",claimId:"ev-2"}}},claim(5,a,undefined));
  assert.deepEqual(view("session-beta","codex",{},now+25).summary.claimedTicketIds,[]);
});

test("actual blockers and questions stay visible; old rejections do not direct authors to self-review",()=>{
  const {a,c,view,state,events}=fixture();
  c.lastVerification={verdict:"fail",testedVersion:"v1",actor:"antigravity"};
  const exact=()=>view("session-alpha","codex",{ticketId:c.ticketId});
  const old=exact().summary;
  assert.equal(old.blocked,false);
  assert.equal(old.reviewState.state,"awaiting_retest");
  assert.match(old.next,/新版待复验.*另一端/);
  assert.equal(view("session-alpha").summary.activeTicketId,a.ticketId);
  c.lastVerification.testedVersion="v2";
  assert.equal(view("session-alpha").summary.activeTicketId,c.ticketId);
  assert.match(exact().summary.next,/返工/);
  c.lastVerification.verdict="blocked";
  assert.match(exact().summary.next,/另一端独立复验/);
  delete c.lastVerification;
  state.questions.push({ticketId:c.ticketId,questionId:"Q1",question:"谁批准？"});
  assert.equal(view("session-alpha").summary.phase,"等待决定");
  state.questions.length=0;
  events.push({id:"ev-3",seq:3,actor:"antigravity",topic:c.ticketId,data:{protocol:"exo.project-finding.v1",
    finding:{ticketId:c.ticketId,createdAt:c.createdAt,testedVersion:"v2",stage:"blocked",summary:"没有展签"}}});
  assert.equal(view("session-alpha").summary.blocked,true);
  assert.match(handover(exact()).next,/原报告者.*另一端/);
  assert.equal(handover(exact()).blocker,"没有展签");
});

test("reviewing a different host keeps priority; a missing invitation never implies delivery",()=>{
  const {view,c,letters,cols}=fixture();
  cols.backlog=[card(11)];
  const same=()=>view("session-new").summary;
  assert.equal(same().activeTicketId,c.ticketId);
  assert.match(same().next,/核对已有分工/);
  letters.push({ticketId:c.ticketId,ticketCreatedAt:c.createdAt,deliveryVersion:"v2",readConfirmed:false});
  assert.match(same().next,/原投递号/);
  letters[0].readConfirmed=true;
  assert.match(same().next,/等候独立结论/);
  cols.inReview.push({...card(9),deliveredBy:"antigravity",deliveryVersion:"z9"});
  assert.equal(same().activeTicketId,"T-9");
  assert.equal(same().submittedHere,false);
  assert.match(same().next,/独立实测/);
});
