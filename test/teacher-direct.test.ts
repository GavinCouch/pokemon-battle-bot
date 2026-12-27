import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {pairedStats} from '../src/statistics';
import {pairDistribution} from './pair-distribution';

const direct = JSON.parse(readFileSync('docs/ou-teacher-direct.json', 'utf8'));
const source = readFileSync('docs/ou-teacher-play.json');
const screen = JSON.parse(source.toString());
const original = JSON.parse(readFileSync('docs/ou-teacher.json', 'utf8'));
const report = readFileSync('docs/ou-teacher-direct.md', 'utf8');

test('conditional intervals preserve seats, ties, gaps and nonzero minimum scores', () => {
  const cases = [
    [[1, 0]], [[.5, .5], [0, 1]], [[0, 0], [1, 1]],
    [[1, .5], [0, .5], [1, 1], [.5, .5]],
    [[0, .5], [1, .5], [0, 0], [1, 1], [.5, .5]],
  ];
  for (const pairs of cases) {
    const n = pairs.length;
    let sums = [0];
    for (let d = 0; d < n; d++) sums = sums.flatMap(s => pairs.map(([x, y]) => s + 2 * (x + y)));
    sums.sort((a, b) => a - b);
    const {counts, offset, interval} = pairDistribution(pairs);
    assert.equal(offset, sums[0]);
    assert.equal(offset + counts.length - 1, sums.at(-1));
    assert.deepEqual(counts, counts.map((_, i) => BigInt(sums.filter(s => s === offset + i).length)));
    assert.deepEqual(interval, [1, 39].map(p => sums[Math.ceil(p * sums.length / 40) - 1] / (4 * n)));
  }
  for (const source of [[], [[.5]], [[-1, 0]], [[1, .25]], [[1, NaN]], [[0, 1, 1]]]) {
    assert.throws(() => pairDistribution(source));
  }
});

test('the independent clocks evaluate only the preselected pooled network', () => {
  const d = direct;
  assert.equal(d.schema, 'ou-fixed-pooled-v1');
  assert.equal(d.release, false);
  assert.equal(d.credit, 0);
  assert.equal(screen.eligibility.permitted, true);
  assert.equal(d.model, screen.model);
  assert.equal(d.proof, createHash('sha256').update(source).digest('hex'));
  assert.match(d.commands, /^[a-f0-9]{64}$/);
  assert.equal(d.main, original.main);
  assert.equal(d.original, original.testRevision);
  assert.equal(d.upstream, '3d04c821e98f0eb57591433cd517e0a25963319e');
  assert.deepEqual([d.dual.games, d.dual.rejections, d.dual.credit], [4000, 0, 0]);
  assert(d.nativeMessages > 0 && d.dual.events > 0);
  assert.equal(d.arms.length, 2);
  let orders = 0, messages = 0;
  const used = new Set<number>();
  for (const p of [screen.panels.ordinary, screen.panels.guests]) {
    for (const [i, id] of p.fixtures.entries()) {
      used.add(id);
      used.add(p.seed + i);
    }
  }
  assert.equal(used.size, 2048);
  for (const [index, t] of d.arms.entries()) {
    assert.deepEqual([t.tag, t.pool], index ? ['unfamiliar', 'mixed'] : ['standard', 'extended']);
    assert.deepEqual([t.pairs, t.budget, t.workers, t.fallbacks, t.unavailable, t.exactReplay],
      [1000, 50, 16, 0, 0, 2000]);
    assert.equal(t.fixtures.length, t.pairs);
    for (const [i, id] of t.fixtures.entries()) {
      if (i) assert(id > t.fixtures[i - 1]);
      for (const key of [id, t.seed + i]) {
        assert(Number.isSafeInteger(key) && !used.has(key));
        used.add(key);
      }
    }
    messages += t.messages;
    assert.equal(t.checks.length, 2);
    for (const seat of t.checks) {
      assert(seat.requests > 0 && seat.hiddenChecks > 0 && seat.typeChecks > 0);
      assert(seat.simulations > 0 && seat.gameBrier >= 0 && seat.gameBrier <= 1);
      const [median, tail, max] = seat.quantiles;
      assert(median > 0 && median <= tail && tail <= max);
      orders += seat.requests + t.exactReplay;
    }
    const total = t.checks[0].overruns + t.checks[1].overruns;
    const late = new Set<number>(t.affected);
    assert.equal(late.size, t.affected.length);
    assert(late.size <= total && (late.size > 0 || total === 0));
    for (const game of late) assert(Number.isSafeInteger(game) && game >= 0 && game < 2000);
    assert.match(t.legs, /^[WLD]{2000}$/);
    const points = (j: number, strict: boolean) => strict && late.has(j) ? 0 :
      t.legs[j] === 'W' ? 1 : t.legs[j] === 'D' ? .5 : 0;
    const pairs = (strict: boolean) => Array.from({length: 1000}, (_, i) =>
      [points(2 * i, strict), points(2 * i + 1, strict)]);
    assert.deepEqual(pairedStats(pairs(false)), t.raw);
    assert.deepEqual(pairedStats(pairs(true)), t.stressed);
    const exact = [false, true].map(s => pairDistribution(pairs(s)).interval
      .map(x => (100 * x).toFixed(3)).join('–') + '%');
    const title = index ? 'Mixed' : 'Extended';
    assert(report.split('\n').includes('| ' + title + ' | ' + exact.join(' | ') + ' |'));
    assert.equal(t.passes, t.raw.score95[0] > .5 && t.stressed.score95[0] > .5);
  }
  assert.equal(used.size, 6048);
  assert.equal(d.dual.orders, orders);
  assert.equal(d.nativeMessages, messages);
  assert.equal(d.eligibleForField, d.arms[0].passes && d.arms[1].passes);
});
