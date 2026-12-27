// Convert the native public token order to base species using the local dex.
// This table is solely for keeping similar rosters on one side of a split.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Dex, toID } = require('#showdown');
const [input, output] = process.argv.slice(2);
assert(input && output && process.argv.length === 4, 'Expected token names and an unused output file');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync(input);
assert.equal(digest(raw), '249dd33d8ad0b64aa80de8b96c4ecc503b2c5404c6973412e892b7189bf9370e');
const table = JSON.parse(raw);
assert.equal(table.revision, require('../package.json').showdown.revision);
const names = table.species.map(name => toID(name));
const bases = names.map(name => {
  const entry = Dex.species.get(name);
  if (!entry.exists) return -1;
  const i = names.indexOf(toID(entry.baseSpecies));
  return i < 0 ? -1 : i + 1;
});
assert.equal(bases[names.indexOf('ogerponwellspring')], names.indexOf('ogerpon') + 1);
const data = JSON.stringify([0, ...bases]);
assert.equal(digest(data), '531bfb9bd5e28e2c77ed78a6e9c55558bc5a76b6722d6b3855782f93253d356a');
writeFileSync(output, data, { flag: 'wx', mode: 0o600 });
