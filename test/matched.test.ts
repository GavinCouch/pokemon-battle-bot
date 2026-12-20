import assert from 'node:assert/strict';
import test from 'node:test';
import { matchedComparison as compare } from '../src/statistics';

function pair(seed: number, a: number, b: number) {
  return { seed, games: [{ score: a }, { score: b }] };
}

test('a seat swap within a seed cancels before resampling', () => {
  const before = [pair(9, 1, 0), pair(10, .5, .5)];
  const after = [pair(9, 0, 1), pair(10, .5, .5)];
  assert.deepEqual(compare(before, after), {
    pairs: 2, gamesPerVersion: 4, before: .5, after: .5, delta: 0, delta95: [0, 0],
    replicates: 10_000, degenerate: true, improved: 1, worsened: 1, same: 2,
    improvedPairs: 0, worsenedPairs: 0, evenPairs: 2,
  });
});

test('measure the change on matching seats and preserve draws', () => {
  const baseline = [pair(3, 0, 0), pair(4, 1, .5)];
  const trial = [pair(3, 1, .5), pair(4, 0, .5)];
  const result = compare(baseline, trial);
  assert.equal(result.delta, .125);
  assert.deepEqual(result.delta95, [-.5, .75]);
  assert.equal(result.improvedPairs, 1);
  assert.equal(result.worsenedPairs, 1);
  assert.throws(() => compare([], []));
  assert.throws(() => compare(baseline, trial.slice(1)));
  assert.throws(() => compare(baseline, [...trial].reverse()));
  assert.throws(() => compare([trial[0], trial[0]], [trial[0], trial[0]]));
  assert.throws(() => compare(baseline, [pair(3, 2, .5), trial[1]]));
});
