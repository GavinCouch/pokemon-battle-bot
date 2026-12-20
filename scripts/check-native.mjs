// Cross-check a private side against Showdown. The native player receives
// neither team's generation seed, the full log, nor the rival's request.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, play, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT } = require('../dist/src/data.js');
const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const engine = name => join(target, 'release', name);
const count = Number(process.argv[2] ?? 12);
assert(Number.isSafeInteger(count) && count > 0);
const players = { p1: 'damage', p2: 'random' };
const checker = pipePlayer([engine('sample_check')], 1000);
const search = [1, 3].map(n => pipePlayer([engine('search'), '--nodes', '144',
  '--worlds', '3', '--threads', String(n)], 1000));
let requests = 0, hiddenChecks = 0, typeChecks = 0;
try {
  for (let seed = 990; seed < 990 + count; seed++) {
    const side = seed % 2 ? 'p1' : 'p2';
    const start = { side, format: FORMAT, seed: stream(seed, side + '-bot') };
    await Promise.all([checker, ...search].map(bot => bot.start(start)));
    const record = play(seed, players);
    const game = match(seed, players);
    let i = 0, turn = game.next();
    while (!turn.done) {
      const offer = turn.value.find(x => x.side === side);
      const rival = turn.value.find(x => x.side !== side);
      if (offer) {
        const check = await checker.decide(offer);
        assert.deepEqual(check.missing, [], 'Missing move in seed ' + seed + ' turn ' + check.turn);
        assert.deepEqual(check.extra, [], 'Unexpected move in seed ' + seed + ' turn ' + check.turn);
        typeChecks += check.typeChecks;
        requests++;
        if (seed < 1002) {
          const one = await search[0].decide(offer);
          if (rival) {
            rival.view.request.side.pokemon.reverse();
            rival.view.request.side.pokemon[0].item = 'choiceband';
            hiddenChecks++;
          }
          const three = await search[1].decide(offer);
          assert.deepEqual(three, one, 'Hidden data or thread scheduling affected the policy');
          assert(!one.fallback);
          assert(offer.legal.includes(one.action));
          if (offer.legal.length > 1) {
            assert(one.nodes > 0 && one.simulations === 144);
            assert.equal(one.alternatives[0].action, one.action);
          }
        }
      }
      turn = game.next(turn.value.map(() => record.inputs[i++][1]));
    }
    assert.equal(turn.value.winner, record.winner);
  }
  assert(hiddenChecks > 0);
  assert(typeChecks > 0);
  console.log({ games: count, requests, typeChecks, hiddenChecks });
} finally {
  for (const bot of [checker, ...search]) bot.stop();
}
