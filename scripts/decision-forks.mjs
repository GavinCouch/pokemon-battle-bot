// Explicit local worker arguments only. No commands are read from replays.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import data from '../dist/src/data.js';
import forks from '../dist/src/forks.js';
import workers from '../dist/src/competitor.js';

const [source, mode, amount, dest, a, b, depth='1024', tail='512'] = process.argv.slice(2);
assert(['last','tera'].includes(mode) && dest && a && b,
  'Use SOURCE last|tera PAIRS OUTPUT CANDIDATE_JSON REFERENCE_JSON [NODES] [CONTINUATION_NODES]');
const summary = JSON.parse(readFileSync(join(source,'summary.json')));
const pairs = Number(amount), nodes = Number(depth), continuationNodes = Number(tail);
assert.equal(summary.format,'gen9ou');
assert.equal(summary.revision,data.REVISION);
assert.equal(summary.pool,'extended');
assert.equal(summary.verifiedReplays,2 * summary.pairs);
assert(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= summary.pairs);
for (const n of [nodes,continuationNodes]) assert(Number.isSafeInteger(n) && n >= 8 && n <= 1e6);
const commands = [a,b].map(raw => {
  const cmd = JSON.parse(raw);
  assert(Array.isArray(cmd) && cmd.length && cmd.every(x => typeof x === 'string' && x));
  assert(!cmd.some(x => ['--worlds','--threads','--nodes'].includes(x)));
  return cmd;
});
const files = {};
for (const name of commands.flat().filter(x => x.includes('/'))) {
  files[name] = createHash('sha256').update(readFileSync(name)).digest('hex');
}
const about = {format:summary.format,revision:summary.revision,seed:summary.seed,
  mode,pairs,nodes,worlds:8,continuationNodes,commands,files};
writeFileSync(dest + '.jsonl',JSON.stringify(about)+'\n',{flag:'wx'});
const launch = (i, n) => workers.pipePlayer([...commands[i],'--nodes',String(n),'--worlds','8'],1000);
const candidates = [launch(0,nodes),launch(1,nodes)];
const after = {p1:launch(1,continuationNodes),p2:launch(1,continuationNodes)};
const read = path => JSON.parse(gunzipSync(readFileSync(join(source,path))));
const rows = [];
try {
  for (let i=0;i<pairs;i++) {
    const seed = summary.seed + i, legs = [];
    for (const seat of [0,1]) {
      // The original reference player occupied P2 first and P1 second.
      const key = seed + '-' + (seat + 1), side = seat === 0 ? 'p2' : 'p1';
      const log = read(key + '.json.gz');
      assert.equal(log.players[side],summary.playerB.name);
      assert.equal(log.seed,seed);
      const trace = mode === 'tera' ? read(key + '.trace.json.gz') : undefined;
      legs.push(await forks.probe(log,side,mode,trace,candidates,after));
    }
    rows.push(legs);
    appendFileSync(dest + '.jsonl',JSON.stringify(legs)+'\n');
    if (i % 50 === 49) console.error(rows.length, 'pairs reviewed');
  }
  const result = {...about,...forks.summarize(rows)};
  writeFileSync(dest + '.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result,null,2));
} finally {
  for (const player of [...candidates,...Object.values(after)]) player.stop();
}
