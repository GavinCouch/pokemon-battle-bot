// Replay each preview from the same player's request. Post-preview actions
// and results are only read after both lead choices have been reconstructed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import opening from '../dist/src/tactics/opening.js';
import view from '../dist/src/tactics/view.js';
import ranking from '../dist/src/tactics/rank.js';
import stats from '../dist/src/statistics.js';

const [dir, model, prior] = process.argv.slice(2);
assert(dir && model && ['usage','equal'].includes(prior));
const meta = JSON.parse(readFileSync(join(dir,'summary.json')));
assert.equal(meta.revision,data.REVISION);
assert.equal(meta.format,'gen9ou');
assert.equal(meta.playerA.name,'preview');
assert.equal(meta.playerB.name,'search');
const choose = opening.readOpenings(model);
const draws = [[],[],[]];
for (let i=0;i<meta.pairs;i++) {
  const seed = meta.seed+i;
  const [one,two] = [1,2].map(n=>JSON.parse(gunzipSync(readFileSync(join(dir,seed+'-'+n+'.json.gz')))));
  assert.deepEqual(one.fixture,two.fixture);
  assert.equal(one.players.p1,'preview');
  assert.equal(two.players.p2,'preview');
  const game = battle.match(seed,one.players,meta.format,one.fixture);
  const first = game.next();
  assert(!first.done && first.value.length === 2);
  let edits = 0;
  for (const o of first.value) {
    assert(o.view.request.teamPreview);
    const original = ranking.tactical(o,'gen9ou').action;
    const proposal = choose(view.observe(o.view,meta.format),o.legal,prior==='usage')[0].action;
    const [trial,reference] = o.side === 'p1' ? [one,two] : [two,one];
    for (const [log,action] of [[trial,proposal],[reference,original]]) {
      assert.equal(log.seed,seed);
      assert.equal(log.inputs.find(([side])=>side===o.side)[1],action);
    }
    edits += Number(original!==proposal);
  }
  game.return();
  if (!edits) {
    assert.deepEqual(one.inputs,two.inputs,'Fixed-work paths diverged with identical leads');
    assert.equal(one.winner,two.winner);
  }
  const score = (game,seat) => game.winner==='tie'?.5:Number(game.winner===seat);
  draws[edits].push([score(one,'p1'),score(two,'p2')]);
}
const full = stats.pairedStats(draws.flat());
assert.equal(full.wins,meta.wins);
assert.equal(full.losses,meta.losses);
console.log(JSON.stringify({format:meta.format,revision:meta.revision,seed:meta.seed,prior,
  pairs:meta.pairs,agreements:draws[0].length*2+draws[1].length,changed:draws[1].length+2*draws[2].length,
  byChanges:draws.map((rows,changes)=>({changes,pairs:rows.length,...(rows.length?stats.pairedStats(rows):{})}))},null,2));
