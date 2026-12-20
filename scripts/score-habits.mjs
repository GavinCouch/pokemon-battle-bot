// Score an optional behavioral hypothesis on recorded decisions. Only
// the referee checks what the other side actually chose, after prediction.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { Dex, toID } = require('#showdown');
const dir = process.argv[2];
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(summary.revision, REVISION);
assert.equal(summary.format, FORMAT);
assert.equal(summary.games, 2 * summary.pairs);
const target = process.env.CARGO_TARGET_DIR || 'engine/target';

const worker = pipePlayer([join(target, 'release/posterior'), '--habits'], 1000);
const bins = Array.from({length:8},(_,n)=>({ attackSamples: n, decisions: 0,
  switched: 0, tera: 0, attacked: 0, previousAttack: 0, repeated: 0, predicted: 0, topPower: 0 }));
let gamesFlagged = 0;
function assess(result, request, action) {
  const b = bins[result.repeat];
  assert(b);
  b.decisions++;
  const moves = request.active[0].moves;
  const previous = result.last && moves.find(m => m.id === toID(result.last) && !m.disabled);
  const attack = previous && Dex.moves.get(previous.id).category !== 'Status';
  if (attack) b.previousAttack++;
  const observed = moves.filter(m => !m.disabled && Dex.moves.get(m.id).category !== 'Status');
  if (observed.length) b.predicted++;
  if (action.startsWith('switch')) {b.switched++; return;}
  const chosen = moves[Number(action.split(' ')[1]) - 1];
  assert(chosen);
  if (action.includes('terastallize')) {b.tera++; return;}
  const data = Dex.moves.get(chosen.id);
  if (data.category === 'Status') return;
  b.attacked++;
  if (attack && chosen.id === previous.id) b.repeated++;
  if (observed.length && observed.every(m => Dex.moves.get(m.id).basePower <= data.basePower)) b.topPower++;
}

async function replay(seed, game) {
  const side = game === 1 ? 'p1' : 'p2', foe = game === 1 ? 'p2' : 'p1';
  const record = JSON.parse(gunzipSync(readFileSync(join(dir, seed + '-' + game + '.json.gz'))));
  assert.equal(record.seed, seed);
  assert.equal(record.revision, REVISION);
  assert.equal(record.format, FORMAT);
  await worker.start({ side, format: FORMAT, seed: stream(seed, side + '-bot') });
  const battle = match(seed, record.players);
  let i = 0, turn = battle.next(), flagged = false;
  while (!turn.done) {
    const us = turn.value.find(o => o.side === side);
    const result = us && await worker.decide(us);
    const actions = turn.value.map(o => {
      const [who, action] = record.inputs[i++];
      assert.equal(who, o.side);
      assert(o.legal.includes(action));
      if (who === foe && result?.repeat !== undefined && us.view.request.active && o.view.request.active) {
        flagged ||= result.repeat > 0;
        assess(result, o.view.request, action);
      }
      return action;
    });
    turn = battle.next(actions);
  }
  if (flagged) gamesFlagged++;
  assert.equal(turn.value.winner, record.winner);
  assert.equal(i, record.inputs.length);
}

try {
  for (let pair = 0; pair < summary.pairs; pair++) {
    for (const game of [1, 2]) await replay(summary.seed + pair, game);
  }
} finally {
  worker.stop();
}
console.log(JSON.stringify({games: summary.games, seed: summary.seed, revision: REVISION,
  opponent: summary.playerB.name, gamesFlagged, bins}, null, 2));
