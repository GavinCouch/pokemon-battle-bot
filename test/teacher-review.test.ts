import assert from 'node:assert/strict';
import { test } from 'node:test';
import { match, play, type Side } from '../src/battle';
import { teachingFixture, testFixture } from '../src/formats';
import { replayTeacher } from '../src/teacher-review';

function sample() {
  const players = { p1: 'damage', p2: 'random' };
  const seed = 108;
  const roster = 401;
  const log = play(seed, players, undefined, 'gen9ou', teachingFixture(roster));
  const game = match(seed, players, log.format, log.fixture);
  const labels: {side: Side; action: string; search: boolean; fallback: boolean; probability?: number}[][] = [];
  let k = 0, batch = game.next();
  while (!batch.done) {
    const orders = batch.value.map(o => ({
      side: o.side, action: log.inputs[k++][1], fallback: false,
      search: !o.view.request.teamPreview && o.legal.length > 1,
    }));
    labels.push(orders);
    batch = game.next(orders.map(x => x.action));
  }
  return { log, labels, roster };
}

test('teacher teams are separate from all test pools even at domain boundaries', () => {
  const start = teachingFixture(0)[0];
  assert(testFixture(0)[1] < start);
  for (const pool of ['extended', 'mixed'] as const) assert(testFixture(499499999, pool)[1] < start);
  assert.deepEqual(teachingFixture(99_999_999), [2_199_999_998, 2_199_999_999]);
  for (const i of [-1, 0.5, NaN, 100_000_000]) assert.throws(() => teachingFixture(i));
});

test('teacher replay checks the real legal menu, batch boundaries, side and final events', () => {
  const { log, labels, roster } = sample();
  const counts = replayTeacher(log, labels, roster);
  assert.equal(counts.searched + counts.forced + counts.preview, log.inputs.length);
  assert(counts.searched > 0 && counts.preview === 2);
  assert.throws(() => replayTeacher(log, labels, log.seed), /teaching roster/);
  assert.throws(() => replayTeacher(log, labels.slice(1), roster), /orders|illegal|Mislabeled/);
  assert.throws(() => replayTeacher(log, [...labels, []], roster), /Extra teacher/);
  assert.throws(() => replayTeacher({ ...log, turns: log.turns + 1 }, labels, roster), /diverged/);
  const changed = structuredClone(labels);
  changed[1].reverse();
  assert.throws(() => replayTeacher(log, changed, roster), /Wrong side/);
  const shifted = structuredClone(labels);
  shifted[0].push(shifted[1].shift()!);
  assert.throws(() => replayTeacher(log, shifted, roster), /number of orders/);
});

test('a legal, otherwise unchanged replay cannot pass with suppressed search or spurious preview estimates', () => {
  const { log, labels, roster } = sample();
  const searched = labels.flat().find(d => d.search)!;
  searched.search = false;
  assert.throws(() => replayTeacher(log, labels, roster), /Mislabeled search/);
  searched.search = true;
  labels[0][0].probability = 0.5;
  assert.throws(() => replayTeacher(log, labels, roster), /unsearched/);
});
