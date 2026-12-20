// Separate from gameplay. Keep the lead fixed and randomize the reveal
// order on the bench, independent of battle outcomes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { Teams, toID } = require('#showdown');
const { REVISION, FORMAT, checkData } = require('../dist/src/data.js');
checkData();
const count = Number(process.argv[2] ?? 10000);
assert(Number.isSafeInteger(count) && count > 0 && count <= 100000);
const seed = process.argv[3] ?? 'gen5,a405cca9b71d01be';
const generator = Teams.getGenerator(FORMAT, seed);
const teams = [];
let state = 213274389;
for (let n = 0; n < count; n++) {
  const team = generator.getTeam().map(s => {
    const id = toID(s.species);
    if (id === 'zamazenta' && toID(s.item) === 'rustedshield') return 'zamazentacrowned';
    if (id === 'zacian' && toID(s.item) === 'rustedsword') return 'zaciancrowned';
    return id;
  });
  assert.equal(team.length, 6);
  for (let i = team.length - 1; i > 1; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const j = 1 + Math.floor(i * (state >>> 0) / 4294967296);
    [team[i], team[j]] = [team[j], team[i]];
  }
  teams.push(team);
}
const bin = join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release', 'composition_check');
const out = spawnSync(bin, [], { input: JSON.stringify(teams), encoding: 'utf8' });
if (out.error) throw out.error;
assert.equal(out.status, 0, out.stderr);
const results = JSON.parse(out.stdout);
console.log(JSON.stringify({ revision: REVISION, format: FORMAT, seed, count, ...results }, null, 2));
assert.equal(results.excluded, 0, 'A real teammate was ruled out');
