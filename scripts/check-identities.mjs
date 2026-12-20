// Verify every alert, even on forced switches without a simultaneous
// opponent request. The label-only simulation starts AFTER the worker
// finishes that game. No hidden state flows back into any forecast.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import players from '../dist/src/competitor.js';

const { Battle, toID } = createRequire(import.meta.url)('#showdown');
const dir = process.argv[2];
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(summary.revision, data.REVISION);
assert.equal(summary.format, data.FORMAT);
const rows = readFileSync(join(dir, 'outcomes.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
assert.equal(rows.length, summary.pairs);
const command = join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release/posterior');
const worker = players.pipePlayer([command, '--sets', '--illusion'], 1000);
let evaluated = 0, disguised = 0, identified = 0, ignored = 0, wrong = 0;
const forms = {};
async function forecasts(log, side) {
  const alerts = new Map();
  const it = battle.match(log.seed, log.players);
  await worker.start({format:log.format, side, seed:battle.stream(log.seed, side+'-bot')});
  let index = 0, turn = it.next();
  while (!turn.done) {
    const offer = turn.value.find(o => o.side === side);
    const choice = offer && await worker.decide(offer);
    const actions = turn.value.map(o => {
      const [who, action] = log.inputs[index];
      assert.equal(who, o.side);
      if (o === offer && o.legal.length > 1) alerts.set(index, choice.inferred || '');
      assert(o.legal.includes(action));
      index++;
      return action;
    });
    turn = it.next(actions);
  }
  assert.equal(turn.value.winner, log.winner);
  assert.equal(index, log.inputs.length);
  return alerts;
}

function label(log, side, alerts) {
  const seed = log.seed;
  const game = new Battle({formatid:toID(log.format), seed:battle.stream(seed,'battle'),
    p1:{name:'p1',seed:battle.stream(seed,'p1-team')},
    p2:{name:'p2',seed:battle.stream(seed,'p2-team')},send() {}});
  const rival = side === 'p1' ? game.p2 : game.p1;
  try {
    game.sendUpdates();
    for (const [i, [who, action]] of log.inputs.entries()) {
      if (alerts.has(i)) {
        assert.equal(who, side);
        const mon = rival.active[0];
        const name = alerts.get(i);
        evaluated++;
        if (mon && !mon.fainted && mon.illusion) disguised++;
        if (name) {
          const correct = mon && !mon.fainted && mon.illusion && toID(mon.species.name) === toID(name);
          if (correct) {
            identified++;
            forms[name] = (forms[name] ?? 0) + 1;
          } else {
            wrong++;
            console.error('Mismatch', seed, side, game.turn, name, mon?.species.name);
          }
        } else if (mon && !mon.fainted && mon.illusion) ignored++;
      }
      game.choose(who, action);
      game.sendUpdates();
    }
    assert(game.ended);
    assert.equal(game.winner || 'tie', log.winner);
  } finally {
    game.destroy();
  }
}
try {
  for (const row of rows) {
    const log = JSON.parse(gunzipSync(readFileSync(join(dir, row.seed + '-2.json.gz'))));
    assert.equal(log.seed, row.seed);
    assert.equal(log.players[row.seat], 'detector');
    const alerts = await forecasts(log,row.seat);
    assert.equal([...alerts.values()].filter(Boolean).length, row.alerts);
    label(log,row.seat,alerts);
  }
} finally {
  worker.stop();
}
assert.equal(identified+wrong,summary.inferred);
console.log(JSON.stringify({revision:data.REVISION, first:summary.first, games:rows.length, evaluated,
  disguised,identified,ignored,wrong,forms}, null, 2));
assert.equal(wrong,0);
