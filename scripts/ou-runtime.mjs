// Local fixed-work comparison. A pair here is one workload measured in
// both seat orders. Its score is meaningless as both bots are identical.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { benchmarkInputs } = require('../dist/src/benchmark-inputs');
const { guidedOUCommand } = require('../dist/src/models');
const { replay } = require('../dist/src/battle');
const { testFixture } = require('../dist/src/formats');
const { REVISION } = require('../dist/src/data');

const workers = 16, trials = 3072, budget = 5000;
const format = 'gen9ou', pool = 'mixed';
const [mode, first, second, target, modelRoot, value] = process.argv.slice(2);
const pairs = value ? 48 : 72;
assert(['run', 'check'].includes(mode) && target && process.argv.length <= 8 && value !== '',
  'Pass run|check ORIGINAL_BINARY CANDIDATE_BINARY OUTPUT [MODEL_DIR [OU_VALUE]]');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const base = resolve(target);
const builds = { original: resolve(first), final: resolve(second) };
const arms = ['original', 'final'];
const command = binary => {
  const args = guidedOUCommand(binary, modelRoot && resolve(modelRoot));
  // Never combine the transferred value model with a local OU head.
  if (value) {
    const index = args.indexOf('--value');
    assert(index >= 0);
    args.splice(index, 2);
  }
  args.push('--nodes', String(trials));
  if (value) args.push('--ou-value', resolve(value));
  return [...args, '--worlds', '8', '--threads', '1'];
};
const inputs = binary => benchmarkInputs(format, { name: 'search', command: command(binary) },
  { name: 'search-reference', command: command(binary) });
const before = inputs(builds.original), after = inputs(builds.final);
assert.notEqual(before.a.files[0].sha256, after.a.files[0].sha256, 'Use distinct builds');
assert.deepEqual(before.a.files.slice(1), after.a.files.slice(1));

function run(binary, dest, seed) {
  assert(!existsSync(dest), 'Use a new output directory for a timing run');
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  const cmd = JSON.stringify(command(binary));
  execFileSync(process.execPath, [
    'dist/src/benchmark.js', '--format', format, '--ou-teams', pool,
    '--pairs', String(pairs), '--workers', String(workers), '--seed', String(seed),
    '--budget', String(budget), '--trace', '--keep', 'all', '--out', dest,
    '--a', 'search', '--a-command', cmd, '--b', 'search-reference', '--b-command', cmd,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function validate(directory, expected, seed) {
  const summary = read(join(directory, 'summary.json'));
  const settings = read(join(directory, 'run.json'));
  assert.deepEqual(settings.inputs, expected);
  assert.deepEqual(summary.inputs, expected);
  assert.equal(summary.revision, REVISION);
  assert.equal(summary.seed, seed);
  assert.equal(summary.pairs, pairs);
  assert.equal(summary.games, pairs * 2);
  assert.equal(summary.verifiedReplays, summary.games);
  assert.equal(summary.workers, workers);
  assert.equal(summary.budgetMs, budget);
  assert.equal(summary.pool, pool);
  assert.equal(summary.unavailable, 0);
  assert(!('restoredGames' in summary), 'Timing interrupted');
  assert(Number.isFinite(summary.wallSeconds) && summary.wallSeconds > 0);
  for (const player of [summary.playerA, summary.playerB]) {
    assert.equal(player.fallbacks, 0);
    assert.equal(player.overBudget, 0);
  }
  return summary;
}

function verify(a, b, seed) {
  const totals = { orders: 0, events: 0, simulations: 0, edges: 0 };
  const rows = dir => readFileSync(join(dir, 'pairs.jsonl'), 'utf8');
  const scores = rows(a);
  assert.equal(scores, rows(b));
  const pairsData = scores.trim().split('\n').map(s => JSON.parse(s));
  assert.equal(pairsData.length, pairs);
  for (let i = 0; i < pairs; i++) {
    const id = seed + i;
    assert.equal(pairsData[i].seed, id);
    for (const leg of [1, 2]) {
      const load = (dir, kind) => gunzipSync(readFileSync(join(dir, id + '-' + leg + kind + '.json.gz')));
      const raw = load(a, '');
      assert(raw.equals(load(b, '')), 'Replay changed at ' + id + '-' + leg);
      const log = JSON.parse(raw);
      assert.equal(log.seed, id);
      assert.equal(log.format, format);
      assert.equal(log.revision, REVISION);
      assert.equal(log.unavailable, 0);
      assert.deepEqual(log.fixture, testFixture(id, pool));
      replay(log);
      const trace = dir => JSON.parse(load(dir, '.trace')).map(({ ms, ...row }) => {
        assert(Number.isFinite(ms) && ms >= 0 && ms <= budget);
        return row;
      });
      const original = trace(a);
      assert.deepEqual(original, trace(b));
      assert.deepEqual(original.map(r => [r.side, r.decision.action]), log.inputs);
      totals.orders += original.length;
      totals.events += log.events.length;
      for (const { decision } of original) {
        assert(!decision.fallback);
        if (decision.simulations !== undefined) {
          assert([0, trials].includes(decision.simulations));
          if (decision.simulations) assert.equal(decision.worlds, 8);
        }
        totals.simulations += decision.simulations ?? 0;
        totals.edges += decision.nodes ?? 0;
      }
    }
  }
  return totals;
}

const results = [];
for (let batch = 0; batch < 6; batch++) {
  const seed = (value ? 271230000 : 271170000) + batch * 100;
  const order = batch % 2 ? arms.slice().reverse() : arms;
  const dir = arm => join(base, batch + '-' + arm);
  if (mode === 'run') {
    for (const arm of order) run(builds[arm], dir(arm), seed);
  }
  const [left, right] = arms.map(arm => validate(dir(arm), inputs(builds[arm]), seed));
  assert.equal(left.cpu, right.cpu);
  assert.equal(left.node, right.node);
  const totals = verify(dir('original'), dir('final'), seed);
  for (const s of [left, right]) {
    assert.equal(s.playerA.decisions + s.playerB.decisions, totals.orders);
    assert.equal(s.playerA.nodes + s.playerB.nodes, totals.edges);
  }
  results.push({ seed, first: order[0], ...totals, original: left.wallSeconds, final: right.wallSeconds });
}
assert.deepEqual(inputs(builds.original), before);
assert.deepEqual(inputs(builds.final), after);
const total = field => results.reduce((s, r) => s + r[field], 0);
console.log(JSON.stringify({
  diagnostic: true, trainingCredit: 0, pairsPerRun: pairs, trials, workers, budget,
  inputs: [before.a.files, after.a.files], results, legsPerBuild: pairs * 2 * results.length,
  orders: total('orders'), events: total('events'), simulations: total('simulations'), edges: total('edges'),
  throughputGain: total('original') / total('final') - 1,
}, null, 2));
