// Check actual team draws, beyond the absence of overlapping seed ranges.
// Operates on local files. This script has no access to the match scores.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Teams, Dex, toID } = require('#showdown');
const { testFixture, ouTeam } = require('../dist/src/formats.js');
const { REVISION } = require('../dist/src/data.js');
const hash = x => createHash('sha256').update(x).digest('hex');
const [registry, train, dev, variety, ...earlier] = process.argv.slice(2);
assert(registry && train && dev && variety, 'Pass the research manifest and three local OU data files');
const read = path => JSON.parse(readFileSync(path));
const shape = team => {
  assert.equal(team.length, 6);
  const bases = team.map(set => Dex.species.get(set.species).num).sort((a,b) => a-b).join('/');
  const stats = (values, fallback) => ['hp','atk','def','spa','spd','spe'].map(k => values?.[k] ?? fallback);
  const sets = team.map(set => [toID(set.species), toID(set.ability), toID(set.item), set.level ?? 100,
    toID(set.nature), toID(set.teraType), set.moves.map(toID).sort(), stats(set.evs,0),stats(set.ivs,31)]);
  return { bases, digest:hash(JSON.stringify(sets.map(s=>JSON.stringify(s)).sort())) };
};

const source = new Set(), species = new Set();
for (const [path,split,digest] of [
  [train,'train','acb6c364390684c54b4aca4c3721918e212ccf406b68af6055954b9f34b8e9f5'],
  [dev,'dev','def4b808b3b4e380e34bfc928150035fb2b964e4fb046859a2f8709cb2c7957a'],
  [variety,'train','b6f3fa2a191b91a645e438f3f4430912b95b260f3fab29129e3e1fe19583b56c']
]) {
  const raw = gunzipSync(readFileSync(path));
  assert.equal(hash(raw),digest);
  const pool = JSON.parse(raw);
  assert(pool.format === 'gen9ou' && pool.revision === REVISION && pool.split === split);
  for (const text of pool.teams) {
    const { bases, digest } = shape(Teams.import(text));
    source.add(digest);
    species.add(bases);
  }
}
const seen = new Set(), opening = new Set(), slots = new Set();
const results = [];
for (const path of [...earlier,registry]) {
  const { variants, pairs, revision, format } = read(path);
  assert(format==='gen9ou' && revision===REVISION && pairs>=1000);
  for (const {id,seed,pool} of variants) {
    // Both arms of the team trial face the same opponents. Exclude the
    // chosen lineup. Only the opponents need independent draws here.
    if (pool==='selected') continue;
    assert(['extended','evolved'].includes(pool));
    const rows = [];
    let overlaps = 0, baseMatches = 0, duplicateRosters = 0;
    for (let i=0;i<pairs;i++) {
      assert(!slots.has(seed+i),'Reused matchup seed');
      slots.add(seed+i);
      const fixture = testFixture(seed+i,'extended');
      const teamIDs = pool==='evolved' ? [fixture[0]] : fixture;
      const teams = teamIDs.map(i => shape(Teams.unpack(ouTeam(i))));
      const signature = teams.map(t=>t.digest).sort().join(':');
      const lineup = teams.map(t=>t.bases).sort().join(':');
      assert(!seen.has(signature),'Repeated full matchup');
      seen.add(signature);
      duplicateRosters += Number(opening.has(lineup));
      opening.add(lineup);
      overlaps += teams.filter(t=> source.has(t.digest)).length;
      baseMatches += teams.filter(t=> species.has(t.bases)).length;
      rows.push(signature);
    }
    const entry = {id,seed,pool,pairs,teams:pool==='evolved'?pairs:2*pairs,
      overlaps,baseMatches,duplicateRosters,draws:hash(rows.join('\n'))};
    console.error('checked', id, pairs, 'pairs');
    if(path===registry) results.push(entry);
  }
}
console.log(JSON.stringify({revision:REVISION, sourceTeams:source.size, sourceRosters:species.size,
  distinctAcrossManifests:seen.size,results},null,2));
