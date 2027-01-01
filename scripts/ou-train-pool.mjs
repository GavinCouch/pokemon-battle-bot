// Independent streams for local constructed OU self-play. No match
// fixtures, player logs or evaluation seeds are reused.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, PRNG, Teams, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const [file, split, count, format = 'gen9ou'] = process.argv.slice(2);
assert(file && ['train', 'dev'].includes(split), 'Specify output file then train or dev');
assert(['gen9ou', 'gen9championsou'].includes(format), 'Unsupported format ' + format);
const size = Number(count || (split === 'dev' ? 2048 : 16384));
assert(Number.isSafeInteger(size) && size > 0 && size <= 100000);
const seeds = {
  gen9ou: { train: 'gen5,492eb43c313a36ec', dev: 'gen5,63c0d2a2487c908a' },
  gen9championsou: { train: 'gen5,8e41c7b92a0f63d5', dev: 'gen5,5b19f0d4c83e72a1' },
};
const seed = seeds[format][split];
const validator = TeamValidator.get(format);
const teams = [];
let rejected = 0;
if (format === 'gen9ou') {
  const generator = Teams.getGenerator('gen9battlefactory', seed);
  generator.factoryTier = 'OU';
  while (teams.length < size) {
    const team = generator.getTeam();
    const copy = Teams.unpack(Teams.pack(team));
    if (!copy || copy.length !== 6 || validator.validateTeam(copy)) {
      assert(++rejected <= size * 50, 'Too many invalid teams');
      continue;
    }
    teams.push(Teams.export(copy));
  }
} else {
  // Sample real Smogon gen9championsou-1630 metagame teams directly from the
  // pinned usage table, weighted by ladder usage and enforcing Species Clause,
  // Item Clause, and at most one Mega Evolution per roster (~95% bring a Mega).
  const dex = Dex.forFormat(format);
  const rng = new PRNG(seed);
  const usageFile = JSON.parse(gunzipSync(readFileSync('models/champions-ou-usage.json.gz')));
  assert.equal(usageFile.format, format);
  assert.equal(usageFile.revision, revision);
  const statKeys = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
  const toSet = (speciesName, row) => {
    const [, level, ability, item, , moves, evs, ivs, nature] = row;
    return {
      name: speciesName,
      species: speciesName,
      ability,
      item,
      moves,
      nature: nature || 'Serious',
      evs: Object.fromEntries(statKeys.map((k, i) => [k, evs[i] ?? 0])),
      ivs: Object.fromEntries(statKeys.map((k, i) => [k, ivs[i] ?? 31])),
      level,
    };
  };
  const megaPool = [];
  const regularPool = [];
  for (const [id, entry] of Object.entries(usageFile.species)) {
    const sp = dex.species.get(id);
    if (!sp.exists) continue;
    const base = toID(sp.baseSpecies);
    const megaSets = [];
    const regularSets = [];
    for (const row of entry.sets) {
      const itemId = toID(row[3]);
      const isMega = Boolean(itemId && dex.items.get(itemId).megaStone);
      (isMega ? megaSets : regularSets).push({ weight: row[0], item: itemId, set: toSet(sp.name, row) });
    }
    const usage = Math.max(entry.usage, 1e-5);
    const totalW = entry.sets.reduce((s, r) => s + r[0], 0);
    if (megaSets.length) {
      const mw = megaSets.reduce((s, x) => s + x.weight, 0);
      megaPool.push({ base, weight: usage * (mw / totalW), sets: megaSets, setTotal: mw });
    }
    if (regularSets.length) {
      const rw = regularSets.reduce((s, x) => s + x.weight, 0);
      regularPool.push({ base, weight: usage * (rw / totalW), sets: regularSets, setTotal: rw });
    }
  }
  const megaTotal = megaPool.reduce((s, x) => s + x.weight, 0);
  const regularTotal = regularPool.reduce((s, x) => s + x.weight, 0);
  const pickWeighted = (list, total) => {
    let x = rng.random() * total;
    for (const item of list) {
      x -= item.weight;
      if (x <= 0) return item;
    }
    return list[list.length - 1];
  };
  while (teams.length < size) {
    const team = [];
    const species = new Set();
    const items = new Set();
    const wantMega = rng.random() < 0.95;
    if (wantMega) {
      const pick = pickWeighted(megaPool, megaTotal);
      const chosen = pickWeighted(pick.sets, pick.setTotal);
      team.push(structuredClone(chosen.set));
      species.add(pick.base);
      if (chosen.item) items.add(chosen.item);
    }
    for (let attempt = 0; attempt < 120 && team.length < 6; attempt++) {
      const pick = pickWeighted(regularPool, regularTotal);
      if (species.has(pick.base)) continue;
      const chosen = pickWeighted(pick.sets, pick.setTotal);
      if (chosen.item && items.has(chosen.item)) continue;
      team.push(structuredClone(chosen.set));
      species.add(pick.base);
      if (chosen.item) items.add(chosen.item);
    }
    const copy = team.length === 6 ? Teams.unpack(Teams.pack(team)) : null;
    if (!copy || copy.length !== 6 || validator.validateTeam(copy)) {
      assert(++rejected <= size * 50, 'Too many invalid teams');
      continue;
    }
    teams.push(Teams.export(copy));
  }
}
mkdirSync(dirname(file), { recursive: true });
const body = gzipSync(JSON.stringify({ format, revision, seed, split, rejected, teams }), { level: 6 });
writeFileSync(file, body, { flag: 'wx' });
console.log({ file, format, split, size, rejected, sha256: createHash('sha256').update(body).digest('hex') });
