// Offline roster audit. Regenerate every paired assignment without reading a result.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const require = createRequire(import.meta.url);
const { toID, Teams } = require('#showdown');
const { rareFixture, testFixture } = require('../dist/src/formats.js');
const { allocationDigest } = require('../dist/src/rare.js');
const { REVISION } = require('../dist/src/data.js');
const [file, start, count] = process.argv.slice(2);
const seed = Number(start), pairs = Number(count);
assert(file && Number.isSafeInteger(seed) && Number.isSafeInteger(pairs) && pairs > 0);
const raw = readFileSync(file);
const hash = data => createHash('sha256').update(data).digest('hex');
assert.equal(hash(raw),'3ef361099316afb75686bdf28bc1e56969b9c6ef975f1cd73761c9dbd5d0eae6');
const extra = JSON.parse(gunzipSync(raw));
const read = name => JSON.parse(gunzipSync(readFileSync('models/'+name+'.json.gz')));
const base = read('ou'), usage = read('ou-usage');
const stats = ['hp','atk','def','spa','spd','spe'];
const key = (id,evs) => id + '/' + evs.map(n=>Math.floor(n/4)).join('/');
const excluded = new Set();
for (const {species} of [base,usage]) {
  for (const [id,entry] of Object.entries(species)) for (const row of entry.sets) excluded.add(key(id,row[6]));
}
for (const [id,entries] of Object.entries(extra.profiles)) {
  for (const [,evs] of entries) excluded.add(key(id,evs));
}
const unique = new Set(),teams = new Set(), species = new Set();
const signatures = [];
let changes = 0, speed = 0, fast = 0, slow = 0, maxAttempt = 0, units = 0;
for (let i = 0; i < pairs; i++) {
  const fixture = testFixture(seed+i,'rare');
  for (const index of fixture) {
    const {packed,source,attempt} = rareFixture(index);
    maxAttempt = Math.max(maxAttempt,attempt);
    const roster = Teams.unpack(packed);
    const before = Teams.unpack(Teams.pack(source));
    const signature = hash(Teams.pack(roster.slice().sort((a,b)=>a.species.localeCompare(b.species,'en'))));
    assert(!teams.has(signature),'Duplicate team');
    teams.add(signature);
    signatures.push(signature);
    let altered = 0;
    for (const [slot,mon] of roster.entries()) {
      const base = before[slot];
      const {evs,...kept} = mon;
      const {evs:prior,...original} = base;
      assert.deepEqual(kept,original);
      const id = toID(mon.species);
      const a = stats.map(k=>prior[k]), b = stats.map(k=>evs[k]);
      if (a.every((n,j)=>n===b[j])) continue;
      assert(b.filter(n=>n>0).length>=4 && b.every(n=>n%4===0 && n>=0 && n<=252));
      assert.equal(b.reduce((x,y)=>x+y),508);
      const delta = b.map((n,j)=>Math.abs(n-a[j]));
      assert(delta[1]<=64 && delta[3]<=64 && (mon.ivs?.spe!==0 || evs.spe===0));
      const dist = delta.reduce((x,y)=>x+y);
      assert(dist>=48 && dist<=320);
      units += dist/2;
      altered++;
      changes++;
      const profile = key(id,b);
      assert(!excluded.has(profile));
      unique.add(profile);
      species.add(id);
      if (a[5]!==b[5]) {
        speed++;
        if (b[5]>a[5]) fast++; else slow++;
      }
    }
    assert.equal(altered,3);
  }
  if ((i+1)%100===0) console.error('validated',i+1);
}
console.log(JSON.stringify({format:'gen9ou',revision:REVISION,seed,pairs,allocationDigest,
  changes,speed,fast,slow,averageEVsMoved:units/changes,maxAttempt,species:species.size,
  uniqueProfiles:unique.size,uniqueTeams:teams.size,draws:hash(signatures.join('\n'))},null,2));
