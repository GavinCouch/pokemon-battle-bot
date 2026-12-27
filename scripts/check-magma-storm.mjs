// Local deterministic fixture. No archived match file or private team data needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { testFixture } = require('../dist/src/formats.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const seed = 93011322;
const format = 'gen9ou';
const checker = pipePlayer([join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release/sample_check')], 1000);
const prefix = [
  ['team 6', 'team 1'], ['move 3', 'switch 2'], ['switch 6'],
  ['move 3', 'move 3'], ['move 1', 'switch 5'], ['switch 4', 'move 2'],
  ['move 3', 'switch 5'], ['move 2', 'move 1'], ['switch 4'],
  ['move 1', 'move 2'], ['move 2', 'move 2'], ['move 2', 'move 2'],
  [null, 'switch 2'],
];

async function check(side) {
  const other = side === 'p1' ? 'p2' : 'p1';
  const teams = testFixture(seed, 'extended');
  const game = match(seed, { p1: 'search', p2: 'search-reference' }, format,
    side === 'p1' ? teams : teams.reverse());
  try {
    await checker.start({ side, format, seed: stream(seed, side + '-bot') });
    let turn = game.next();
    for (let i = 0; i <= prefix.length; i++) {
      assert(!turn.done);
      const own = turn.value.find(o => o.side === side);
      if (own && !own.view.request.teamPreview) {
        const state = await checker.decide(own);
        const events = own.view.events;
        const switches = own.legal.filter(s => s.startsWith('switch '));
        if (i === prefix.length) {
          assert.equal(state.turn, 10);
          assert(events.includes('|-activate|' + side + 'a: Garganacl|move: Magma Storm|[of] ' + other + 'a: Heatran'));
          assert(events.includes('|-damage|' + other + 'a: Heatran|0 fnt|[from] Salt Cure'));
          const faint = events.indexOf('|faint|' + other + 'a: Heatran');
          assert(faint >= 0 && events.slice(faint).some(e => e.startsWith('|switch|' + other + 'a: Samurott|')));
          assert(!events.some(e => e.startsWith('|-end|' + side + 'a: Garganacl|Magma Storm')));
          assert.deepEqual(switches, ['switch 2', 'switch 3', 'switch 4', 'switch 5', 'switch 6']);
        } else if (state.turn === 9) {
          assert.deepEqual(switches, []);
        }
        assert.deepEqual(state.missing, [], side + ' missing orders in seed ' + seed + ' turn ' + state.turn);
        assert.deepEqual(state.extra, [], side + ' unexpected orders in seed ' + seed + ' turn ' + state.turn);
      }
      if (i === prefix.length) {
        assert(own);
        console.log(seed, side, 'turn 10, five switches restored');
        break;
      }
      turn = game.next(turn.value.map(o => {
        const action = prefix[i][Number(o.side !== side)];
        assert(o.legal.includes(action), 'Illegal fixture order at step ' + i);
        return action;
      }));
    }
  } finally {
    game.return();
  }
}
try {
  for (const side of ['p1', 'p2']) await check(side);
} finally {
  checker.stop();
}
