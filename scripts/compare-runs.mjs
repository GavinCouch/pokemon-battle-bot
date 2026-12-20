// Compare two completed, matching seat-swapped benchmarks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import stats from '../dist/src/statistics.js';

function read(dir) {
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
  const pairs = readFileSync(join(dir, 'pairs.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  assert.equal(pairs.length, summary.pairs);
  assert.equal(summary.verifiedReplays, 2 * pairs.length);
  pairs.forEach((p, i) => assert.equal(p.seed, summary.seed + i));
  const expected = stats.pairedStats(pairs.map(p => p.games.map(g => g.score)));
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(summary[key], value, key);
  return {summary, pairs};
}
const [base, trial] = process.argv.slice(2).map(read);
assert(base && trial, 'Pass two local benchmark directories');
const {format, revision, seed, budgetMs, playerB} = base.summary;
for (const key of ['format', 'revision', 'seed', 'budgetMs', 'pairs']) {
  assert.equal(base.summary[key], trial.summary[key], key);
}
assert.equal(playerB.name, trial.summary.playerB.name);
console.log(JSON.stringify({format, revision, seed, budgetMs, opponent: playerB.name,
  ...stats.matchedComparison(base.pairs, trial.pairs)}, null, 2));
