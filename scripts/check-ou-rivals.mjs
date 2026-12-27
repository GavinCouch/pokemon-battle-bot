// Recompute the rival study from the public two-seat results. This works
// offline without access to an opponent, teams, saved weights or replays.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {matchedComparison, pairedStats} = require('../dist/src/statistics.js');
const report = JSON.parse(readFileSync(new URL('../docs/ou-rivals.json',import.meta.url)));
const arms = ['reference', 'shipped', 'trial', 'evidenceOnly'];
const contrasts = arms.flatMap((arm,i)=>arms.slice(i+1).map(other=>[arm,other]));
const check = (actual, expected, fields) => {
  for (const f of fields) assert.deepEqual(actual[f],expected[f],f);
};
const scores = { W:1, L:0, T:0.5 };
const seeds = new Set();
const groups = new Map();
function verify(result, rows) {
  for (const arm of arms) {
    const stats = pairedStats(rows[arm].map(r=>r.games.map(g=>g.score)));
    check(stats,result.estimates[arm],['games','wins','ties','losses','score','score95']);
  }
  for (const [before,after] of contrasts) {
    const key = after + 'Minus' + before[0].toUpperCase() + before.slice(1);
    const measured = matchedComparison(rows[before],rows[after]);
    check(measured,result.comparisons[key],['delta','delta95','improved','worsened','same']);
  }
}
for (const b of report.blocks) {
  const rows = {};
  if (!groups.has(b.rival)) groups.set(b.rival,Object.fromEntries(arms.map(k=>[k,[]])));
  for (const arm of arms) {
    const {seats} = b.trials[arm];
    assert.equal(seats.length,2*b.pairs);
    assert(/^[WLT]+$/.test(seats));
    rows[arm] = Array.from({length:b.pairs},(_,i)=>({
      seed:b.seed+i,
      games:[0,1].map(side=>({score:scores[seats[2*i+side]]})),
    }));
    groups.get(b.rival)[arm].push(...rows[arm]);
  }
  for (const {seed} of rows.reference) {
    assert(!seeds.has(seed));
    seeds.add(seed);
  }
  verify({estimates:b.trials,comparisons:b.comparisons},rows);
}
for (const [rival,rows] of groups) verify(report.pooled[rival],rows);
assert.equal(seeds.size,240);
assert.equal(report.blocks.length,4);
assert.equal(groups.size,2);
assert.equal(report.totals.games, seeds.size * 2 * arms.length);
assert.equal(report.trainingCredit,0);
console.log('Matched scores and paired intervals reproduced for', seeds.size * 2 * arms.length, 'games.');
