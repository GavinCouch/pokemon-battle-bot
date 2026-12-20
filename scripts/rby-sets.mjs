// Estimate the Gen 1 generator's complete sets, including optional combos
// and mutually exclusive slots. No evaluation teams are used.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { Teams } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const ids = Object.keys(require('../.showdown/dist/data/random-battles/gen1/data.json')).sort();
const format = 'gen1randombattle';
const seed = 'gen5,93817793cbed526f';
const samples = 4096;
const generator = Teams.getGenerator(format, seed);
const species = {};
for (const id of ids) {
  const counts = new Map();
  for (let i = 0; i < samples; i++) {
    const s = generator.randomSet(id);
    const key = s.moves.slice().sort().join(' ');
    counts.set(key, 1 + (counts.get(key) ?? 0));
  }
  species[id] = [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => [n, k.split(' ')]);
}
const file = process.argv[2] ?? 'models/gen1.json';
writeFileSync(file, JSON.stringify({ format, revision, seed, samples, species }) + '\n');
console.log(file, ids.length, 'species and', ids.length * samples, 'independent draws');
