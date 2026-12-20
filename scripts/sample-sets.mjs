// Draw training teams independently of every benchmark seed. Keep each
// observed set intact, including correlated move, item and ability choices.
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';

const require = createRequire(import.meta.url);
const { Teams, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const format = process.argv[4] ?? 'gen9randombattle';
assert(['gen9ou', 'gen9randombattle'].includes(format));
const ou = format === 'gen9ou';
const seed = ou ? 'gen5,2018267e5c948a31' : 'gen5,0356957f8cd8ac16';
const size = Number(process.argv[2] || 500000);
assert(Number.isSafeInteger(size) && size > 0);
const generator = Teams.getGenerator(ou ? 'gen9battlefactory' : format, seed);
if (ou) generator.factoryTier = 'OU';
const validator = ou ? TeamValidator.get(format) : null;
let rejected = 0;
const data = new Map();
const stats = s => ['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map(k => s[k]);
for (let i = 0; i < size;) {
  const team = generator.getTeam();
  assert.equal(team.length, 6);
  // Factory sets can lag behind current bans and event restrictions.
  // Apply the same filter to training samples and the actual match pool.
  if (validator?.validateTeam(team)) {
    assert(++rejected < 50 * size, 'Unable to draw enough legal OU teams');
    continue;
  }
  i++;
  const ids = team.map(s => toID(s.species));
  for (const [slot, set] of team.entries()) {
    const id = ids[slot];
    if (!data.has(id)) data.set(id, { sets: new Map(), partners: new Map(), total: 0 });
    const record = data.get(id);
    if (ou) assert(set.nature && set.level === 100);
    const key = JSON.stringify([
      set.level, toID(set.ability), toID(set.item), set.teraType,
      set.moves.slice().sort(), stats(set.evs), stats(set.ivs), ...(ou ? [set.nature] : []),
    ]);
    record.sets.set(key, 1 + (record.sets.get(key) ?? 0));
    for (const partner of ids) {
      if (partner !== id) record.partners.set(partner, 1 + (record.partners.get(partner) ?? 0));
    }
    record.total++;
  }
  if (i % 10000 === 0) console.error(i, 'teams sampled');
}
const names = [...data.keys()].sort();
const species = {};
let distinct = 0;
for (const id of names) {
  const { sets, partners, total } = data.get(id);
  distinct += sets.size;
  species[id] = {
    total, sets: [...sets].sort((a,b) => b[1] - a[1]).map(([key, n]) => [n, ...JSON.parse(key)]),
    partners: names.map(name => partners.get(name) ?? 0),
  };
}
const file = process.argv[3] ?? (ou ? 'models/ou.json.gz' : 'models/sets.json.gz');
mkdirSync(dirname(file), { recursive: true });
const output = gzipSync(JSON.stringify({ format, revision, seed, size, ...(ou && { rejected }), names, species }), { level: 9 });
writeFileSync(file, output);
console.log({ file, size, rejected, species: names.length, distinct, bytes: output.length });
