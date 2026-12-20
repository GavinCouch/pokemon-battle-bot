import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Teams } = require('#showdown');
const { teamSamples, loadTeamSample, sampleBase, sampleID } = require('../dist/src/sample-teams.js');
const { testFixture } = require('../dist/src/formats.js');
const counts = {};
const seen = new Set();
for (const [i, sample] of teamSamples.entries()) {
  const sets = Teams.unpack(loadTeamSample(sampleBase + i));
  assert(sets.length === 6 && sets.every(s => s.moves.length === 4 && s.teraType));
  const key = sets.map(m => m.species).sort().join('/');
  assert(!seen.has(key));
  seen.add(key);
  for (const set of sets) {
    const n = Object.values(set.evs).filter(x => x > 0).length;
    counts[n] = (counts[n] ?? 0) + 1;
  }
  console.log(sample.name, sample.id, 'validated');
}
const totals = teamSamples.map(() => 0);
const opponents = new Set();
for (let seed = 95100000; seed < 95101000; seed++) {
  const [sample, opponent] = testFixture(seed, 'pokerus-teams');
  totals[sample - sampleBase]++;
  opponents.add(opponent);
}
assert.equal(opponents.size, 1000);
assert(totals.every(n => n === 142 || n === 143));
console.log({ sampleID, evStats: counts, totals });
