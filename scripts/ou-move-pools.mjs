// Build an offline soft prior. An individual move pool cannot certify
// four moves together, a team or an immediately legal order.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { Dex } = require('#showdown');
const dex = Dex.forFormat('gen9ou');
const [source, output] = process.argv.slice(2);
assert(source && output, 'Expected native token names and a new output path');
const raw = readFileSync(source);
assert.equal(createHash('sha256').update(raw).digest('hex'),
  '249dd33d8ad0b64aa80de8b96c4ecc503b2c5404c6973412e892b7189bf9370e',
  'Incorrect native token order');
const { revision, species, moves } = JSON.parse(raw);
assert.equal(revision, require('../package.json').showdown.revision);
assert.equal(dex.gen, 9);
assert(species.length < 2048 && moves.length < 1024);

// The encoder reserves zero for padding. Preserve aliases if the Showdown
// dex resolves more than one native token to the same move.
const ids = new Map();
moves.forEach((name, i) => {
  const entry = dex.moves.get(name);
  if (!entry.exists || entry.isNonstandard) return;
  if (!ids.has(entry.id)) ids.set(entry.id, []);
  ids.get(entry.id).push(i + 1);
});
function select(name) {
  const species = dex.species.get(name);
  if (!species.exists || species.isNonstandard) return [];
  const pool = dex.species.getMovePool(species.id);
  return [...new Set([...pool].flatMap(key => ids.get(key) || []))].sort((a, b) => a - b);
}
const support = [[], ...species.map(select)];
function test(name, move, expected) {
  const i = species.indexOf(name) + 1;
  const j = moves.indexOf(move) + 1;
  assert(i > 0 && j > 0 && support[i].length > 0);
  assert.equal(support[i].includes(j), expected);
}
test('Dragapult', 'Draco Meteor', true);
test('Great Tusk', 'Rapid Spin', true);
test('Gholdengo', 'Make It Rain', true);
test('Gholdengo', 'Spore', false);
test('Ogerpon-Wellspring', 'Ivy Cudgel', true);
const result = JSON.stringify({ revision, support }) + '\n';
assert.equal(createHash('sha256').update(result).digest('hex'),
  '62cec9c9dc99b54fea06cc51a17532ecb66c0fc62186fb6ec6a67d0146c65ebc',
  'Different Gen 9 move pools');
writeFileSync(output, result, { flag: 'wx', mode: 0o600 });
console.log({ species: support.filter(row => row.length).length, moves: ids.size, entries: support.flat().length });
