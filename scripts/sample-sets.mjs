// Draw training teams independently of every benchmark seed. Keep each
// observed set intact, including correlated move, item and ability choices.
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';

const require = createRequire(import.meta.url);
const { Dex, Teams, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const format = process.argv[4] ?? 'gen9randombattle';
assert(['gen9ou', 'gen9championsou', 'gen9randombattle'].includes(format));
const ou = format === 'gen9ou';
const champions = format === 'gen9championsou';
const seed = champions ? 'gen5,7c419b02e8d31f54' : ou ? 'gen5,2018267e5c948a31' : 'gen5,0356957f8cd8ac16';
const size = Number(process.argv[2] || (champions ? 40000 : 500000));
assert(Number.isSafeInteger(size) && size > 0);
const dex = Dex.forFormat(format);
const generator = Teams.getGenerator(champions ? 'gen9championsrandombattle' : ou ? 'gen9battlefactory' : format, seed);
if (ou) generator.factoryTier = 'OU';
const validator = (ou || champions) ? TeamValidator.get(format) : null;
let rejected = 0;
const data = new Map();
const stats = (s, fallback = 0) => ['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map(k => s?.[k] ?? fallback);
function nextChampionsTeam() {
  const team = [];
  const seenSpecies = new Set();
  const seenItems = new Set();
  let megas = 0;
  for (let attempt = 0; attempt < 50 && team.length < 6; attempt++) {
    for (const raw of generator.getTeam()) {
      if (team.length >= 6) break;
      const sp = dex.species.get(raw.species);
      const baseSpecies = dex.species.get(sp.baseSpecies);
      const cosmetic = Boolean(baseSpecies.cosmeticFormes?.includes(sp.name));
      const set = {
        ...raw,
        species: cosmetic ? baseSpecies.name : raw.species,
        name: cosmetic && raw.name === raw.species ? baseSpecies.name : raw.name,
        nature: raw.nature || 'Serious',
        level: 50,
      };
      const base = toID(sp.baseSpecies);
      const item = toID(set.item);
      const isMega = Boolean(dex.items.get(item).megaStone);
      if (seenSpecies.has(base) || (item && seenItems.has(item)) || (isMega && megas >= 1)) continue;
      if (validator.validateSet(structuredClone(set), {})) {
        rejected++;
        continue;
      }
      team.push(set);
      seenSpecies.add(base);
      if (item) seenItems.add(item);
      if (isMega) megas++;
    }
  }
  return team;
}
for (let i = 0; i < size;) {
  const team = champions ? nextChampionsTeam() : generator.getTeam();
  assert.equal(team.length, 6);
  // Factory sets can lag behind current bans and event restrictions.
  // Apply the same filter to training samples and the actual match pool.
  if (validator?.validateTeam(structuredClone(team))) {
    assert(++rejected < 50 * size, 'Unable to draw enough legal teams');
    continue;
  }
  i++;
  const ids = team.map(s => toID(s.species));
  for (const [slot, set] of team.entries()) {
    const id = ids[slot];
    if (!data.has(id)) data.set(id, { sets: new Map(), partners: new Map(), total: 0 });
    const record = data.get(id);
    if (ou) assert(set.nature && set.level === 100);
    if (champions) assert(set.nature && set.level === 50);
    const key = JSON.stringify([
      set.level, toID(set.ability), toID(set.item), champions ? '' : set.teraType,
      set.moves.slice().sort(), stats(set.evs, 0), stats(set.ivs, 31), ...((ou || champions) ? [set.nature] : []),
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
const file = process.argv[3] ?? (champions ? 'models/champions-ou.json.gz' : ou ? 'models/ou.json.gz' : 'models/sets.json.gz');
mkdirSync(dirname(file), { recursive: true });
const output = gzipSync(JSON.stringify({ format, revision, seed, size, ...((ou || champions) && { rejected }), names, species }), { level: 9 });
writeFileSync(file, output);
console.log({ file, size, rejected, species: names.length, distinct, bytes: output.length });
