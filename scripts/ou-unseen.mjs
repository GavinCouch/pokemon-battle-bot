// Use only local files. Some teams are inferred from incomplete replays.
// Exclude every roster of six base species seen in the factory training
// and development pools and the entire high-ladder archive.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, Teams, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const [archive, train, dev, varied, dir = 'runs/archetypes'] = process.argv.slice(2);
assert(archive && train && dev && varied, 'Pass the general archive, factory train and dev files and high-ladder splits directory');
const validator = TeamValidator.get('gen9ou');
const meta = { revision, format: 'gen9ou', source: 'jakegrigsby/metamon-teams',
  commit: 'bff785c80a06273faee1c675d368948f5dd65d44', set: 'gl_05_26', seed: 'archetypes-v1' };
const digest = s => createHash('sha256').update(s).digest('hex');
const roster = team => team.map(set => Dex.species.get(set.species).num).sort((a, b) => a - b).join(',');
const blocked = new Set();
for (const [file, sha] of [
  [train, 'acb6c364390684c54b4aca4c3721918e212ccf406b68af6055954b9f34b8e9f5'],
  [dev, 'def4b808b3b4e380e34bfc928150035fb2b964e4fb046859a2f8709cb2c7957a'],
  [join(varied,'train.json.gz'), 'b6f3fa2a191b91a645e438f3f4430912b95b260f3fab29129e3e1fe19583b56c'],
  [join(varied,'dev.json.gz'), '43420c8eb74f1a90a7b81abe06c80d6825c70ec15fb1d3f6d1eb58e8ca32cea4'],
  [join(varied,'test.json.gz'), 'b47e6521cdaeb15b914ecabc4b0979c09e6f04188d918370e67db71d2e102a06'],
]) {
  const raw = gunzipSync(readFileSync(file));
  assert.equal(digest(raw), sha, 'Rebuild the original training and development pools');
  for (const row of JSON.parse(raw).teams) blocked.add(roster(Teams.import(row)));
}
const reader = spawn('python3', [fileURLToPath(new URL('read-general.py', import.meta.url)), archive],
  { stdio: ['ignore', 'pipe', 'inherit'] });
const result = new Promise((resolve, reject) => {
  reader.once('error', reject);
  reader.once('close', resolve);
});
const unique = new Map();
const counts = { sourceTeams: 0, invalid: 0, blocked: 0, repeats: 0 };
for await (const line of createInterface({ input: reader.stdout })) {
  const raw = JSON.parse(line);
  counts.sourceTeams++;
  if (counts.sourceTeams % 10000 === 0) console.log(counts.sourceTeams, unique.size);
  const team = Teams.import(raw);
  if (!team || team.length !== 6 || team.some(m => m.moves.length < 1 || m.moves.length > 4)) {
    counts.invalid++;
    continue;
  }
  for (const mon of team) mon.name = mon.species;
  if (validator.validateTeam(team)) {
    counts.invalid++;
    continue;
  }
  const key = roster(team);
  if (blocked.has(key)) {
    counts.blocked++;
    continue;
  }
  const text = Teams.export(team);
  if (unique.has(key)) {
    counts.repeats++;
    if (digest(unique.get(key)) <= digest(text)) continue;
  }
  unique.set(key, text);

}
assert.equal(await result, 0, 'Reading the pinned archive failed');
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

const order = [...unique.keys()].map(k => [digest(meta.seed + '/' + k), k]).sort();
for (const [,key] of order) {
  const text = unique.get(key);
  const team = Teams.unpack(Teams.pack(Teams.import(text)));
  assert.equal(roster(team), key);
  assert.equal(validator.validateTeam(team), null);
  groups[style(team)].push(text);
}
assert.equal(counts.sourceTeams - counts.invalid - counts.blocked - counts.repeats, unique.size);
const sizes = Object.fromEntries(Object.entries(groups).map(([name, list])=>[name, list.length]));
const report = { ...meta, counts, unique: unique.size, blockedRosters: blocked.size, sizes };
console.log(report);
mkdirSync(dir, {recursive:true});
const raw = JSON.stringify({...report, groups});
writeFileSync(join(dir,'unseen.json.gz'),gzipSync(raw),{flag:'wx'});
writeFileSync(join(dir,'counts.json'),JSON.stringify({...report, sha256:digest(raw)},null,2)+'\n',{flag:'wx'});
