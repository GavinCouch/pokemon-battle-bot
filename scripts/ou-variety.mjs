// Use only local files. Some teams are inferred from incomplete replays.
// Exclude every roster of six base species seen in the factory training
// or development pools. Assign each remaining roster to a single split.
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
const { Dex, Teams, TeamValidator } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const [archive, train, dev, dir = 'runs/ou-variety'] = process.argv.slice(2);
assert(archive && train && dev, 'Pass the local OU archive and both original training and development pools');
const validator = TeamValidator.get('gen9ou');
const meta = { revision, format: 'gen9ou', source: 'jakegrigsby/metamon-teams',
  commit: 'bff785c80a06273faee1c675d368948f5dd65d44', set: 'hl_05_26', seed: 'ou-variety-v1' };
const digest = s => createHash('sha256').update(s).digest('hex');
const roster = team => team.map(set => Dex.species.get(set.species).num).sort((a, b) => a - b).join(',');
const blocked = new Set();
for (const [file, sha] of [
  [train, 'acb6c364390684c54b4aca4c3721918e212ccf406b68af6055954b9f34b8e9f5'],
  [dev, 'def4b808b3b4e380e34bfc928150035fb2b964e4fb046859a2f8709cb2c7957a'],
]) {
  const raw = gunzipSync(readFileSync(file));
  assert.equal(digest(raw), sha, 'Rebuild the original training and development pools');
  for (const row of JSON.parse(raw).teams) blocked.add(roster(Teams.import(row)));
}
const reader = spawn('python3', [fileURLToPath(new URL('read-ou-variety.py', import.meta.url)), archive],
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
  if (counts.sourceTeams % 5000 === 0) console.log(counts.sourceTeams, unique.size);
}
assert.equal(await result, 0, 'Reading the pinned archive failed');
const groups = [...unique.keys()].map(k => [digest(meta.seed + '/' + k), k]).sort();
console.log({ ...counts, distinct: groups.length });
assert(groups.length >= 7096, 'Need enough unique rosters for all three splits');
mkdirSync(dir, { recursive: true });
const splits = {};
for (const [split, batch] of [
  ['test', groups.slice(0, 4000)], ['dev', groups.slice(4000, 6048)], ['train', groups.slice(6048)],
]) {
  const ids = new Set();
  const teams = batch.map(([, key]) => {
    const text = unique.get(key);
    const team = Teams.unpack(Teams.pack(Teams.import(text)));
    assert.equal(roster(team), key);
    assert.equal(validator.validateTeam(team), null);
    for (const p of team) ids.add(Dex.species.get(p.species).id);
    return text;
  });
  const raw = JSON.stringify({ ...meta, split, teams });
  const sig = { teams: teams.length, species: ids.size, sha256: digest(raw) };
  console.log(split, sig);
  splits[split] = sig;
  writeFileSync(join(dir, split + '.json.gz'), gzipSync(raw), { flag: 'wx' });
}
writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ...meta, counts, splits }, null, 2) + '\n', { flag: 'wx' });
