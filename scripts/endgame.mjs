// Separate, post-match oracle. A completed replay deliberately supplies
// the referee with both full teams. Neither seat's engine runs here.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Battle } = require('#showdown');
const { replay, stream } = require('../dist/src/battle.js');
const file = 'benchmarks/stage-4/reviews/420183672-1.json.gz';
const record = JSON.parse(gunzipSync(readFileSync(file)));
replay(record);
const count = Number(process.argv[2] ?? 1024);
assert(Number.isSafeInteger(count) && count > 0 && count <= 1e6);
const { seed } = record;
const battle = new Battle({
  formatid: record.format, seed: stream(seed, 'battle'),
  p1: { name: 'p1', seed: stream(seed, 'p1-team') },
  p2: { name: 'p2', seed: stream(seed, 'p2-team') },
});
for (const [side, action] of record.inputs.slice(0, -2)) battle.choose(side, action);
assert.equal(battle.turn, 34);
const [ours, theirs] = battle.sides.map(s => {
  assert.equal(s.pokemonLeft, 1);
  return s.active[0];
});
assert.equal(ours.moves[0], 'closecombat');
assert.equal(ours.teraType, 'Steel');
assert.equal(theirs.moves[0], 'facade');
assert.equal(theirs.moves[2], 'closecombat');
// Use a fresh decode per turn so one trial cannot modify the next.
const pos = JSON.stringify(battle.toJSON());
battle.destroy();
const commands = [['move 1', 'move 1 terastallize'], ['move 1', 'move 3']];
const outcomes = commands[0].map(x => commands[1].map(y => {
  let wins = 0;
  for (let i = 0; i < count; i++) {
    const b = Battle.fromJSON(pos);
    b.resetRNG(stream(i, 'final-duel'));
    b.makeChoices(x, y);
    assert(b.ended && ['p1', 'p2'].includes(b.winner));
    wins += Number(b.winner === 'p1');
    b.destroy();
  }
  return wins / count;
}));
// If both sides mix, each makes the other player's two options indifferent.
const [[a, b], [c, d]] = outcomes;
const determinant = a - b - c + d;
const useTera = (a - b) / determinant, facade = (d - b) / determinant;
assert([useTera, facade].every(p => p > 0 && p < 1));
const value = (a * d - b * c) / determinant;
console.log(JSON.stringify({ seed, turn: 34, revision: record.revision, rollsPerCell: count,
  rows: ['Close Combat', 'Steel Tera + Close Combat'], columns: ['Facade', 'Close Combat'],
  outcomes, useTera, facade, value }, null, 2));
