// Reconstruct both branches for changed orders only. Explicit CLI arguments
// are checked against the original fingerprints before launching any player.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import forks from '../dist/src/forks.js';
import workers from '../dist/src/competitor.js';

const [name, source, candidate, reference] = process.argv.slice(2);
const readRows = file => readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line));
const hash = b => createHash('sha256').update(b).digest('hex');
const [meta, ...pairs] = readRows(name+'.jsonl');
assert.equal(meta.revision,data.REVISION);
assert.equal(meta.format,'gen9ou');
assert.equal(pairs.length,meta.pairs);
for (const [i,pair] of pairs.entries()) {
  assert.deepEqual(pair.map(x=>[x.seed,x.side]),[[meta.seed+i,'p2'],[meta.seed+i,'p1']]);
}
const report=JSON.parse(readFileSync(name+'.json','utf8'));
assert.deepEqual(report,{...meta,...forks.summarize(pairs)},'Archived effect differs from the starts');
const legs = pairs.flat().filter(x=>x.point);
const archive = name+'.orders.jsonl';
if (source) {
  // Repeating a position needs exactly the original worker bytes.
  const commands = [candidate,reference].map(x=>JSON.parse(x));
  assert.deepEqual(commands,meta.commands);
  for (const p of commands.flat().filter(x=>x.includes('/'))) {
    assert.equal(hash(readFileSync(p)),meta.files[p],p);
  }
  const launch = (i, nodes) => workers.pipePlayer([...commands[i],
    '--nodes',String(nodes),'--worlds',String(meta.worlds)],1000);
  const during = [launch(0,meta.nodes),launch(1,meta.nodes)];
  const after = {p1:launch(1,meta.continuationNodes),p2:launch(1,meta.continuationNodes)};
  const rows = [];
  try {
    for (const leg of legs) {
      const {seed,side,point} = leg;
      const key = join(source,seed+(side==='p1'?'-2':'-1'));
      const read = file => JSON.parse(gunzipSync(readFileSync(file)));
      const original = read(key+'.json.gz');
      const trace = meta.mode==='tera' ? read(key+'.trace.json.gz') : undefined;
      const result = await forks.probe(original,side,meta.mode,trace,during,after,(a,b)=>{
        const {fixture,players} = original;
        const prefix = original.inputs.slice(0,point.offset);
        const branches = [a,b].map(log=>{
          assert.deepEqual(log.inputs.slice(0,point.offset),prefix);
          return {orders:log.inputs.slice(point.offset), winner:log.winner,
            publicEvents:hash(JSON.stringify(log.events))};
        });
        rows.push({seed,side,fixture,players,prefix,branches});
      });
      assert.deepEqual(result,leg);
    }
    writeFileSync(archive,rows.map(row=>JSON.stringify(row)+'\n').join(''),{flag:'wx'});
  } finally {
    for (const player of [...during,...Object.values(after)]) player.stop();
  }
}

// A clean checkout can verify every suffix from recorded orders alone.
const rows = readRows(archive);
assert.equal(rows.length,legs.length);
let events = 0, laterOrders=0, corrected=0;
const toggles = {};
for (const leg of legs) {
  const {treatment,control} = leg.point;
  const used = ' terastallize';
  const key = treatment+used===control?'save':control+used===treatment?'spend':'other';
  const result = toggles[key] ??= {better:0,worse:0,same:0};
  const [x,y] = leg.outcomes;
  if (x===y) result.same++;
  else if (x>y) result.better++;
  else result.worse++;
}
for (const [i,row] of rows.entries()) {
  const {seed,side,fixture,players,prefix,branches} = row;
  const {point,outcomes,suffixInputs,corrections} = legs[i];
  assert.deepEqual([seed,side,prefix.length,branches.length],[legs[i].seed,legs[i].side,point.offset,2]);
  for (const [j,{orders,winner,publicEvents}] of branches.entries()) {
    const first = Object.fromEntries(orders.slice(0,2));
    assert.equal(first[side],j===0?point.treatment:point.control);
    assert.equal(first[side==='p1'?'p2':'p1'],point.reply);
    assert.equal(orders.length-2,suffixInputs[j]);
    const log = battle.play(seed,players,[...prefix,...orders],meta.format,fixture);
    assert.equal(log.unavailable,corrections[j]);
    laterOrders+=suffixInputs[j];
    corrected+=log.unavailable;
    assert.equal(log.winner,winner);
    assert.equal(winner===side?1:winner==='tie'?.5:0,outcomes[j]);
    assert.equal(hash(JSON.stringify(log.events)),publicEvents);
    events += log.events.length;
  }
}
console.log(JSON.stringify({games:2*rows.length,events,laterOrders,corrected,toggles}));
