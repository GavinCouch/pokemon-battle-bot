// Replay each audited private branch in the independent native simulator.
// Only the offline referee has both teams, the commands and the RNG streams.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { digest } = require('../dist/src/expert-openings.js');
const { stream } = require('../dist/src/battle.js');
const { REVISION } = require('../dist/src/data.js');
const [root, engine, out] = process.argv.slice(2);
assert(root && engine && out && process.argv.length === 5);
const load = name => JSON.parse(readFileSync(join(root,name+'.json'), 'utf8'));
const mapped = load('mapped');
const played = load('played');
const audited = load('audited');
assert.equal(played.key, mapped.key);
assert.equal(audited.key, mapped.key);
assert.equal(played.mapped,digest(mapped));
assert.equal(audited.played,digest(played));
const cases = mapped.rows.filter(row => row.orderPairs.length > 0);
assert(cases.length && cases.length===played.files.length && cases.length===audited.rows.length);
assert.equal(cases.length,mapped.stats.selected);
assert.equal(new Set(cases.map(row=>row.seed)).size,cases.length);

function seedWords(seed,label) {
  const text = stream(seed,label);
  assert(/^gen5,[\da-f]{16}$/.test(text));
  return text.slice(5).match(/.{4}/g).map(v => parseInt(v,16));
}
const worker = spawn(engine, [], {stdio:['pipe','pipe','inherit']});
const exit = once(worker,'exit');
const reader = createInterface({input:worker.stdout})[Symbol.asyncIterator]();
const summary = {revision:REVISION,worlds:cases.length,games:0,orders:0,messages:0,
  rejected:0,mismatches:0,credit:0};
try {
  for (const [i,row] of cases.entries()) {
    const record = audited.rows[i];
    assert.equal(record.seed,row.seed);
    assert(Number.isSafeInteger(row.seed) && row.seed>=0);
    const raw = readFileSync(join(root,'play',String(row.seed)+'.json.gz'));
    assert.equal(createHash('sha256').update(raw).digest('hex'),played.files[i]);
    const data = JSON.parse(gunzipSync(raw));
    assert.equal(data.key,mapped.key);
    assert.equal(data.stage,'play');
    assert.equal(data.row,digest(row));
    assert.equal(data.payload.length,2*row.orderPairs.length);
    assert.equal(data.payload.length,record.outcomes.length);
    for (const [j,{log}] of data.payload.entries()) {
      const draw = Math.floor(j/row.orderPairs.length);
      const expected = row.orderPairs[j%row.orderPairs.length];
      const outcome = record.outcomes[j];
      assert.equal(log.opening,digest(row.packed));
      assert.equal(log.seed,row.seed);
      assert.equal(log.format,'gen9ou');
      assert.equal(log.revision,REVISION);
      assert.deepEqual(log.chanceFork,{offset:2,draw});
      assert.deepEqual(log.inputs.slice(0,4),[['p1','team 1'],['p2','team 1'],['p1',expected[0]],['p2',expected[1]]]);
      assert.equal(outcome.replay,digest(log));
      assert.equal(outcome.draw,draw);
      assert.deepEqual(outcome.actions,expected);
      assert.equal(outcome.events,log.events.length);
      assert.equal(outcome.orders,log.inputs.length);
      const game = {format:log.format,teams:row.packed,seed:seedWords(row.seed,'battle'),
        opening_seed:seedWords(row.seed,'ou-fork/2/'+draw),inputs:log.inputs,unavailable:log.unavailable};
      worker.stdin.write(JSON.stringify(game)+'\n');
      const next = await reader.next();
      assert(!next.done,'Native opening replay stopped');
      const rendered = JSON.parse(next.value);
      const native = rendered.Ok?.filter(line=>!line.startsWith('|t:|'));
      if(!isDeepStrictEqual(native,log.events)) {
        if(summary.mismatches++ < 10) {
          const offset = log.events.findIndex((line,k)=>native?.[k]!==line);
          console.error({world:i,branch:j,event:offset<0?log.events.length:offset,
                         nativeError:!!rendered.Err});
        }
      }
      summary.games++;
      summary.orders+=log.inputs.length;
      summary.messages+=log.events.length;
      summary.rejected+=log.unavailable;
    }
  }
  worker.stdin.end();
  const [code,signal] = await exit;
  assert.equal(code,0);
  assert.equal(signal,null);
  assert.equal(summary.games,mapped.stats.branches);
  writeFileSync(out,JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(summary);
  if(summary.mismatches) process.exitCode = 1;
} finally {
  if(worker.exitCode===null && worker.signalCode===null) worker.kill();
}
