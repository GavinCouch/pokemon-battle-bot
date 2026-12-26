import assert from 'node:assert/strict';
import test from 'node:test';
import {duel,damageLikelihood,inferSpread,type Fighter} from '../src/ou-duel';
import {verify,type Diagnostic} from '../src/loss-review';
import {revisitTera} from '../src/reasoning-forks';
import {readFileSync} from 'node:fs';

const hit=(damage:number,weight=1)=>({damage,weight});
const fighter=(speed:number,damage:number,priority=0):Fighter=>({
  hp:100,speed,moves:[{priority,pp:2,rolls:[hit(damage)]}]});
test('damage inversion retains integer uncertainty and abstains on contradictions',()=>{
  assert.equal(damageLikelihood(300,100,99,[hit(1),hit(30)]),.5);
  assert.equal(damageLikelihood(300,2,0,[hit(5)]),2/3);
  const sets=[{set:'fast',prior:1,maxHP:300,rolls:[hit(30)]},
    {set:'bulky',prior:3,maxHP:400,rolls:[hit(30)]}];
  assert.deepEqual(inferSpread(sets,100,90)?.map(x=>x.probability),[1,0]);
  assert.equal(inferSpread(sets,100,1),null);
  assert.throws(()=>damageLikelihood(300,100,0,[hit(30,-1)]));
});
test('endgame respects priority, ties, PP and unresolved lines',()=>{
  const a=fighter(200,100), b=fighter(200,100);
  assert.equal(duel([a,b]).low,.5);
  assert.equal(duel([a,fighter(50,100,1)]).high,0);
  const slow=fighter(100,60),fast=fighter(180,60);
  assert.equal(duel([fast,slow]).low,1);
  const unknown=duel([fast,slow],1);
  assert(unknown.cut && unknown.low===0 && unknown.high===1);
  fast.moves[0].pp=1;
  assert(duel([fast,slow]).cut);
});
test('winning a race can require a risky line even at very low odds',()=>{
  const a=fighter(200,99);
  a.moves.push({priority:0,pp:1,rolls:[hit(100,6),hit(0,94)]});
  const r=duel([a,fighter(100,100)]);
  assert(r.solvedWithinModel && r.firstMoveMass===0);
  assert.equal(r.low,.06);
  assert.equal(r.high,r.low);
});
test('loss 92011606 spends Tera on the same knockout, keep both original continuations',()=>{
  const row:Diagnostic=readFileSync('benchmarks/research/loss-review/loss-focus.jsonl','utf8')
    .trimEnd().split('\n').map(x=>JSON.parse(x)).find(x=>x.source.seed===92011606 && x.source.side==='p2');
  const saved=structuredClone(row);
  const evidence=verify(row);
  assert.deepEqual(evidence.scores,[0,1]);
  for(const branch of evidence.branches!) {
    assert(branch.events.includes('|move|p2a: Enamorus|Moonblast|p1a: Hoopa'));
    assert(branch.events.includes('|faint|p1a: Hoopa'));
  }
  const report=revisitTera(row,3);
  assert.equal(report.saveBetter+report.spendBetter+report.same,3);
  assert.deepEqual(row,saved);
});
