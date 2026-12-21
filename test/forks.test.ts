import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVISION } from '../src/data';
import { play, type Offer } from '../src/battle';
import { eligible, probe, summarize, type Reading, type RecordLeg } from '../src/forks';
import type { Competitor, Decision } from '../src/competitor';

function offer(): Offer {
  return {
    side:'p1', legal:['move 1','move 2','move 1 terastallize'],
    view:{events:Array(5).fill('|faint|p2a: test'), request:{
      side:{pokemon:[{condition:'14/100'},...Array(5).fill({condition:'0 fnt'})]}
    }}
  } as unknown as Offer;
}

test('last opponent selection rejects a revival and extra friendly combatants', () => {
  const view = offer();
  assert(eligible('last',view));
  assert(!eligible('last',{...view,legal:['move 1']}));
  assert(!eligible('last',{...view,view:{...view.view,events:[...view.view.events,
    '|-heal|p2: test|50/100|[from] move: Revival Blessing']}}));
  view.view.request.side.pokemon[1].condition = '32/60';
  assert(!eligible('last',view));
});

test('Tera probe requires both action versions to be legal, close, and explored', () => {
  const top = { action:'move 1', mean:.54, visits:31 };
  const other = { action:'move 1 terastallize', mean:.53, visits:8 };
  const reading: Decision = {action:top.action, alternatives:[top,other]};
  assert(eligible('tera',offer(),reading));
  assert(eligible('tera',offer(),{action:other.action,alternatives:[other,top]}));
  assert(!eligible('tera',{...offer(),legal:['move 1','move 2']},reading));
  for (const change of [{visits:1},{mean:.42},{action:'move 2'}]) {
    assert(!eligible('tera',offer(),{...reading,alternatives:[top,{...other,...change}]}));
  }
});

test('each seat swap contributes once even when only one choice changed', () => {
  const row = (seed:number, pair?:[number,number]):RecordLeg[] => [
    {seed,side:'p1',eligible:0,solved:0},
    {seed,side:'p2',eligible:2,solved:1,...(pair && {
      point:{offset:1,view:'sample',turn:7,treatment:'move 1',control:'move 2',reply:'move 2'},
      outcomes:pair,
    })},
  ];
  const result = summarize([row(10,[1,0]),row(11),row(12,[0,.5]),row(13)]);
  assert.equal(result.deltaPerStart,.0625);
  assert.equal(result.continuations,4);
  assert.deepEqual([result.improved,result.worsened,result.eligible],[1,1,8]);
  assert.throws(()=>summarize([row(1),row(1)]));
  assert.throws(()=>summarize([row(3,[.2,.1])]));
  assert.throws(()=>summarize([row(1).slice(1)]));
});

test('replay two complete branches with one held reply and independent future policies', async () => {
  const log = play(83202048,{p1:'random',p2:'damage'},undefined,'gen9ou');
  const trace:Reading[] = log.inputs.map(([side,action])=>({side,decision:{action}}));
  const idx = log.inputs.findIndex(([s,a])=>s==='p1' && /^move [1-4]( terastallize)?$/.test(a));
  assert(idx >= 2);
  const chosen = trace[idx].decision;
  const normal = chosen.action.replace(' terastallize','');
  const flip = chosen.action===normal ? normal + ' terastallize' : normal;
  chosen.alternatives = [{action:chosen.action,mean:.5,visits:24},{action:flip,mean:.5,visits:23}];
  let count = 0;
  const policy = (action?:string):Competitor => ({
    start(){ count++; },
    decide(o){ return {action:action ?? o.legal.find(x=>x.startsWith('move ')) ?? o.legal[0]}; },
    stop(){},
  });
  const original = structuredClone(log);
  const row = await probe(log,'p1','tera',trace,[policy(flip),policy(chosen.action)],
    {p1:policy(),p2:policy()});
  assert.equal(count,6);
  assert.equal(row.point?.treatment,flip);
  assert.equal(row.point?.reply,log.inputs[idx+1][1]);
  assert(row.outcomes?.every(x=>[0,.5,1].includes(x)));
  assert.deepEqual(log,original);
  await assert.rejects(probe(log,'p1','tera',trace,[policy('bad'),policy()],
    {p1:policy(),p2:policy()}),/legal engine order/);
});

test('the endgame table includes every paired start and reproduces the measured differential', () => {
  const file = join(__dirname, '../../benchmarks/research/decisions/point-last4k');
  const [metadata, ...rows] = readFileSync(file + '.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(metadata.revision, REVISION);
  assert.equal(metadata.mode, 'last');
  assert.equal(rows.length, metadata.pairs);
  for (const [i,legs] of rows.entries()) {
    assert.equal(legs[0].seed, metadata.seed+i);
    assert.deepEqual(legs.map((x:RecordLeg)=>x.side), ['p2','p1']);
    for (const leg of legs as RecordLeg[]) if (leg.point) {
      assert.match(leg.point.view,/^[0-9a-f]{64}$/);
      assert.deepEqual(leg.corrections,[0,0]);
      assert.equal(leg.suffixInputs?.length,2);
    }
  }
  const report = JSON.parse(readFileSync(file + '.json','utf8'));
  assert.deepEqual({...metadata,...summarize(rows)},report);
});
