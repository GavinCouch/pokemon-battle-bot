// Rebuild a single player's observable history at each decision. Pipe this
// into a local engine with --inspect to diagnose a recorded loss. No future
// inputs, opponent choices, team-generation seeds or outcomes are exported.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';

const [file, side, limit = '1000', ms = '100'] = process.argv.slice(2);
assert(file && ['p1', 'p2'].includes(side), 'Pass a replay file and p1 or p2');
const bytes = readFileSync(file);
const record = JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
assert.equal(record.revision, data.REVISION);
assert.equal(record.format, data.FORMAT);
const budgetMs = Number(ms);
assert(Number.isSafeInteger(budgetMs) && budgetMs > 0 && budgetMs <= 600000);
assert(Number.isSafeInteger(Number(limit)) && Number(limit) > 0);
const game = battle.match(record.seed, record.players, record.format);
let id = 0, index = 0, decisions = 0;
console.log(JSON.stringify({ op: 'start', id: ++id, format: record.format, revision: data.REVISION,
  side, seed: battle.stream(record.seed, side + '-bot'), budgetMs }));
let next = game.next();
while (!next.done && decisions < Number(limit)) {
  const choices = next.value.map(offer => {
    if (side === offer.side) {
      decisions++;
      console.log(JSON.stringify({ op: 'decide', id: ++id, ...offer.view, legal: offer.legal, budgetMs }));
    }
    const [who, action] = record.inputs[index++];
    assert.equal(who, offer.side);
    assert(offer.legal.includes(action));
    return action;
  });
  next = game.next(choices);
}
if (next.done) assert.equal(next.value.winner, record.winner);
