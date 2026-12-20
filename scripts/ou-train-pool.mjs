// Independent Battle Factory streams for local OU self-play. No match
// fixtures, player logs or evaluation seeds are reused.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Teams, TeamValidator } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const [file, split, count] = process.argv.slice(2);
assert(file && ['train', 'dev'].includes(split), 'Specify output file then train or dev');
const size = Number(count || (split === 'dev' ? 2048 : 16384));
assert(Number.isSafeInteger(size) && size > 0 && size <= 100000);
const format = 'gen9ou';
const seed = split === 'dev' ? 'gen5,63c0d2a2487c908a' : 'gen5,492eb43c313a36ec';
const generator = Teams.getGenerator('gen9battlefactory', seed);
generator.factoryTier = 'OU';
const validator = TeamValidator.get(format);
const teams = [];
let rejected = 0;
while (teams.length < size) {
  const team = generator.getTeam();
  const copy = Teams.unpack(Teams.pack(team));
  if (!copy || copy.length !== 6 || validator.validateTeam(copy)) {
    assert(++rejected <= size * 50, 'Too many invalid teams');
    continue;
  }
  teams.push(Teams.export(copy));
}
mkdirSync(dirname(file), { recursive: true });
const body = gzipSync(JSON.stringify({ format, revision, seed, split, rejected, teams }), { level: 6 });
writeFileSync(file, body, { flag: 'wx' });
console.log({ file, split, size, rejected, sha256: createHash('sha256').update(body).digest('hex') });
