import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {pairedStats} from '../src/statistics';
import {pairDistribution} from './pair-distribution';

const field = JSON.parse(readFileSync('docs/ou-combined-field.json', 'utf8'));
const payload = readFileSync('docs/ou-teacher-direct.json');
const short = JSON.parse(payload.toString());
const report = readFileSync('docs/ou-combined-field.md', 'utf8');
const panels = ['long-standard', 'long-mixed'];

function seats(scores: number[]) {
  assert.equal(scores.length, 512);
  return Array.from({length: 256}, (_, k) => scores.slice(2*k, 2*k+2));
}

function close(actual: number, expected: number) {
  assert(Math.abs(actual - expected) < 1e-9);
}

test('long clock trials keep seat pairs, approved model, fixture identity and clock debits', () => {
  assert.equal(field.qualification, createHash('sha256').update(payload).digest('hex'));
  assert.equal(short.eligibleForField, true);
  assert.equal(field.main, short.main);
  assert.equal(field.model, short.model);
  assert.equal(field.revision, short.original);
  assert.equal(field.upstream, short.upstream);
  const occupied = new Set<number>();
  function reserve(seed: number) {
    assert(Number.isSafeInteger(seed) && !occupied.has(seed));
    occupied.add(seed);
  }
  for (const arm of short.arms) {
    for (const [k, fixture] of arm.fixtures.entries()) {
      reserve(arm.seed+k);
      reserve(fixture);
    }
  }
  assert.equal(occupied.size, 4000);
  assert.deepEqual(Object.keys(field.blocks), panels);
  let orders = 0, events = 0;
  for (const [panel, id] of panels.entries()) {
    const block = field.blocks[id];
    const planned = field.schedule[panel];
    for (const k of ['seed','pool','pairs','workers','limit','rival','buffer']) {
      assert.equal(block[k], planned[k]);
    }
    assert.equal(planned.id, id);
    assert.deepEqual([block.pairs,block.workers,block.limit,block.rival,block.buffer],
      [256,16,250,'direct',0]);
    assert.equal(block.fixtures.length, 256);
    for (const [k, fixture] of block.fixtures.entries()) {
      reserve(block.seed+k);
      reserve(fixture);
    }
    assert.deepEqual(Object.keys(block.arms), ['trial']);
    const a = block.arms.trial;
    assert.equal(a.verified, 512);
    assert.equal(a.unavailable + a.parity.mismatches + a.parity.rejections, 0);
    assert(a.files.a.includes(field.model) && !a.files.b.includes(field.model));
    assert.match(a.orderedLegs, /^[WDL]{512}$/);
    assert.equal(a.measures.length, 2);
    events += a.parity.messages;
    const late = new Set<number>();
    for (const p of a.measures) {
      assert.equal(p.clock.decisions, p.state.requests+512);
      assert(p.state.typeChecks > 0 && p.state.hiddenChecks > 0 && p.state.actualPlayerHiddenChecks > 0);
      orders += p.clock.decisions;
      assert.equal(p.clock.overBudget, p.lateOrders.length);
      assert.equal(p.innerLate, p.clock.overBudget);
      assert.equal(p.fallbacks, 0);
      assert.deepEqual(p.fallbackOrders, []);
      for (const k of p.lateOrders) {
        assert(Number.isInteger(k) && k>=0 && k<512);
        late.add(k);
      }
    }
    assert.equal(late.size, a.affectedGames);
    const raw = [...a.orderedLegs].map(x => x==='W' ? 1 : x==='L' ? 0 : .5);
    const adverse = raw.map((x,k) => late.has(k) ? 0 : x);
    assert.deepEqual(pairedStats(seats(raw)), a.score);
    assert.deepEqual(block.effects.full, a.score);
    assert.deepEqual(block.effects.boundary, pairedStats(seats(adverse)));
    for (const [k, sample] of [raw,adverse].entries()) {
      const [low,high] = pairDistribution(seats(sample)).interval;
      const registered = k ? block.effects.boundary : block.effects.full;
      assert.equal(low>0.5, panel===0);
      assert(low<=registered.score && high>=registered.score);
      // The published estimates are rounded to six decimal places.
      // Count any difference in whole games before comparing the bounds.
      assert.equal(Math.round(registered.score95[0] * 512) - low * 512, panel);
      assert.equal(Math.round(registered.score95[1] * 512), high * 512);
      if (panel===1) assert(report.includes((low*100).toFixed(3)+'%'));
    }
  }
  assert.deepEqual(field.dual, {games:1024,orders,events,rejections:0,credit:0});
  assert.deepEqual([orders,events], [98270,474327]);
  assert.deepEqual(field.pins, [{panels,...field.dual}]);
  for (const [metric,flag] of [['full','longPointCheck'],['boundary','longAdversePointCheck']]) {
    assert.equal(field[flag], panels.every(id => field.blocks[id].effects[metric].score>.5));
  }
});

