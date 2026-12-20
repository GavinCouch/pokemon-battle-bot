// The predictor receives only the player's private channel. After it returns,
// use the opponent's commitment as a label, including moves prevented by a KO.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { Dex, toID } = require('#showdown');
const dir = process.argv[2];
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
assert.equal(summary.revision, REVISION);
assert.equal(summary.format, FORMAT);
assert.equal(summary.games, 2 * summary.pairs);
const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const infer = process.argv.includes('--illusion');
const predictor = pipePlayer([join(target, 'release/posterior'), '--sets', ...(infer ? ['--illusion'] : [])], 1000);
const identities = { decisions: 0, disguised: 0, correctForm: 0, falseAlarm: 0, wrongForm: 0 };

// A set stretches across one or more strata. In each stratum, the
// probability of a hit is its total overlap with matching sets, normalized
// by the stratum width. The draws in different strata are independent.
function coverage(sets, matches, n) {
  const hits = Array(n).fill(0);
  let total = 0;
  for (const set of sets) {
    const start = total;
    total += set[0] * n;
    if (!matches(set)) continue;
    for (let i = Math.floor(start); i < Math.min(n, total); i++) {
      hits[i] += Math.min(i + 1, total) - Math.max(i, start);
    }
  }
  if (sets.length) assert(Math.abs(total - n) < 0.001);
  return 1 - hits.reduce((miss, p) => miss * Math.max(0, 1 - p), 1);
}
const toy = [[.375, true], [.625, false]];
assert.equal(coverage(toy, x => x[1], 2), .75);
assert.equal(coverage(toy, x => x[1], 8), 1);
assert.equal(coverage([[.25, true], [.5, false], [.25, true]], x => x[1], 2), .75);
assert.equal(coverage(toy, () => false, 16), 0);

const groups = {};
let skipped = 0, excludedGames = 0, alreadyKnown = 0;
const missed = new Map();
function add(name, probabilities) {
  const row = groups[name] ??= { n: 0, missing: 0, mass: 0, independent8: 0, stratified8: 0, stratified16: 0 };
  row.n++;
  row.missing += Number(!probabilities.mass);
  for (const [k, v] of Object.entries(probabilities)) row[k] += v;
}
function measure(result, move) {
  const id = toID(move);
  if (result.known.some(x => x && toID(x) === id)) { alreadyKnown++; return; }
  const sets = result.sets;
  const matches = ([, moves]) => moves.some(m => toID(m) === id);
  const mass = Math.min(1, sets.reduce((s, set) => s + (matches(set) ? set[0] : 0), 0));
  const metrics = { mass, independent8: 1 - (1 - mass) ** 8,
    stratified8: coverage(sets, matches, 8), stratified16: coverage(sets, matches, 16) };
  add('unrevealed', metrics);
  if (!mass) missed.set(id, 1 + (missed.get(id) ?? 0));
  const m = Dex.moves.get(id);
  if (m.category === 'Status') add('status', metrics);
  else if (m.priority > 0) add('priorityAttack', metrics);
  else add('otherAttack', metrics);
  if (id === 'extremespeed') add('extremeSpeed', metrics);
}

async function replay(seed, game) {
  const side = game === 1 ? 'p1' : 'p2', foe = game === 1 ? 'p2' : 'p1';
  const record = JSON.parse(gunzipSync(readFileSync(join(dir, seed + '-' + game + '.json.gz'))));
  assert.equal(record.seed, seed);
  assert.equal(record.revision, REVISION);
  assert.equal(record.format, FORMAT);
  await predictor.start({ side, format: FORMAT, seed: stream(seed, side + '-bot') });
  const battle = match(seed, record.players);
  const labels = [];
  let i = 0, turn = battle.next();
  while (!turn.done) {
    const us = turn.value.find(o => o.side === side);
    const result = us && await predictor.decide(us);
    const actions = turn.value.map(o => {
      const [who, action] = record.inputs[i++];
      assert.equal(who, o.side);
      assert(o.legal.includes(action));
      // The referee labels the true identity after the prediction. Count
      // all ordinary paired turns here, even in games with a later reveal.
      if (infer && who === foe && result?.shown && !us.view.request.forceSwitch && o.view.request.active) {
        const actual = toID(o.view.request.side.pokemon[0].details.split(',')[0]);
        const disguised = ['zoroark', 'zoroarkhisui'].includes(actual) && toID(result.shown) !== actual;
        identities.decisions++;
        if (disguised) identities.disguised++;
        if (result.inferred) {
          if (!disguised) identities.falseAlarm++;
          else if (toID(result.inferred) === actual) identities.correctForm++;
          else identities.wrongForm++;
        }
      }
      if (who === foe && result && action.startsWith('move ') && !us.view.request.forceSwitch) {
        const move = o.view.request.active[0].moves[Number(action.split(' ')[1]) - 1];
        labels.push([result, move]);
      }
      return action;
    });
    turn = battle.next(actions);
  }
  assert.equal(turn.value.winner, record.winner);
  assert.equal(i, record.inputs.length);
  // A copied moveset or concealed identity breaks the starting set label.
  if (record.events.some(e => e.startsWith('|replace|' + foe) || e.startsWith('|-transform|' + foe))) {
    excludedGames++;
    return;
  }
  for (const [result, move] of labels) {
    if (!result.sets || !move || !move.pp || ['struggle', 'recharge'].includes(move.id)) { skipped++; continue; }
    measure(result, move.id);
  }
}

try {
  for (let pair = 0; pair < summary.pairs; pair++) {
    for (const game of [1, 2]) await replay(summary.seed + pair, game);
  }
} finally {
  predictor.stop();
}
for (const row of Object.values(groups)) {
  for (const key of ['mass', 'independent8', 'stratified8', 'stratified16']) row[key] /= row.n;
}
console.log(JSON.stringify({ games: summary.games, seed: summary.seed, revision: REVISION,
  ...(infer && { identities }), excludedGames, skipped, alreadyKnown, groups, missing: Object.fromEntries([...missed].sort()) }, null, 2));
