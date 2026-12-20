// Offline evaluation only. Send current observations (never the fixture,
// seed or opposing request) to the prediction process. Recover the actual
// sets only after its last response. Resample both games of each pair.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { Teams, toID } = require('#showdown');
const dir = process.argv[2];
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(summary.revision, REVISION);
assert.equal(summary.format, FORMAT);
assert.equal(summary.games, 2 * summary.pairs);
const predictor = pipePlayer([join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release', 'posterior')], 1000);
const rows = [];
let unknown = 0, eligible = 0, discardedGames = 0;
const metrics = ['accuracy', 'brier', 'negativeLogLikelihood'];
function losses(p, label) {
  const entries = Object.entries(p);
  assert(Math.abs(entries.reduce((s, [, w]) => s + w, 0) - 1) < 1e-5);
  const correct = entries.find(([name]) => toID(name) === label)?.[1] ?? 0;
  const top = entries.sort(([, a], [, b]) => b - a)[0][0];
  const brier = 1 - 2 * correct + entries.reduce((s, [, w]) => s + w * w, 0);
  return [Number(toID(top) === label), brier, -Math.log(Math.min(1, Math.max(correct, 1e-6)))];
}

async function measure(seed, game, row) {
  const side = game === 1 ? 'p1' : 'p2';
  const foe = game === 1 ? 'p2' : 'p1';
  const record = JSON.parse(gunzipSync(readFileSync(join(dir, seed + '-' + game + '.json.gz'))));
  assert.equal(record.seed, seed);
  assert.equal(record.format, FORMAT);
  assert.equal(record.revision, REVISION);
  await predictor.start({ side, format: FORMAT, seed: stream(seed, side + '-bot') });
  const offers = match(seed, record.players);
  const predictions = [];
  let i = 0, next = offers.next();
  while (!next.done) {
    const offer = next.value.find(o => o.side === side);
    if (offer) {
      const result = await predictor.decide(offer);
      if (result.items) predictions.push(result);
    }
    next = offers.next(next.value.map(o => {
      const [who, action] = record.inputs[i++];
      assert.equal(who, o.side);
      return action;
    }));
  }
  assert.equal(next.value.winner, record.winner);
  // Disguises, transformations and transfers can make the starting identity
  // or item incorrect even when the active name matches. Skip the whole game.
  if (record.events.some(e => ['|replace|', '|-transform|', '|-item|'].some(prefix => e.startsWith(prefix + foe)))) {
    discardedGames++;
    return;
  }
  const sets = Teams.generate(FORMAT, { seed: stream(seed, foe + '-team') });
  for (const { species, items } of predictions) {
    const exact = sets.filter(s => toID(s.species) === toID(species));
    if (exact.length !== 1) { unknown++; continue; }
    eligible++;
    const values = items.flatMap(x => losses(x, toID(exact[0].item)));
    row[0]++;
    values.forEach((v, j) => row[j + 1] += v);
  }
}

try {
  for (let pair = 0; pair < summary.pairs; pair++) {
    const row = Array(7).fill(0);
    for (const game of [1, 2]) await measure(summary.seed + pair, game, row);
    rows.push(row);
  }
} finally {
  predictor.stop();
}
assert(eligible);
let state = 0x78513741;
function sample() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return rows[Math.floor((state >>> 0) / 4294967296 * rows.length)];
}
const scores = metrics.map(() => []);
for (let r = 0; r < 5000; r++) {
  let count = 0;
  const totals = [0, 0, 0];
  for (let i = 0; i < rows.length; i++) {
    const row = sample();
    count += row[0];
    for (let j = 0; j < totals.length; j++) totals[j] += row[j + 4] - row[j + 1];
  }
  if (count > 0) totals.forEach((x, j) => scores[j].push(x / count));
}
const results = { games: summary.games, seed: summary.seed, revision: REVISION, discardedGames, eligible, unknown };
const mean = column => rows.reduce((s, row) => s + row[column], 0) / eligible;
metrics.forEach((name, j) => {
  const sorted = scores[j].sort((a, b) => a - b);
  results[name] = { baseline: mean(j + 1), history: mean(j + 4),
    delta95: [.025, .975].map(q => sorted[Math.ceil(q * sorted.length) - 1]) };
});
console.log(JSON.stringify(results, null, 2));
