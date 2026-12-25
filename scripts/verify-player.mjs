// Run a deterministic player again from its own requests, including after
// a previously hidden restriction. The actual input is read only afterwards.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import battle from '../dist/src/battle.js';
import formats from '../dist/src/formats.js';
import data from '../dist/src/data.js';
import players from '../dist/src/competitor.js';

const [dir, role, ...command] = process.argv.slice(2);
assert(dir && ['a','b'].includes(role) && command.length, 'Pass a run, a or b, and the player command');
const info = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(info.revision, data.REVISION);
assert.equal(info.games, 2*info.pairs);
assert.equal(info.verifiedReplays, info.games);
const summary = role === 'a' ? info.playerA : info.playerB;
const player = players.pipePlayer(command, info.budgetMs);
let decisions = 0, fallbacks = 0;
try {
  for (let i = 0; i < info.pairs; i++) {
    const seed = info.seed + i;
    for (const seat of [1, 2]) {
      const side = 'p' + (role === 'a' ? seat : 3 - seat);
      const file = join(dir, seed + '-' + seat + '.json.gz');
      const record = JSON.parse(gunzipSync(readFileSync(file)));
      assert.equal(record.seed, seed);
      assert.equal(record.revision, info.revision);
      assert.equal(record.format, info.format);
      assert.equal(record.players[side], summary.name);
      if (info.format === 'gen9ou') {
        assert.deepEqual(record.fixture, formats.testFixture(seed, info.pool), 'Unexpected team fixture');
      }
      await player.start({format: info.format, side, seed: battle.stream(seed, side+'-bot')});
      const it = battle.match(seed, record.players, info.format, record.fixture);
      let turn = it.next(), index = 0;
      while (!turn.done) {
        const offer = turn.value.find(o => o.side === side);
        const choice = offer && await player.decide(offer);
        const actions = turn.value.map(o => {
          const [who, action] = record.inputs[index++];
          assert.equal(who, o.side);
          assert(o.legal.includes(action));
          if (who === side) {
            assert.equal(choice.action, action, file + ' input ' + index);
            decisions++;
            if (choice.fallback) fallbacks++;
          }
          return action;
        });
        turn = it.next(actions);
      }
      assert.equal(index, record.inputs.length);
      assert.equal(turn.value.winner, record.winner);
      assert.deepEqual(turn.value.events, record.events);
    }
  }
} finally {
  player.stop();
}
assert.equal(decisions, summary.decisions);
assert.equal(fallbacks, summary.fallbacks);
console.log({player: summary.name, revision: info.revision, seed: info.seed, games: info.games,
  decisions, fallbacks});
