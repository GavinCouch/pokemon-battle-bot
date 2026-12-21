// Replay every affected matchup, counting private Showdown corrections by
// seat. No private message text is included in the report.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';

const require = createRequire(import.meta.url);
const {match} = require('../dist/src/battle.js');
const {REVISION} = require('../dist/src/data.js');
const {stability} = require('../dist/src/stability.js');
const dir = process.argv[2];
const file = name => readFileSync(join(dir, name));
const summary = JSON.parse(file('summary.json'));
assert.equal(summary.revision, REVISION);
assert.equal(summary.verifiedReplays, 2 * summary.pairs);
const rows = file('pairs.jsonl').toString().trim().split('\n').map(x=>JSON.parse(x));
assert.equal(rows.length, summary.pairs);
const clean = [], details = [];
const totals = [0,0];
const counts = [{}, {}];

for (const [i,row] of rows.entries()) {
  assert.equal(row.seed, summary.seed+i);
  assert.equal(row.games.length, 2);
  if (row.games.every(x=>x.unavailable===0)) {
    clean.push(row);
    continue;
  }
  for (const [j,result] of row.games.entries()) {
    if (!result.unavailable) continue;
    const data = JSON.parse(gunzipSync(file(row.seed+'-'+(j+1)+'.json.gz')));
    assert.equal(data.revision, REVISION);
    assert.equal(data.format, summary.format);
    assert.equal(data.seed, row.seed);
    assert.equal(data.unavailable, result.unavailable);
    const me = j ? 'p2' : 'p1';
    assert.equal(data.players[me],summary.playerA.name);
    const run = match(row.seed, data.players, data.format, data.fixture);
    let step = run.next(), index = 0;
    const previous = {p1:0,p2:0}, choice = {}, corrections = [];
    while (!step.done) {
      const actions = step.value.map(({side,view,legal})=>{
        const [seat,action] = data.inputs[index++];
        assert.equal(seat,side);
        assert(legal.includes(action));
        for (const event of view.events.slice(previous[side])) {
          if (!event.startsWith('|error|[Unavailable choice]')) continue;
          assert(choice[side] && !legal.includes(choice[side]));
          const player = Number(side!==me);
          const kind = choice[side].startsWith('switch ') && view.request.active?.[0]?.trapped
            ? 'trapped' : /disabled/i.test(event) ? 'disabled' : 'other';
          counts[player][kind]=(counts[player][kind]??0)+1;
          totals[player]++;
          corrections.push({player:player?'reference':'candidate',kind,request:view.request.rqid??null});
        }
        previous[side]=view.events.length;
        choice[side]=action;
        return action;
      });
      step = run.next(actions);
    }
    assert.equal(index,data.inputs.length);
    assert.equal(corrections.length,result.unavailable);
    assert.equal(step.value.winner,data.winner);
    assert.deepEqual(step.value.events,data.events);
    details.push({seed:row.seed,seat:me,corrections});
  }
}
assert.equal(totals[0]+totals[1],summary.unavailable);
const score = clean.length ? clean.reduce((s,p)=>s+p.games[0].score+p.games[1].score,0)/(2*clean.length) : null;
console.log(JSON.stringify({revision:REVISION,format:summary.format,seed:summary.seed,
  stability:stability(rows), totals, counts, games:details.length, affectedPairs:rows.length-clean.length,
  uncorrectedPairs:clean.length, uncorrectedScore:score, details},null,2));
