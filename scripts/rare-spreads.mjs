// Offline, test-only data. Never included in the engine's set priors.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync, gzipSync } from 'node:zlib';
const require = createRequire(import.meta.url);
const { toID, Dex } = require('#showdown');
const { revision } = require('../package.json').showdown;
const [stats, spreads] = process.argv.slice(2);
assert(stats && spreads, 'Pass local Smogon OU statistics and the frozen alternative spread table');
const hash = data => createHash('sha256').update(data).digest('hex');
const raw = readFileSync(stats), candidates = readFileSync(spreads);
const digest = hash(raw);
assert.equal(digest,'0c498fd83efac63423fb7435de077495c3591eb87a9bc1cbdd52ee33577bcba7');
assert.equal(hash(candidates),'3ef361099316afb75686bdf28bc1e56969b9c6ef975f1cd73761c9dbd5d0eae6');
const {data,info} = JSON.parse(raw);
assert.equal(info.cutoff,1695);
assert.equal(info.metagame,'gen9ou');
const extra = JSON.parse(gunzipSync(candidates));
const read = name => JSON.parse(gunzipSync(readFileSync('models/'+name+'.json.gz')));
const base = read('ou'), usage = read('ou-usage');
for (const file of [base,usage,extra]) assert.equal(file.revision,revision);
assert.equal(usage.digest,digest);
assert.equal(extra.digest,digest);
const allowed = new Set(base.names);
const table = {};
let count = 0;
for (const name of Object.keys(data).sort()) {
  const id = toID(name);
  if (!allowed.has(id)) continue;
  // Exclude an allocation regardless of the nature or any other set attributes.
  const seen = new Set();
  const key = evs => evs.map(e=>e-e%4).join('/');
  for (const file of [base,usage]) {
    for (const row of file.species[id]?.sets ?? []) seen.add(key(row[6]));
  }
  for (const [,evs] of extra.profiles[id] ?? []) seen.add(key(evs));
  const weights = new Map();
  let total = 0;
  for (const [source, weight] of Object.entries(data[name].Spreads)) {
    if (!Number.isFinite(weight) || weight <= 0) continue;
    total += weight;
    const [nature,values] = source.split(':');
    if (!values || !Dex.natures.get(nature).exists) continue;
    const evs = values.split('/').map(Number);
    if (evs.length !== 6 || evs.some(e=>!Number.isInteger(e) || e<0 || e>252) ||
        evs.reduce((a,b)=>a+b,0)>510) continue;
    const normalized = key(evs), arr = normalized.split('/').map(Number);
    if (seen.has(normalized) || arr.filter(x=>x>0).length<4 ||
        arr.reduce((a,b)=>a+b,0)!==508) continue;
    const pair = nature+':'+normalized;
    weights.set(pair,(weights.get(pair)||0)+weight);
  }
  for (const [row,weight] of [...weights].sort((a,b)=>b[1]-a[1])) {
    if (weight/total >= .005) continue;
    const [nature,allocation] = row.split(':');
    const choices = (table[id] ??= {})[nature] ??= [];
    if (choices.length >= 64) continue;
    choices.push(allocation.split('/').map(Number));
    count++;
  }
}
const out = gzipSync(JSON.stringify({revision,digest,excluded:hash(candidates),
  format:'gen9ou',month:'2026-11',cutoff:1695,count,table}),{level:9});
const folder = 'benchmarks/research/rare';
mkdirSync(folder,{recursive:true});
writeFileSync(folder+'/allocations.json.gz',out);
console.log({species:Object.keys(table).length,count,digest:hash(gunzipSync(out))});
