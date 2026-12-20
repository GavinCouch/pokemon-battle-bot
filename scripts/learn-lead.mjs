// Hold every team, roll stream and opponent lead fixed. Change only our lead.
// A difference in the final outcome becomes a signal for the preview model.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import showdown from '#showdown';
import battle from '../dist/src/battle.js';
import formats from '../dist/src/formats.js';
import tactics from '../dist/src/tactics/rank.js';
import view from '../dist/src/tactics/view.js';
import lead from '../dist/src/tactics/lead.js';
import data from '../dist/src/data.js';

const format = 'gen9ou';
const split = formats.TRAIN_TEAMS * 7 / 8;

function game(seed, fixture, slot, foe) {
  const g = battle.match(seed, { p1: 'tactical', p2: 'tactical' }, format, fixture);
  const start = g.next();
  assert(start.value.every(o => o.view.request.teamPreview));
  const opening = view.observe(start.value.find(o => o.side === 'p1').view, format);
  const x = lead.leadFeatures(opening, opening.us[slot]);
  let t = g.next(start.value.map(o => 'team ' + (1 + (o.side === 'p1' ? slot : foe))));
  while (!t.done) t = g.next(t.value.map(o => tactics.tactical(o, format).action));
  const result = t.value.winner;
  return { x, score: result === 'tie' ? .5 : Number(result === 'p1') };
}

function sample(index, seed) {
  const rng = new showdown.PRNG(battle.stream(seed, 'ou-lead-experiment'));
  const validate = index % 8 === 7;
  const offset = validate ? split : 0;
  const range = validate ? formats.TRAIN_TEAMS - split : split;
  const a = rng.random(range);
  const b = (a + 1 + rng.random(range - 1)) % range;
  const fixture = [a + offset, b + offset];
  const foe = rng.random(6), leadA = rng.random(6), leadB = (leadA + 1 + rng.random(5)) % 6;
  const first = game(seed, fixture, leadA, foe);
  const second = game(seed, fixture, leadB, foe);
  const x = first.x.map((v, i) => v - second.x[i]);
  assert(x.every(Number.isFinite));
  return { seed, x, y: first.score - second.score, validate };
}

const dot = (x, w) => x.reduce((sum, v, i) => sum + v * w[i], 0);

function fit(rows) {
  const train = rows.filter(r => !r.validate);
  const valid = rows.filter(r => r.validate);
  // Ridge regression on paired differences. An intercept would break
  // antisymmetry when the two candidate leads exchange places.
  const weights = train[0].x.map(() => 0);
  for (let step = 0; step < 500; step++) {
    const gradient = weights.map(w => 20 * w);
    for (const { x, y } of train) {
      const error = dot(x, weights) - y;
      for (let i = 0; i < gradient.length; i++) gradient[i] += x[i] * error;
    }
    weights.forEach((_, i) => weights[i] -= gradient[i] / (train.length + 25));
  }
  const gain = valid.reduce((s, r) => s + Math.sign(dot(r.x, weights)) * r.y, 0);
  return { format, revision: data.REVISION, month: view.ou.month, cutoff: view.ou.cutoff,
    seed: rows[0].seed, pairs: rows.length, trainingPairs: train.length, validationPairs: valid.length,
    validationMargin: gain / valid.length, weights: weights.map(w => Number(w.toFixed(7))) };
}

if (isMainThread) {
  const [out, count = '4800', threads = '2', first = '7011000'] = process.argv.slice(2);
  const n = Number(count), workers = Number(threads), seed = Number(first);
  assert(out && n >= 8 && n % 8 === 0 && Number.isInteger(workers) && workers >= 1 && workers <= n);
  let completed = 0;
  const results = await Promise.all(Array.from({ length: workers }, (_, start) =>
    new Promise((resolve, reject) => {
      const local = [];
      const w = new Worker(new URL(import.meta.url), { workerData: { n, seed, start, workers } });
      w.on('message', result => {
        local.push(result);
        if (++completed % 200 === 0) console.error(completed, 'pairs completed');
      });
      w.on('error', reject);
      w.on('exit', code => code ? reject(Error('Worker exited ' + code)) : resolve(local));
    })));
  const rows = results.flat().sort((a, b) => a.seed - b.seed);
  assert(rows.length === n);
  const result = fit(rows);
  console.log(result);
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
} else {
  const { n, seed, start, workers } = workerData;
  for (let i = start; i < n; i += workers) parentPort.postMessage(sample(i, seed + i));
}
