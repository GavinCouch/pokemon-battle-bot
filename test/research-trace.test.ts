import assert from 'node:assert/strict';
import test from 'node:test';
import type { Offer, Side } from '../src/battle';
import { PlanningTrace } from '../src/research-trace';

function offer(side: Side, active = true): Offer {
  const request = active ? {active: [{moves:[{move:'Volt Switch'},{move:'U-turn'}]}]} : {forceSwitch: [true]};
  return {side, legal: [], view:{request,events:[]}} as unknown as Offer;
}
const a = {side:'p1' as const, decision:{action:'move 2 terastallize',simulations:100,worlds:5,
  depth:5,terminal:4,replyVisits:{move:10,tera:10,switch:80},
  teraProbes:[{move:2,pairs:3,meanDelta:.25}]}};
const b = {side:'p2' as const,decision:{action:'switch 4',simulations:80,worlds:8,
  replyVisits:{move:10,tera:60,switch:10},replyMoves:[{name:'U-Turn',visits:67}],
  cfr:{cells:20,observed:16,mixture:[{action:'switch 4',weight:.75},{action:'move 3',weight:.25}]}}};

test('attribute labels to the player in either seat and combine Tera by move name', () => {
  const trace = new PlanningTrace();
  trace.decision([offer('p2'),offer('p1')],[b,a],'p2',false);
  const {playerA,playerB} = trace.report();
  assert.equal(playerA.cfr.mixed,1);
  assert.equal(playerA.cfr.observedFraction,.8);
  assert.equal(playerA.replies.correct,1);
  assert.deepEqual(playerA.replies.actual,[0,1,0]);
  assert.equal(playerA.replies.top1,1);
  assert.equal(playerA.replies.brier,.09375);
  assert.equal(playerB.replies.moves,0);
  assert.equal(playerB.replies.correct,1);
  assert.equal(playerB.replies.brier,.06);
  assert.equal(playerB.simulations?.median,100);
  assert.equal(playerB.terminalFraction,.04);
  assert.deepEqual(playerB.tera,{positions:1,pairs:3,selected:1,meanSimulatedGainWhenSelected:.25});
});

test('skip one-player and corrected requests when labeling simultaneous decisions', () => {
  const trace = new PlanningTrace();
  trace.decision([offer('p1'),offer('p2')],[a,b],'p1',true);
  trace.decision([offer('p2',false)],[b],'p1',false);
  trace.decision([offer('p1',false),offer('p2',false)],[a,b],'p1',false);
  const r = trace.report();
  assert.equal(r.excluded,1);
  assert.equal(r.playerA.replies.covered,0);
  assert.equal(r.playerB.replies.brier,null);
  assert.equal(r.playerB.decisions,3);
  assert.throws(()=>trace.decision([offer('p1')],[b],'p1',false));
});

test('an old trace without a ranked move still contributes the action category',()=>{
  const trace=new PlanningTrace();
  const foe={...b,decision:{...b.decision,action:'move 1'}};
  trace.decision([offer('p1'),offer('p2')],[a,foe],'p1',false);
  let {playerA:{replies}}=trace.report();
  assert.equal(replies.moves,1);
  assert.equal(replies.rankedMoves,0);
  assert.equal(replies.top1,null);
  assert.equal(replies.top3,null);
  assert.equal(replies.covered,1);
  const named={...a,decision:{...a.decision,replyMoves:[{name:'U-turn',visits:11}]}};
  trace.decision([offer('p1'),offer('p2')],[named,foe],'p1',false);
  replies=trace.report().playerA.replies;
  assert.equal(replies.moves,2);
  assert.equal(replies.rankedMoves,1);
  assert.equal(replies.top1,0);
  assert.equal(replies.top3,0);
});
