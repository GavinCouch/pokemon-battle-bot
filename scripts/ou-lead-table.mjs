// Extract preview-only features once for every private set x public
// opposing species. Match keys come from independent source-team indices.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import showdown from '#showdown';
import view from '../dist/src/tactics/view.js';
import opening from '../dist/src/tactics/opening.js';
import data from '../dist/src/data.js';

const [train, file] = process.argv.slice(2);
assert(train && file, 'Pass the OU training pool and an output .json.gz');
const pool = JSON.parse(gunzipSync(readFileSync(train)));
assert(pool.format === 'gen9ou' && pool.revision === data.REVISION && pool.split === 'train');
const { Battle, Teams } = showdown;
const own = new Map(), seen = new Map(), rosters = [];
let empty;
for (const text of pool.teams) {
  // Showdown performs its own form masking for the other seat at preview.
  const team = Teams.pack(Teams.import(text));
  const b = new Battle({ formatid: pool.format, p1: { name: 'p1', team }, p2: { name: 'p2', team },
    seed: [7, 9, 2, 7] });
  try {
    assert(b.p1.activeRequest.teamPreview);
    const board = view.observe({ request: b.p1.activeRequest,
      events: b.log.filter(line => line.startsWith('|poke|p2|')) }, pool.format);
    assert.equal(board.us.length, 6);
    assert.equal(board.them.length, 6);
    empty ??= { ...board, us: [], them: [], active: {} };
    rosters.push(board.us.map((u, i) => {
      const f = board.them[i];
      const key = JSON.stringify([u.id, u.stats, u.max, u.ability, u.item, u.teraType, [...u.moves].sort()]);
      if (!own.has(key)) own.set(key, { index: own.size, u });
      if (!seen.has(f.id)) seen.set(f.id, { index: seen.size, f });
      return [own.get(key).index, seen.get(f.id).index];
    }));
  } finally { b.destroy(); }
}
const species = [...seen.keys()];
const ids = [...own.values()].map(({ u }) => u.id);
const table = [...own.values()].map(({ u }) => [...seen.values()].map(({ f }) => {
  assert(!f.item && !f.moves.length && !f.teraType && !f.tera);
  const row = opening.openingFeatures(empty, u, f);
  assert(row.every(Number.isFinite));
  return row;
}));
const { revision, format, seed, split } = pool;
const results = { revision, format, seed, split, rosters, ids, species, table };
writeFileSync(file, gzipSync(JSON.stringify(results)), { flag: 'wx' });
console.log({ teams: rosters.length, privateSets: own.size, publicSpecies: seen.size, inputs: table[0][0].length });
