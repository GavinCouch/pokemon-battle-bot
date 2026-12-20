// Count options, cause and effect of default decisions on the recorded run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
const dir = process.argv[2];
const info = JSON.parse(readFileSync(join(dir,'summary.json')));
assert.equal(info.revision,data.REVISION);
const read = f => JSON.parse(gunzipSync(readFileSync(f)));
const results = [info.playerA,info.playerB].map(x=>({
  player:x.name, choices:0, games:0, scoreForA:0, onlyLegal:0, forcedSwitch:0, options:{}, requests:{},
}));
for (let i = 0; i < info.pairs; i++) {
  for (const seat of [1,2]) {
    const path = join(dir, info.seed+i+'-'+seat);
    const trace = read(path+'.trace.json.gz');
    if (!trace.some(x=>x.decision.fallback)) continue;
    const log = read(path+'.json.gz');
    assert.equal(log.revision,info.revision);
    const it = battle.match(log.seed,log.players,log.format);
    const flagged = new Set();
    let index = 0, turn = it.next();
    while (!turn.done) {
      turn = it.next(turn.value.map(o=>{
        const item = trace[index];
        const {action,reason,fallback} = item.decision;
        assert.equal(o.side,item.side);
        assert(o.legal.includes(action));
        assert.deepEqual(log.inputs[index++],[o.side,action]);
        if (fallback) {
          const r = results[Number(o.side !== 'p'+seat)];
          flagged.add(r);
          r.choices++;
          if (o.legal.length === 1) r.onlyLegal++;
          if (o.view.request.forceSwitch) r.forcedSwitch++;
          const first = o.view.request.active?.[0]?.moves;
          const key = first?.length === 1 ? first[0].id : o.view.request.forceSwitch ? 'replacement' : 'multiple moves';
          r.requests[key] = (r.requests[key]||0)+1;
          r.options[o.legal.length]=(r.options[o.legal.length]||0)+1;
          assert(reason === undefined || typeof reason==='string');
        }
        return action;
      }));
    }
    assert.equal(turn.value.winner,log.winner);
    assert.equal(index,trace.length);
    for (const r of flagged) {
      r.games++;
      r.scoreForA += log.winner === 'tie' ? .5 : Number(log.winner === 'p' + seat);
    }
  }
}
assert.equal(results[0].choices,info.playerA.fallbacks);
assert.equal(results[1].choices,info.playerB.fallbacks);
console.log(JSON.stringify({seed:info.seed, revision:info.revision, results}, null, 2));
