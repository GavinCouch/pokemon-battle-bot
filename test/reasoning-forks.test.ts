import assert from 'node:assert/strict';
import test from 'node:test';
import { match, play, replay, type Side } from '../src/battle';
import { testFixture } from '../src/formats';
import type { Reading } from '../src/forks';
import { chanceEvents, firstWindow, review, sampleStrata, stratifiedReview, summarize } from '../src/reasoning-forks';

const seed = 8496432; // Existing format-test fixture, no new evaluation seats.
const players = {p1:'damage',p2:'damage'};
const fixture = testFixture(seed,'extended');
const source = play(seed,players,undefined,'gen9ou',fixture);
function mock() {
  const trace: Reading[] = source.inputs.map(([side,action]) => ({side,decision:{action}}));
  const game = match(seed,players,'gen9ou',fixture);
  try {
    const preview = game.next();
    assert(!preview.done);
    const first = game.next(source.inputs.slice(0,2).map(x=>x[1]));
    assert(!first.done && first.value.length === 2);
    for (const [i,offer] of first.value.entries()) {
      const d = trace[2+i].decision;
      const alt = offer.legal.find(order => order !== d.action)!;
      assert(alt && d.action.startsWith('move '));
      // The action actually taken need not be ranked first.
      d.alternatives = [{action:alt,mean:.52,visits:12},{action:d.action,mean:.51,visits:9}];
      d.probability = .5;
      Object.assign(d,{reasoning:{forecast:{move:.6,tera:.3,switch:.1}}});
    }
    return trace;
  } finally { game.return(undefined as never); }
}

test('freeze the opportunity before reading the simultaneous reply, the outcome or later trace', () => {
  for (const side of ['p1','p2'] as const) {
    const trace = mock(), log = structuredClone(source);
    const point = firstWindow(log,side,trace,1);
    assert(point && point.offset === 2 && point.turn === 1);
    const other = log.inputs[2][0] === side ? 3 : 2;
    const fail = () => { throw Error('Information leak'); };
    Object.defineProperty(log,'winner',{get:fail});
    Object.defineProperty(log,'events',{get:fail});
    for (const i of [other,4]) {
      Object.defineProperty(trace,i,{get:fail});
      Object.defineProperty(log.inputs,i,{get:fail});
    }
    assert.deepEqual(firstWindow(log,side,trace,1),point);
    assert.equal(point.alternative.mean,.52);
    assert.equal(point.original.mean,.51);
  }
});

test('controlled chance forks recheck exact orders, stay local and never overwrite a source', () => {
  const trace = mock();
  const saved = structuredClone({source,trace});
  const rows = (['p1','p2'] as Side[]).map(side => review(source,side,trace,1,2));
  for (const row of rows) {
    const w = row.window;
    assert(w);
    const reply = source.inputs.slice(2,4).find(([side])=>side!==row.side)![1];
    for (const pair of [w.fixed,...w.chance,...w.response]) {
      assert.equal(pair.played.reply,pair.alternative.reply);
      if (!pair.fresh) assert.equal(pair.played.reply,reply);
      assert.equal(pair.delta,pair.alternative.score-pair.played.score);
    }
    assert.notEqual(w.chance[0].played.events,w.chance[1].played.events);
    assert.deepEqual(w.chance.map(x=>x.draw),w.response.map(x=>x.draw));
  }
  assert.deepEqual(rows[0],review(source,'p1',trace,1,2));
  assert.deepEqual({source,trace},saved);
  replay(source);
  const report = summarize(rows);
  assert.equal(report.starts,2);
  assert.equal(report.selected,2);
  assert.equal(report.replayedBranches,20);
  assert.equal(report.estimate.brier,.25);
  assert.equal(report.response.count,2);
  assert.deepEqual(report.estimate.bins,[{from:.4,count:2,mean:.5,observed:.5}]);
  assert.equal(report.response.calibration[0].bins[0].count,2);
  const expected = rows.reduce((sum,r)=>sum+(r.window!.observed==='move' ? .26 : .86),0)/2;
  assert(Math.abs(report.response.brier! - expected) < 1e-8);
  assert(report.teacherQueue.every(q => !('result' in q) && !('reply' in q) && !('delta' in q)));
  assert.throws(()=>summarize([rows[0],rows[0]]));
});

