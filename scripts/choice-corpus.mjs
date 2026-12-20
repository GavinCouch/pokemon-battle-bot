// Convert a local paired benchmark to commands only, or check a saved
// corpus and reports. Stored files can never start a worker process.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import records from '../dist/src/choice-corpus.js';
const read = f => JSON.parse(readFileSync(f,'utf8'));
const [op,file,...args] = process.argv.slice(2);

if (op === 'pack') {
  const [dir,n] = args;
  const {format,revision,seed,pairs:available,playerA,playerB,pool} = read(join(dir,'summary.json'));
  const pairs = Number(n);
  assert.equal(pool,'extended');
  assert(pairs <= available);
  const meta = {format,revision,seed,pairs,a:playerA.name,b:playerB.name};
  records.checkHeader(meta,2*pairs);
  const rows = [meta];
  for (let i=0;i<2*pairs;i++) {
    const f = join(dir,String(seed+Math.floor(i/2))+'-'+(1+i%2)+'.json.gz');
    const row = records.compact(JSON.parse(gunzipSync(readFileSync(f))));
    records.rebuild(meta,row,i);
    rows.push(row);
  }
  writeFileSync(file,rows.map(row=>JSON.stringify(row)+'\n').join(''),{flag:'wx'});
} else if (op === 'verify') {
  const [header,...games] = readFileSync(file,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  const [same,...variants] = args.map(read);
  assert(same,'Supply the same-engine control as the first report');
  console.log(JSON.stringify(records.verifyReports(header,games,same,variants)));
} else throw new Error('Expected pack <archive.jsonl> <source> <pairs> or verify <archive.jsonl> <same.json> [reports...]');
