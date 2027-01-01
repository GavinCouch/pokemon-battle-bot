// Generate legal Champions OU hypotheses from pinned Smogon usage marginals.
// Mega-keyed entries (e.g. Charizard-Mega-Y) are mapped to their legal
// starting base species (Charizard + Charizardite Y) so search can sample
// them from Team Preview and turn 1 before Mega Evolution occurs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, PRNG, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const format = 'gen9championsou', cutoff = 1630, month = '2026-11';
const digest = '22c3ff622cdefbbafb1abc7513635d65735716d824f4a8ea98d9470816f27231';
const url = 'https://www.smogon.com/stats/' + month + '/chaos/' + format + '-' + cutoff + '.json';
const raw = process.argv[2] ? readFileSync(process.argv[2]) :
  Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(30000) })).arrayBuffer());
assert.equal(createHash('sha256').update(raw).digest('hex'), digest, 'Review changed Champions OU statistics');
const { info, data } = JSON.parse(raw);
assert.equal(info.metagame, format);
assert.equal(info.cutoff, cutoff);
const file = process.argv[3] || 'models/champions-ou-usage.json.gz';
const seed = 'gen5,9f4120c8b7e53a19';
const rng = new PRNG(seed);
const dex = Dex.forFormat(format);
const validator = TeamValidator.get(format);
const keys = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const stats = (spread, fallback) => keys.map(k => spread?.[k] ?? fallback);
const statMap = values => Object.fromEntries(keys.map((k, i) => [k, values[i]]));
const pairs = obj => Object.entries(obj || {}).filter(([k, n]) => k && n > 0)
  .sort((a, b) => b[1] - a[1]);
function draw(entries) {
  assert(entries.length);
  let x = rng.random() * entries.reduce((sum, [, n]) => sum + n, 0);
  for (const [name, n] of entries) if ((x -= n) < 0) return name;
  return entries.at(-1)[0];
}

function sampleMoves(choices, total, item, sp) {
  const moves = [];
  const weights = [];
  const vest = item === 'assaultvest', choice = item.startsWith('choice');
  for (const [id, count] of choices) {
    const m = dex.moves.get(id);
    if (!m.exists || m.isNonstandard) continue;
    let weight = count / Math.max(0.02 * total, total - count);
    if (m.category === 'Status') {
      if (vest) continue;
      if (choice && !['trick', 'switcheroo', 'healingwish', 'memento'].includes(id)) weight *= 0.015;
    } else if (m.basePower > 0 && !m.basePowerCallback) {
      if (m.category === 'Special' && (item === 'choiceband' || sp[1] - sp[3] > 20)) weight *= 0.2;
      if (m.category === 'Physical' && (item === 'choicespecs' || sp[3] - sp[1] > 20)) weight *= 0.2;
    }
    weights.push([id, weight]);
  }
  while (moves.length < 4 && weights.length) {
    const move = draw(weights);
    weights.splice(weights.findIndex(([k]) => k === move), 1);
    moves.push(move);
  }
  return moves;
}

const buckets = new Map();
let rejected = 0, accepted = 0;
for (const name of Object.keys(data).sort()) {
  const mon = data[name];
  const sp = dex.species.get(name);
  if (!sp.exists) continue;
  // Map battle-only Mega forms and cosmetic-only trims back to their base
  // species so Pikapro can sample them before Mega Evolution happens.
  const baseObj = dex.species.get(sp.baseSpecies);
  const isCosmetic = Boolean(baseObj.cosmeticFormes?.includes(sp.name));
  const baseName = typeof sp.battleOnly === 'string' ? sp.battleOnly : isCosmetic ? baseObj.name : sp.name;
  const baseSpecies = dex.species.get(baseName);
  const id = baseSpecies.id;
  const isMega = typeof sp.battleOnly === 'string' && sp.name !== baseSpecies.name;
  const spreads = pairs(mon.Spreads), abilities = pairs(mon.Abilities), items = pairs(mon.Items);
  const moves = pairs(mon.Moves);
  if (!spreads.length || !abilities.length || !items.length || !moves.length) continue;
  const total = abilities.reduce((a, [, n]) => a + n, 0);
  const baseAbilities = Object.values(baseSpecies.abilities).map(toID);
  const size = mon.usage >= 0.02 ? 128 : mon.usage >= 0.001 ? 64 : 32;
  let bucket = buckets.get(id);
  if (!bucket) {
    bucket = { usage: 0, total: 0, sets: new Map() };
    buckets.set(id, bucket);
  }
  let count = 0;
  for (let attempt = 0; count < size && attempt < size * 12; attempt++) {
    const ability = isMega ? baseAbilities[attempt % baseAbilities.length] : draw(abilities);
    let item = draw(items);
    if (item === 'nothing') item = '';
    const [nature, rawSpread] = draw(spreads).split(':');
    const spVals = rawSpread.split('/').map(Number);
    const attacks = sampleMoves(moves, total, item, spVals);
    if (attacks.length < 4 && id !== 'ditto') continue;
    const set = { species: baseName, ability, item, nature, moves: attacks, evs: statMap(spVals), level: 50 };
    if (validator.validateSet(structuredClone(set), {})) {
      rejected++;
      continue;
    }
    const key = JSON.stringify([50, toID(set.ability), toID(set.item), '',
      set.moves.map(toID).sort(), stats(set.evs, 0), stats(set.ivs, 31), set.nature]);
    bucket.sets.set(key, (bucket.sets.get(key) ?? 0) + 1);
    ++count;
  }
  if (!count) {
    console.error('No legal sample for', name);
    continue;
  }
  bucket.usage += mon.usage;
  bucket.total += count;
  accepted += count;
}

const species = {};
let distinct = 0;
for (const [id, bucket] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (!bucket.total) continue;
  distinct += bucket.sets.size;
  species[id] = {
    usage: Number(bucket.usage.toFixed(6)),
    total: bucket.total,
    sets: [...bucket.sets].sort((a, b) => b[1] - a[1]).map(([key, n]) => [n, ...JSON.parse(key)]),
  };
}
mkdirSync(dirname(file), { recursive: true });
const body = gzipSync(JSON.stringify({ format, revision, month, cutoff, seed, accepted, rejected, species }), { level: 9 });
writeFileSync(file, body);
console.log({ file, species: Object.keys(species).length, distinct, accepted, rejected, bytes: body.length });
