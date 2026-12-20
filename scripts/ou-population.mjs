// Label only training teams. Keep a broad mixture of factory and other
// builds without requiring a rare archetype to fill a full batch.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
const require = createRequire(import.meta.url);
const { Teams, Dex, toID, TeamValidator } = require('#showdown');
const { revision } = require('../package.json').showdown;
const [factory, varied, out] = process.argv.slice(2);
assert(factory && varied && out, 'Pass factory train, variety train and an unused output path');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const validator = TeamValidator.get('gen9ou');
const rain = new Set(['drizzle', 'drought', 'sandstream', 'snowwarning']);
const terrain = new Set(['grassysurge', 'electricsurge', 'psychicsurge', 'mistysurge']);
const setup = new Set(['dragondance', 'swordsdance', 'quiverdance', 'nastyplot', 'shellsmash',
  'calmmind', 'bulkup', 'victorydance', 'tailglow', 'bellydrum', 'irondefense', 'tidyup']);
function style(team) {
  if (team.some(p => rain.has(toID(p.ability)))) return 'weather';
  if (team.some(p => terrain.has(toID(p.ability)))) return 'terrain';
  const count = f => team.filter(f).length;
  const recover = count(p => p.moves.some(m => Dex.moves.get(m).heal || ['wish', 'rest'].includes(toID(m))) ||
    toID(p.ability) === 'regenerator');
  const bulk = count(p => (p.evs.hp + p.evs.def + p.evs.spd) >= 380);
  const attacks = count(p => Math.max(p.evs.atk, p.evs.spa) >= 200);
  const boost = count(p => p.moves.some(m => setup.has(toID(m))));
  if (recover >= 4 && bulk >= 3) return 'stall';
  if (attacks >= 5 || (boost >= 3 && recover <= 2)) return 'offense';
  return 'balance';
}

const groups = { balance: [], offense: [], weather: [], terrain: [], stall: [] };
const seed = 'population-v1';
const sources = [];
for (const [name, path, digest] of [
  ['factory', factory, 'acb6c364390684c54b4aca4c3721918e212ccf406b68af6055954b9f34b8e9f5'],
  ['variety', varied, 'b6f3fa2a191b91a645e438f3f4430912b95b260f3fab29129e3e1fe19583b56c'],
]) {
  const raw = gunzipSync(readFileSync(path));
  assert.equal(hash(raw), digest, 'Expected original OU training split');
  const pool = JSON.parse(raw);
  assert(pool.split === 'train' && pool.revision === revision && pool.format === 'gen9ou');
  const counts = {};
  for (const text of pool.teams) {
    const team = Teams.import(text);
    assert.equal(team.length, 6);
    assert.equal(validator.validateTeam(team), null);
    const key = style(team);
    counts[key] = (counts[key] ?? 0) + 1;
    groups[key].push(text);
  }
  sources.push({ name, counts, digest });
  console.log(name, counts);
}
// Oversample rare strategies with a cap per original example. Replication
// affects the draw probability only. A copied roster is not a new team.
const target = { balance: 9000, offense: 9000, weather: 4400, terrain: 2400, stall: 3200 };
const teams = [];
const weights = {};
for (const [key, raw] of Object.entries(groups)) {
  assert(raw.length > 0, 'No training teams for ' + key);
  const copies = Math.min(12, Math.max(1, Math.ceil(target[key] / raw.length)));
  const n = Math.min(target[key], copies * raw.length);
  const source = raw.map(t => [hash(seed + t), t]).sort();
  weights[key] = n;
  for (let j = 0; j < n; j++) teams.push(source[j % raw.length][1]);
}
const report = { format: 'gen9ou', revision, seed, split: 'train', sources, weights };
const bytes = JSON.stringify({ ...report, teams });
writeFileSync(out, gzipSync(bytes), { flag: 'wx' });
writeFileSync(out + '.json', JSON.stringify({ ...report, slots: teams.length, sha256: hash(bytes) }, null, 2) + '\n', {flag:'wx'});
console.log(weights, teams.length, hash(bytes));
