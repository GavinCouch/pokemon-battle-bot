import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { matchedComparison, pairedStats } from '../src/statistics';

const rows = JSON.parse(readFileSync(join(__dirname, '../../benchmarks/research/reasoning/scores.json'),'utf8'));
type Sample = {
  seats:string; score:number; ci:number[]; rate:number; a:number[]; b:number[];
  unavailable:number; events:number; requests:number[]; hidden:number[]; eligible:number;
  brier:number; changes:number[];
};

function audit(seed:number, pairs:number, sample:Sample) {
  assert(sample.seats.length === 2*pairs && /^[LDW]+$/.test(sample.seats));
  const games = Array.from({length:pairs},(_,i)=>[...sample.seats.slice(2*i,2*i+2)].map(k=>'LDW'.indexOf(k)/2));
  const summary = pairedStats(games);
  assert.equal(sample.score,summary.score);
  assert.deepEqual(sample.ci,summary.score95);
  assert(sample.rate > 0 && sample.events > 0 && sample.unavailable === 0);
  assert(sample.requests.length === 2 && sample.hidden.length === 2);
  for (const [i,clock] of [sample.a,sample.b].entries()) {
    const [decisions, over, median, p95, fallback] = clock;
    assert(over >= 0 && over <= decisions && median > 0 && p95 >= median && fallback === 0);
    assert.equal(sample.requests[i], decisions - summary.games);
    assert(sample.hidden[i] > 0 && sample.hidden[i] <= sample.requests[i]);
  }
  assert(sample.brier >= 0 && sample.brier <= 1 && sample.eligible <= sample.requests[0]);
  assert(sample.changes[0] >= 0 && sample.changes[0] <= sample.changes[1]);
  return games.map((g,i)=>({seed:seed+i,games:g.map(score=>({score}))}));
}

test('all diagnostic seat outcomes reproduce the paired intervals, with shared controls counted once', () => {
  assert.equal(rows.length,19);
  const blocks = new Map<string,Sample>();
  for (const row of rows) {
    const {seed, pairs, control, trial, variant, stage, style, forecast, strategy} = row;
    const before = audit(seed,pairs,control);
    const after = audit(seed,pairs,trial);
    const paired = matchedComparison(before,after);
    assert.equal(row.delta,paired.delta);
    assert.deepEqual(row.ci,paired.delta95);
    assert(forecast[0] <= strategy[0] && strategy[0] <= trial.eligible);
    assert(forecast[1] >= 0 && forecast[1] <= 2 && strategy[2] >= 0 && strategy[2] <= 1);
    if (stage === 'guarded') assert(strategy[4] > 0 && strategy[4] <= 1);
    const prefix = [stage,style,seed].join('/');
    const base = prefix + '/base';
    if (blocks.has(base)) assert.deepEqual(blocks.get(base),control);
    blocks.set(base,control);
    assert(!blocks.has(prefix + '/' + variant));
    blocks.set(prefix + '/' + variant,trial);
  }
  assert.equal(blocks.size,36);
  assert.equal([...blocks.values()].reduce((n,b)=>n+b.seats.length,0),1728);
});
