// Run after npm run build. Use a complete LOCAL --trace --keep all OU block.
// No commands, private requests or player policies are loaded from recordings.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import data from '../dist/src/data.js';
import forks from '../dist/src/reasoning-forks.js';

const [source, amount, out, samples='2', ...extra] = process.argv.slice(2);
assert(source && amount && out && !extra.length,
  'Use node scripts/reasoning-forks.mjs SOURCE PAIRS NEW_OUTPUT_DIR [DRAWS]');
const block = JSON.parse(readFileSync(join(source,'summary.json'),'utf8'));
const pairs = Number(amount), draws = Number(samples);
assert.equal(block.revision,data.REVISION);
assert.equal(block.format,'gen9ou');
assert(block.pool === 'extended' || block.pool === 'mixed');
assert.equal(block.verifiedReplays,2 * block.pairs);
assert(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= block.pairs);
assert(Number.isSafeInteger(draws) && draws >= 1 && draws <= 64);
data.checkData();
const firstTurns = [1,8,16,24];
const protocol = {revision:data.REVISION, start:block.seed, pool:block.pool, pairs, draws, firstTurns,
  policy:'damage', reply:'softmax tactical scores, scale 4, 5% uniform over ranked responses',
  selection:'First simultaneous nonforced decision with two visited legal alternatives at or after target turn',
  scope:'Diagnostics only. Original hidden roster, fixed continuation policies. Excluded from training and release.'};
mkdirSync(out, {mode:0o700});
const save = (name, value) => writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx', mode:0o600});
save('protocol.json',protocol);
const rows = [];
for (let i=0; i<pairs; i++) {
  const seed = block.seed+i;
  for (const [leg,side] of ['p1','p2'].entries()) {
    const read = suffix => JSON.parse(gunzipSync(readFileSync(join(source,seed+'-'+(leg+1)+suffix+'.json.gz'))));
    const log = read('');
    assert.equal(log.seed,seed);
    assert.equal(log.players[side],block.playerA.name);
    assert.equal(log.players[side === 'p1' ? 'p2' : 'p1'],block.playerB.name);
    const row = forks.review(log,side,read('.trace'),firstTurns[i%firstTurns.length],draws,block.pool);
    appendFileSync(join(out,'cases.jsonl'),JSON.stringify(row)+'\n',{mode:0o600});
    rows.push(row);
  }
}
const report = {...protocol,...forks.summarize(rows)};
save('summary.json',report);
const {teacherQueue, ...overview} = report;
console.log(JSON.stringify({...overview,teacherCandidates:teacherQueue.length},null,2));
