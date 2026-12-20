// Re-open all generated pools and check the exact input used by the referee.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, Teams, TeamValidator } = require('#showdown');
const { ouTeam, testFixture, VARIETY_DIGEST, VARIETY_PAIRS } = require('../dist/src/formats.js');
const manifest = require('../benchmarks/stage-6/ou/variety/pools.json');
const validator = TeamValidator.get('gen9ou');
assert.equal(manifest.splits.test.sha256, VARIETY_DIGEST);
assert.equal(manifest.splits.test.teams, 2 * VARIETY_PAIRS);
const key = team => team.map(s => Dex.species.get(s.species).num).sort((a, b) => a - b).join('/');
const raw = path => gunzipSync(readFileSync(path), { maxOutputLength: 64 * 1024 * 1024 });
const seen = new Set();
for (const source of ['train', 'dev']) {
  const { teams } = JSON.parse(raw('runs/ou-' + source + '.json.gz'));
  for (const text of teams) seen.add(key(Teams.import(text)));
}
for (const split of ['train', 'dev', 'test']) {
  const data = raw(join('runs/ou-variety', split + '.json.gz'));
  const expected = manifest.splits[split];
  assert.equal(createHash('sha256').update(data).digest('hex'), expected.sha256);
  const body = JSON.parse(data);
  assert.equal(body.split, split);
  assert.equal(body.teams.length, expected.teams);
  const distinct = new Set();
  for (const [n, text] of body.teams.entries()) {
    const team = Teams.unpack(Teams.pack(Teams.import(text)));
    assert.equal(team.length, 6);
    assert.equal(validator.validateTeam(team), null);
    const roster = key(team);
    assert(!seen.has(roster), 'Lineup reused at ' + split + ' ' + n);
    seen.add(roster);
    for (const m of team) distinct.add(Dex.species.get(m.species).id);
    if (split === 'test') {
      const indices = testFixture(88120000 + Math.floor(n / 2), 'variety');
      assert.equal(ouTeam(indices[n % 2]), Teams.pack(team));
    }
  }
  assert.equal(distinct.size, expected.species);
  console.log({ split, teams: body.teams.length, species: distinct.size });
}
