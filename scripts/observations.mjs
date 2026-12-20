// Capture only player-visible requests from actual Showdown games.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { match, play, stream } = require('../dist/src/battle.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const players = { p1: 'damage', p2: 'random' };
let id = 0;
const count = Number(process.argv[2] ?? 12);
for (let seed = 990; seed < 990 + count; seed++) {
  const side = seed % 2 ? 'p1' : 'p2';
  const record = play(seed, players);
  const game = match(seed, players);
  let i = 0, step = game.next();
  console.log(JSON.stringify({ id: ++id, op: 'start', format: FORMAT,
    revision: REVISION, side, seed: stream(seed, side + '-bot'), budgetMs: 250 }));
  while (!step.done) {
    step = game.next(step.value.map(offer => {
      if (offer.side === side) console.log(JSON.stringify({
        id: ++id, op: 'decide', ...offer.view, legal: offer.legal, budgetMs: 250,
      }));
      return record.inputs[i++][1];
    }));
  }
}
