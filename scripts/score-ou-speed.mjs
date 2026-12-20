// Offline evaluation. The native predictor receives one seat's observations.
// The evaluator reads labels from the opposing preview only after replay.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { REVISION } = require('../dist/src/data.js');
const { toID } = require('#showdown');
const [dir, output, n] = process.argv.slice(2);
assert(dir && output, 'Pass the benchmark folder, paired totals path and optional pair count');
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
const { format, revision, seed } = summary;
const pairs = n === undefined ? summary.pairs : Number(n);
assert(format === 'gen9ou' && revision === REVISION && summary.games === 2 * summary.pairs);
assert(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= summary.pairs);
const predictor = pipePlayer([join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release', 'posterior'),
  '--ou-speed'], 1000);
const rows = [];
const metrics = ['speedBrier', 'speedAccuracy', 'itemBrier', 'moveBrier'];
let decisions = 0, uncertain = 0, changed = 0, excluded = 0;

function scores(sets, label, col) {
  let mass = 0;
  const speed = new Map(), moves = new Map(), items = new Map();
  function add(m, k, p) { m.set(k, (m.get(k) || 0) + p); }
  for (const set of sets) {
    const p = set[col];
    assert(p >= 0 && p <= 1.00001);
    mass += p;
    add(speed, set[2], p);
    add(items, toID(set[3]), p);
    for (const name of set[4]) add(moves, toID(name), p);
  }
  assert(Math.abs(mass - 1) < 1e-5);
  function brier(map, correct) {
    return 1 - 2 * (map.get(correct) || 0) + [...map.values()].reduce((s, p) => s + p * p, 0);
  }
  const item = toID(label.item);
  const half = ['ironball', 'machobrace', 'poweranklet', 'powerband', 'powerbelt', 'powerbracer',
    'powerlens', 'powerweight'].includes(item);
  const exact = Math.floor(label.stats.spe * (item === 'choicescarf' ? 1.5 : half ? .5 : 1));
  const top = [...speed].sort(([k, p], [l, q]) => q - p || k - l)[0][0];
  const real = new Set(label.moves.map(toID));
  const all = new Set([...real, ...moves.keys()]);
  let moveBrier = 0;
  for (const name of all) moveBrier += ((moves.get(name) || 0) - Number(real.has(name))) ** 2;
  return [brier(speed, exact), Number(top === exact), brier(items, item), moveBrier];
}

async function evaluate(key, num, row) {
  const side = num === 1 ? 'p1' : 'p2';
  const record = JSON.parse(gunzipSync(readFileSync(join(dir, key + '-' + num + '.json.gz'))));
  assert.equal(record.seed, key);
  assert.equal(record.format, format);
  assert.equal(record.revision, revision);
  await predictor.start({ side, format, seed: stream(key, side + '-bot') });
  const g = match(key, record.players, format, record.fixture);
  const predictions = [];
  let i = 0, turn = g.next();
  const preview = turn.value;
  assert(preview.length === 2 && preview.every(o => o.view.request.teamPreview));
  while (!turn.done) {
    const us = turn.value.find(o => o.side === side);
    if (us && !us.view.request.teamPreview) {
      const result = await predictor.decide(us);
      decisions++;
      if (result.eligible) uncertain++;
      if (result.sets) { changed++; predictions.push(result); }
    }
    turn = g.next(turn.value.map(o => {
      const [seat, command] = record.inputs[i++];
      assert.equal(seat, o.side);
      return command;
    }));
  }
  assert.equal(i, record.inputs.length);
  assert.equal(turn.value.winner, record.winner);
  const foe = preview.find(o => o.side !== side);
  const team = foe.view.request.side.pokemon;
  const unreliable = record.events.some(e => e.startsWith('|replace|') || e.startsWith('|-transform|'));
  for (const { species, sets } of predictions) {
    const labels = team.filter(p => toID(p.details.split(',')[0]) === toID(species));
    if (unreliable || labels.length !== 1 || sets.some(s => s[2] === null)) { excluded++; continue; }
    const values = [0, 1].flatMap(index => scores(sets, labels[0], index));
    row[0]++;
    for (const [index, value] of values.entries()) row[index + 1] += value;
  }
}

try {
  for (let j = 0; j < pairs; j++) {
    const row = Array(1 + 2 * metrics.length).fill(0);
    for (const num of [1, 2]) await evaluate(seed + j, num, row);
    rows.push(row);
    if ((j + 1) % 100 === 0) console.error('Verified', j + 1, 'pairs');
  }
} finally { predictor.stop(); }

const count = changed - excluded;
assert(count > 0 && count === rows.reduce((s, row) => s + row[0], 0));
writeFileSync(output, rows.map(a => JSON.stringify(a) + '\n').join(''));
const deltas = metrics.map(() => []);
let bits = 0x57c0fbea;
for (let i = 0; i < 10000; i++) {
  const totals = metrics.map(() => 0);
  let n = 0;
  for (let j = 0; j < pairs; j++) {
    bits ^= bits << 13;
    bits ^= bits >>> 17;
    bits ^= bits << 5;
    const row = rows[Math.floor((bits >>> 0) / 2 ** 32 * pairs)];
    n += row[0];
    for (let k = 0; k < metrics.length; k++) totals[k] += row[k + 1 + metrics.length] - row[k + 1];
  }
  if (n) totals.forEach((s, k) => deltas[k].push(s / n));
}
const mean = column => rows.reduce((s, row) => s + row[column], 0) / count;
const report = { revision, format, seed, pairs, decisions, uncertain, changed, excluded, count };
metrics.forEach((name, j) => {
  const sorted = deltas[j].sort((a, b) => a - b);
  report[name] = { before: mean(j + 1), after: mean(j + 1 + metrics.length),
    delta95: [.025, .975].map(q => sorted[Math.ceil(q * sorted.length) - 1]) };
});
console.log(JSON.stringify(report, null, 2));
