// Reproduce the turn-five source replacement using only local Showdown.
// Also check the move request while the original trapper is still active.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { testFixture } = require('../dist/src/formats.js');
const seed = 92014760;
const format = 'gen9ou';
const checker = pipePlayer([join(process.env.CARGO_TARGET_DIR || 'engine/target','release/sample_check')], 1000);

async function test(orders, trapped, side) {
  const flipped = side === 'p2';
  const teams = testFixture(seed, 'extended');
  const g = match(seed, { p1: 'test-a', p2: 'test-b' }, format, flipped ? teams.reverse() : teams);
  try {
    let next = g.next();
    for (const turn of orders) {
      assert(!next.done);
      const input = next.value.map(o => turn[o.side === side ? 0 : 1]);
      assert(input.every(Boolean));
      next = g.next(input);
    }
    assert(!next.done);
    const a = next.value.find(o => o.side === side);
    assert(a);
    const events = a.view.events;
    assert(events.some(e => e.includes('move: Magma Storm|[of]')));
    assert.equal(events.some(e => e.startsWith('|faint|') && e.endsWith(': Heatran')), !trapped);
    assert.equal(a.legal.filter(s => s.startsWith('switch ')).length, trapped ? 0 : 4);
    await checker.start({side,format,seed:stream(seed, side + '-bot')});
    const check = await checker.decide(a);
    assert.deepEqual(check.missing, [], 'Missing switches as ' + side);
    assert.deepEqual(check.extra, [], 'False escape as ' + side);
    console.log(side, 'turn', check.turn, trapped ? 'trapper active' : 'trapper replaced', a.legal.length, 'orders verified');
  } finally { g.return(); }
}
try {
  for (const side of ['p1','p2']) {
    await test([['team 3','team 4'],['move 1','move 1']], true, side);
    await test([['team 1','team 4'],['switch 6','move 1'],['move 1','move 2'],
      ['move 4','move 2'],['switch 3'],['move 3','move 1'],[null,'switch 3']], false, side);
  }
} finally { checker.stop(); }
