// Generate local demonstrations for an opponent whose published checkout
// includes the training code but lacks the optional policy checkpoint.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import players from '../dist/src/competitor.js';

const [dir, first, count, ...cmd] = process.argv.slice(2);
assert(dir && cmd.length && Number.isSafeInteger(+first) && Number.isSafeInteger(+count) && +count > 0);
mkdirSync(dir, {recursive:true});
const sides = ['p1','p2'];
const bots = sides.map(() => players.pipePlayer(cmd, 500));
const t0 = performance.now();
let examples = 0, fallbacks = 0, failedWorlds = 0, worlds = 0;
try {
  for (let i = 0; i < +count; i++) {
    const seed = +first + i;
    const name = join(dir, seed + '.json.gz');
    let result;
    if (existsSync(name)) {
      result = JSON.parse(gunzipSync(readFileSync(name)));
      assert.equal(result.log.seed, seed);
      assert.equal(result.log.revision, data.REVISION);
      assert.deepEqual(result.cmd, cmd);
      battle.replay(result.log);
    } else {
      await Promise.all(bots.map((p,k) => p.start({format:data.FORMAT, side:sides[k],
        seed:battle.stream(seed,sides[k]+'-bot')})));
      const it = battle.match(seed, {p1:'teacher',p2:'teacher'});
      const trace = [];
      let turn = it.next();
      while (!turn.done) {
        const actions = [];
        for (const offer of turn.value) {
          const decision = await bots[sides.indexOf(offer.side)].decide(offer);
          trace.push({side:offer.side,decision});
          actions.push(decision.action);
        }
        turn = it.next(actions);
      }
      battle.replay(turn.value);
      result = {cmd, log:turn.value, trace};
      const partial = name + '.' + process.pid;
      writeFileSync(partial, gzipSync(JSON.stringify(result)));
      renameSync(partial, name);
    }
    assert.equal(result.trace.length, result.log.inputs.length);
    for (const [k, {side,decision}] of result.trace.entries()) {
      assert.deepEqual(result.log.inputs[k], [side, decision.action]);
      examples += Number(Boolean(decision.example));
      fallbacks += Number(Boolean(decision.fallback));
      failedWorlds += decision.failedWorlds || 0;
      worlds += decision.worlds || 0;
    }
    if (i % 10 === 0 || i+1 === +count) {
      assert(examples > 0);
      console.log(JSON.stringify({games:i+1,examples,fallbacks,worlds,failedWorlds,
        seconds:Math.round((performance.now()-t0)/1000)}));
    }
  }
} finally {
  for (const player of bots) player.stop();
}
