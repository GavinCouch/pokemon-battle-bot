import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';
import { gunzipSync,gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import field from '../dist/src/field.js';
import data from '../dist/src/data.js';

const require = createRequire(import.meta.url);
const { Teams,Dex,TeamValidator } = require('#showdown');
const dir = process.argv[2] || 'runs/archetypes';
const src = JSON.parse(readFileSync(join(dir,'counts.json')));
const bytes = gunzipSync(readFileSync(join(dir,'unseen.json.gz')),{maxOutputLength:192*1024*1024});
assert.equal(field.hash(bytes),src.sha256);
const { groups,...info } = JSON.parse(bytes);
const { sha256,...metadata } = src;
assert.deepEqual(info,metadata);
assert.equal(info.format,'gen9ou');
assert.equal(info.revision,data.REVISION);
assert.equal(info.set,'gl_05_26');
const { teams,...layout } = field.allocate(groups);
const validator = TeamValidator.get('gen9ou');
const species = new Set(), keys = new Set();
for (const {text} of teams) {
  const team = Teams.unpack(Teams.pack(Teams.import(text)));
  assert.equal(team.length,6);
  assert.equal(validator.validateTeam(team),null);
  const key = team.map(p=>{
    const mon = Dex.species.get(p.species);
    species.add(mon.id);
    return mon.num;
  }).sort((a,b)=>a-b).join(',');
  assert(!keys.has(key),'Reused lineup');
  keys.add(key);
}
const raw = JSON.stringify({...layout,teams});
const digest = field.hash(raw);
assert.equal(digest,field.SHA256);
const blocks = [];
for (let b=0; b<layout.blocks; b++) {
  const matchups={};
  for (let n=0; n<layout.pairs; n++) {
    const i = 2*(b*layout.pairs+n);
    const key = [teams[i].style, teams[i+1].style].sort().join('/');
    matchups[key]=(matchups[key]??0)+1;
  }
  blocks.push({start:field.FIRST_SEED+b*layout.pairs,matchups});
}
const report = {source:src, ...layout, entries:keys.size,species:species.size,sha256:digest,draws:blocks};
writeFileSync(join(dir,'field.json.gz'),gzipSync(raw),{flag:'wx'});
writeFileSync(join(dir,'manifest.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(layout, keys.size,species.size,digest);
