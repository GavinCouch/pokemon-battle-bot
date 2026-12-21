// Four games for each independent opponent. Only the team changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const { matchedComparison } = createRequire(import.meta.url)('../dist/src/statistics.js');
const [baseline, candidate] = process.argv.slice(2);
const read = (d, file) => readFileSync(join(d, file), 'utf8').trim();
const base = JSON.parse(read(baseline, 'summary.json'));
const trial = JSON.parse(read(candidate, 'summary.json'));
if (base.pool === 'evolved') assert.equal(trial.pool,'counterplay');
else {
  assert.equal(base.pool, 'selected');
  assert.equal(trial.pool, 'evolved');
}
for (const key of ['format','revision','seed','pairs','budgetMs','cpu','workers','node']) {
  assert.equal(base[key], trial[key], key);
}
const rows = d => read(d, 'pairs.jsonl').split('\n').map(line => JSON.parse(line));
const result = matchedComparison(rows(baseline), rows(candidate));
assert.equal(result.pairs, base.pairs);
assert.equal(result.before, base.score);
assert.equal(result.after, trial.score);
console.log(JSON.stringify(result, null, 2));
