// Offline analysis. Each worker receives only its own view and seed.
// Compare player A's forecast with the category of B's committed choice.
// The second worker labels B's available actions and never informs A.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { nativeCommand } = require('../dist/src/models.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const [dir, model] = process.argv.slice(2);
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(summary.revision, REVISION);
assert.equal(summary.format, FORMAT);
assert.equal(summary.games, 2 * summary.pairs);
const cmd = nativeCommand('policy');
if (model) cmd[1] = model;
const make = () => pipePlayer([...cmd, '--forecast'], 1000);
const workers = { p1: make(), p2: make() };
const counts = Array(28).fill(0);
const predicted = Array(28).fill(0);
const types = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground',
  'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy', 'stellar'];
const labels = ['switch', 'tera', 'pivot', ...types.map(type => 'attack-' + type),
  'heal', 'protect', 'sideCondition', 'status', 'boost', 'other'];
const stats = Array.from({ length: 28 }, () => ({ count: 0, correct: 0, mass: 0, squared: 0 }));
let eligible = 0, forced = 0, correct = 0, nll = 0, brier = 0;
const games = [];

async function replay(seed, swap, row) {
  const name = seed + (swap ? '-2' : '-1') + '.json.gz';
  const record = JSON.parse(gunzipSync(readFileSync(join(dir, name))));
  const us = swap ? 'p2' : 'p1';
  const them = swap ? 'p1' : 'p2';
  assert.equal(record.seed, seed);
  assert.equal(record.revision, REVISION);
  assert.equal(record.players[us], summary.playerA.name);
  assert.equal(record.players[them], summary.playerB.name);
  const game = match(seed, record.players);
  for (const side of ['p1', 'p2']) {
    await workers[side].start({ format: FORMAT, side, seed: stream(seed, side + '-bot') });
  }
  let i = 0, next = game.next();
  while (!next.done) {
    const offers = next.value;
    const predictions = await Promise.all(offers.map(o => workers[o.side].decide(o)));
    const actions = offers.map(o => {
      const [side, action] = record.inputs[i++];
      assert.equal(side, o.side);
      assert(o.legal.includes(action));
      return action;
    });
    if (offers.length === 2 && offers.every(o => o.legal.length > 1 && !o.view.request.forceSwitch)) {
      const foe = offers.findIndex(o => o.side === them);
      const a = predictions[foe].classes[actions[foe]];
      assert(Number.isInteger(a) && a >= 0 && a < 28);
      const logits = predictions[1 - foe].opponent;
      const high = Math.max(...logits);
      const best = logits.indexOf(high);
      const w = logits.map(x => Math.exp(x - high));
      const total = w.reduce((s, x) => s + x);
      counts[a]++;
      predicted[best]++;
      correct += Number(best === a);
      eligible++;
      row[0]++;
      row[1] += Number(best === a);
      row[2 + a]++;
      nll += Math.log(total) + high - logits[a];
      for (const [j, weight] of w.entries()) {
        const p = weight / total;
        const error = (p - Number(j === a)) ** 2;
        brier += error;
        stats[j].mass += p;
        stats[j].squared += error;
        if (j === a) {
          stats[j].count++;
          stats[j].correct += Number(j === best);
        }
      }
    } else forced++;
    next = game.next(actions);
  }
  assert.equal(i, record.inputs.length);
  assert.equal(next.value.winner, record.winner);
}
try {
  for (let i = 0; i < summary.pairs; i++) {
    const row = Array(30).fill(0);
    for (const swap of [false, true]) await replay(summary.seed + i, swap, row);
    games.push(row);
  }
} finally {
  workers.p1.stop();
  workers.p2.stop();
}
assert(eligible > 0 && counts.reduce((n, x) => n + x) === eligible);
const best = counts.indexOf(Math.max(...counts));
const prior = counts.map(n => n / eligible);
const round = x => Number(x.toFixed(6));
// Pair bootstrap for accuracy relative to the most common class in the
// complete test set, a constant baseline with hindsight.
let state = 0x41d3eed5;
const delta = [];
for (let r = 0; r < 5000; r++) {
  let n = 0, diff = 0;
  for (let i = 0; i < games.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const row = games[Math.floor((state >>> 0) / 4294967296 * games.length)];
    n += row[0];
    diff += row[1] - row[2 + best];
  }
  if (n) delta.push(diff / n);
}
delta.sort((a, b) => a - b);
console.log(JSON.stringify({
  format: FORMAT, revision: REVISION, seed: summary.seed, opponent: summary.playerB.name,
  games: summary.games, eligible, excludedBatches: forced,
  observedFrequencyBaseline: { majority: labels[best], accuracy: round(prior[best]),
    logLoss: round(-prior.reduce((s, p) => s + (p ? p * Math.log(p) : 0), 0)),
    brier: round(1 - prior.reduce((s, p) => s + p * p, 0)) },
  model: { accuracy: round(correct / eligible), logLoss: round(nll / eligible), brier: round(brier / eligible) },
  accuracyGain95: [.025, .975].map(q => round(delta[Math.ceil(q * delta.length) - 1])),
  classes: stats.map(({ count, correct, mass, squared }, i) => ({
    label: labels[i], count, predicted: predicted[i], correct, forecast: round(mass / eligible),
    frequency: round(count / eligible), brier: round(squared / eligible),
  })),
}, null, 2));