test('the interrupted rival comparison has no paired score or candidate games', () => {
  assert.equal(field.schedule.length, 12);
  const ids = new Set<string>();
  for (const [n, block] of field.schedule.entries()) {
    assert.equal(block.seed, 281010000+10000*n);
    assert.equal(block.checked, panels.includes(block.id));
    assert(!ids.has(block.id));
    ids.add(block.id);
  }
  assert.equal(field.allPanelsChecked, false);
  assert.deepEqual(field.combined, {});
  assert.deepEqual(field.unfinishedArms, {'alakazam-a':{done:[],partial:['shipped'],pending:['trial']}});
  const r = field.interruption;
  assert.equal(r.arm, 'alakazam-a-shipped');
  assert.equal(r.status, 'stopped');
  assert.equal(r.completedSeats, r.paired*2+r.single);
  assert.equal(r.completedSeats+r.missing, 2*field.schedule[2].pairs);
  assert.deepEqual([r.completedSeats,r.orders,r.events,r.rejected], [145,10406,51087,0]);
  assert.deepEqual(r.fallbacks, [0,4]);
  assert.deepEqual([r.credit,r.modelGames,r.scored,r.release], [0,0,false,false]);
  assert.deepEqual([field.defaultChanged,field.release,field.trainingCredit], [false,false,0]);
  assert.equal(r.controls.requests, 5323);
  assert(r.controls.changedChoices <= r.controls.correctedViews);
  assert.equal(r.controls.remainingFallbacks, 0);
});

test('forecast diagnostics preserve per-game weights, sides and calibration error', () => {
  let games = 0;
  for (const [i, key] of ['standard','unfamiliar',...panels].entries()) {
    const p = field.reliability[key];
    const source = i<2 ? short.arms[i].raw : field.blocks[key].effects.full;
    assert.equal(p.games, source.games);
    assert.equal(p.ms, i<2 ? 50 : 250);
    assert.equal(p.pool, i%2 ? 'mixed' : 'extended');
    games += p.games;
    close(p.combined.actual, (source.wins+source.ties/2)/p.games);
    close(p.guided.actual + p.combined.actual, 1);
    close(p.change.mean, p.combined.brier - p.guided.brier);
    assert(p.change.paired95[0] <= p.change.mean && p.change.mean <= p.change.paired95[1]);
    if (i>=2) close(p.combined.brier, field.blocks[key].arms.trial.brier);
    for (const data of [p.combined,p.guided]) {
      assert(data.brier>=0 && data.brier<=1 && data.observed>=p.games);
      assert.equal(data.bins.length,10);
      let mass = 0, err = 0, model = 0, observed = 0;
      for (const [k,b] of data.bins.entries()) {
        if (!b) continue;
        assert(b.mass>0 && b.reported>=k/10 && b.reported<=(k+1)/10);
        assert(b.actual>=0 && b.actual<=1);
        mass += b.mass;
        err += b.mass*Math.abs(b.reported-b.actual);
        model += b.mass*b.reported;
        observed += b.mass*b.actual;
      }
      close(mass,1);
      close(model,data.predicted);
      close(observed,data.actual);
      close(model-observed,data.bias);
      close(err,data.absoluteBinError);
    }
  }
  assert.equal(games, 5024);
});
