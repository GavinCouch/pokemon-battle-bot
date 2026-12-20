// Generate legal hypotheses from aggregate frequencies. The source reports
// marginals, not actual sets. Never treat a draw as a revealed opponent.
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
const format = 'gen9ou', cutoff = 1695, month = '2026-11';
const digest = '0c498fd83efac63423fb7435de077495c3591eb87a9bc1cbdd52ee33577bcba7';
const url = 'https://www.smogon.com/stats/' + month + '/chaos/' + format + '-' + cutoff + '.json';
const raw = process.argv[2] ? readFileSync(process.argv[2]) :
  Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(30000) })).arrayBuffer());
assert.equal(createHash('sha256').update(raw).digest('hex'), digest, 'Review changed OU statistics');
const { info, data } = JSON.parse(raw);
assert.equal(info.metagame, format);
assert.equal(info.cutoff, cutoff);
const file = process.argv[3] || 'models/ou-usage.json.gz';
const seed = 'gen5,bae31cdbffe3c680';
const rng = new PRNG(seed);
const validator = TeamValidator.get(format);
const keys = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const stats = (spread, fallback) => keys.map(k => spread[k] ?? fallback);
const statMap = values => Object.fromEntries(keys.map((k, i) => [k, values[i]]));
const pairs = obj => Object.entries(obj).filter(([k, n]) => k && n > 0)
  .sort((a, b) => b[1] - a[1]);
function draw(entries) {
  assert(entries.length);
  let x = rng.random() * entries.reduce((sum, [, n]) => sum + n, 0);
  for (const [name, n] of entries) if ((x -= n) < 0) return name;
  return entries.at(-1)[0];
}

// Sample the marginals without replacement. Odds put near-universal moves
// on almost every set. Discourage moves at odds with the drawn item or
// offensive investment. Showdown makes the final legality check below.
function sampleMoves(choices, total, item, evs) {
  const moves = [];
  const weights = [];
  const vest = item === 'assaultvest', choice = item.startsWith('choice');
  for (const [id, count] of choices) {
    const m = Dex.moves.get(id);
    if (!m.exists || m.isNonstandard) continue;
    let weight = count / Math.max(0.02 * total, total - count);
    if (m.category === 'Status') {
      if (vest) continue;
      if (choice && !['trick', 'switcheroo', 'healingwish', 'memento'].includes(id)) weight *= 0.015;
    } else if (m.basePower > 0 && !m.basePowerCallback) {
      if (m.category === 'Special' && (item === 'choiceband' || evs[1] - evs[3] > 160)) weight *= 0.2;
      if (m.category === 'Physical' && (item === 'choicespecs' || evs[3] - evs[1] > 160)) weight *= 0.2;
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

const species = {};
let rejected = 0, accepted = 0, distinct = 0;
for (const name of Object.keys(data).sort()) {
  const mon = data[name], id = toID(name);
  const spreads = pairs(mon.Spreads), abilities = pairs(mon.Abilities), items = pairs(mon.Items);
  const types = pairs(mon['Tera Types']), moves = pairs(mon.Moves);
  const total = abilities.reduce((a, [, n]) => a + n, 0);
  const sets = new Map();
  const size = mon.usage >= 0.02 ? 128 : mon.usage >= 0.001 ? 64 : 32;
  let count = 0;
  for (let attempt = 0; count < size && attempt < size * 12; attempt++) {
    const ability = draw(abilities);
    let item = draw(items);
    if (item === 'nothing') item = '';
    const [nature, raw] = draw(spreads).split(':');
    const evs = raw.split('/').map(Number);
    const teraType = draw(types);
    const attacks = sampleMoves(moves, total, item, evs);
    if (attacks.length < 4 && id !== 'ditto') continue;
    const set = { species: name, ability, item, nature, teraType, moves: attacks, evs: statMap(evs), level: 100 };
    if (validator.validateSet(set) || toID(set.species) !== id) {
      rejected++;
      continue;
    }
    const key = JSON.stringify([100, toID(set.ability), toID(set.item), set.teraType,
      set.moves.map(toID).sort(), stats(set.evs, 0), stats(set.ivs, 31), set.nature]);
    sets.set(key, (sets.get(key) ?? 0) + 1);
    ++count;
  }
  if (!count) {
    console.error('No legal sample for', id);
    continue;
  }
  distinct += sets.size;
  accepted += count;
  const partners = pairs(mon.Teammates).slice(0, 30)
    .map(([s, n]) => [toID(s), Math.min(1, Number((n / total).toFixed(5)))]);
  species[id] = { total: count, usage: mon.usage, partners,
    sets: [...sets].sort((a, b) => b[1] - a[1]).map(([s, n]) => [n, ...JSON.parse(s)]) };
}

const names = Object.keys(species).sort();
assert(names.length >= 275);
const output = gzipSync(JSON.stringify({ format, revision, month, cutoff, digest, seed, rejected,
  names, species }), { level: 9 });
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, output);
console.log({ file, species: names.length, accepted, rejected, distinct, bytes: output.length });