test('unvisited options and missing forecasts cannot become evidence', () => {
  const trace = mock();
  trace[2].decision.alternatives![0].visits=0;
  trace[3].decision.fallback=true;
  const rows = (['p1','p2'] as Side[]).map(side => review(source,side,trace,1,1));
  const report = summarize(rows);
  assert.equal(report.selected,0);
  assert.equal(report.estimate.brier,null);
  assert.deepEqual(report.estimate.bins,[]);
  assert.throws(()=>firstWindow(source,'p1',trace,1,'mixed'));
  assert.equal(report.response.brier,null);
  assert.equal(report.alternativeMinusPlayed.fixed,null);
  const bad = mock();
  Object.assign(bad[2].decision,{reasoning:{forecast:{move:.9,tera:.6,switch:.2}}});
  assert.throws(()=>firstWindow(source,'p1',bad,1), /sum to one/);
  bad[2].decision.action = 'bad';
  assert.throws(()=>review(source,'p1',bad,1,1),/Stale trace/);
  assert.throws(()=>review(source,'p1',trace,1,0));
});

test('changing future chance leaves both initial offers unchanged and sends no reseed event', () => {
  const game = match(seed,players,'gen9ou',fixture);
  const fork = match(seed,players,'gen9ou',fixture,undefined,{offset:2,draw:3});
  try {
    assert.deepEqual(game.next(),fork.next());
    const leads = source.inputs.slice(0,2).map(x=>x[1]);
    assert.deepEqual(game.next(leads),fork.next(leads));
    const next = fork.next(source.inputs.slice(2,4).map(x=>x[1]));
    assert(!next.done && next.value.every(o=>o.view.events.every(line=>!line.includes('RNG was reset'))));
  } finally { game.return(undefined as never); fork.return(undefined as never); }
  assert.throws(()=>match(seed,players,'gen9ou',fixture,undefined,{offset:2,draw:-1}).next());
  const marked = {...source,chanceFork:{offset:2,draw:0}};
  assert.throws(()=>replay(marked),/Replay diverged/);
});

test('screen only explicit miss, critical and full paralysis events', () => {
  assert.deepEqual(chanceEvents(['|-status|p1a: Example|par','|cant|p1a: Example|slp',
    '|move|p1a: Example|Thunder|p2a: Example','|-immune|p1a: Example']),[]);
  assert.deepEqual(chanceEvents(['|-crit|p1a: Example','|-miss|p2a: Example','|-crit|p1a: Example',
    '|cant|p1a: Example|par']),['critical','miss','paralysis']);
});

test('positive inclusion, exact population weights, no repeats even at singleton strata', () => {
  for (let n=2;n<=18;n++) for (let marked=0;marked<=n;marked++) for (let take=2;take<=n;take++) {
    const flags=Array.from({length:n},(_,i)=>i<marked);
    const picks=sampleStrata(flags,take,seed,'p1',2);
    assert.equal(picks.length,take);
    assert.equal(new Set(picks.map(x=>x.draw)).size,take);
    const nMarked=picks.filter(x=>x.flag).length;
    assert(nMarked>=Math.min(marked,Math.ceil(take/2)));
    for (const x of picks) {
      assert.equal(x.flag,flags[x.draw]);
      assert(x.inclusion>0 && x.inclusion<=1);
      assert.equal(x.inclusion,x.flag ? nMarked/marked : (take-nMarked)/(n-marked));
      assert(Math.abs(x.weight*x.inclusion-1/n)<1e-12);
    }
    const gain=picks.reduce((sum,x)=>sum+x.weight*(x.flag ? 1 : -1),0);
    assert(Math.abs(gain-(2*marked/n-1))<1e-12);
  }
  const flags=Array.from({length:20},(_,i)=>i<2);
  const picks=sampleStrata(flags,4,seed,'p2',2);
  assert.deepEqual(picks,sampleStrata(flags,4,seed,'p2',2));
  assert.equal(picks.filter(x=>x.flag).length,2);
  assert.throws(()=>sampleStrata(flags,1,seed,'p2',2));
  assert.throws(()=>sampleStrata(flags,21,seed,'p2',2));
});

test('a census reproduces the unstratified fixed-reply experiment under the exact same chances', () => {
  const trace=mock(), original=structuredClone({trace,source});
  const census=stratifiedReview(source,'p2',trace,1,4,4).window;
  const uniform=review(source,'p2',trace,1,4).window;
  assert(census && uniform);
  assert.equal(census.view,uniform.view);
  assert.equal(census.offset,uniform.offset);
  census.trials.forEach(x=>{
    assert.equal(x.inclusion,1);
    assert.equal(x.weight,.25);
    const pair=uniform.chance[x.draw];
    const screen=census.screens[x.draw];
    assert.equal(x.flag,!!(screen.played.labels.length || screen.alternative.labels.length));
    assert.deepEqual(x.played,pair.played);
    assert.deepEqual(x.alternative,pair.alternative);
    assert.equal(x.played.reply,uniform.fixed.played.reply);
    assert.equal(x.alternative.reply,uniform.fixed.played.reply);
  });
  assert.equal(census.weightedDelta,uniform.chance.reduce((s,x)=>s+x.delta,0)/4);
  assert.deepEqual({trace,source},original);
  assert.equal(stratifiedReview(source,'p2',trace,2000,4,2).window,null);
});
