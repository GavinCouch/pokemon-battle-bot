import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { quantile } from '../src/statistics';

type Category = {
  label: string; count: number; predicted: number; correct: number;
  forecast: number; frequency: number; brier: number;
};
const root = join(__dirname, '../../benchmarks');
const load = (name: string) => JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'));
const round = (x: number) => Number(x.toFixed(6));

for (const name of ['foul', 'laplace']) {
  test('recompute opponent forecast metrics for ' + name, () => {
    const games = load('stage-4/' + name + '/summary');
    const report = load('stage-5/opponent/' + name);
    for (const key of ['format', 'revision', 'seed', 'games']) assert.equal(report[key], games[key]);
    assert.equal(report.opponent, games.playerB.name);
    const categories: Category[] = report.classes;
    assert.equal(categories.length, 28);
    assert.equal(new Set(categories.map(x => x.label)).size, 28);
    const n = report.eligible;
    assert(n > 0 && n <= Math.min(games.playerA.decisions, games.playerB.decisions));
    const sum = (f: (x: Category) => number) => categories.reduce((a, x) => a + f(x), 0);
    assert.equal(sum(x => x.count), n);
    assert.equal(sum(x => x.predicted), n);
    assert(Math.abs(sum(x => x.forecast) - 1) < 14e-6);
    for (const x of categories) {
      assert(x.forecast >= 0 && x.forecast <= 1);
      assert.equal(x.frequency, round(x.count / n));
      assert(x.correct >= 0 && x.correct <= Math.min(x.count, x.predicted));
    }
    const baseline = report.observedFrequencyBaseline;
    const majority = categories.reduce((a, b) => a.count >= b.count ? a : b);
    assert.equal(majority.label, baseline.majority);
    assert.equal(majority.frequency, baseline.accuracy);
    assert.equal(round(1 - sum(x => (x.count / n) ** 2)), baseline.brier);
    assert.equal(round(-sum(x => x.count ? x.count / n * Math.log(x.count / n) : 0)), baseline.logLoss);
    assert.equal(round(sum(x => x.correct) / n), report.model.accuracy);
    assert(Math.abs(sum(x => x.brier) - report.model.brier) < 15e-6);
    const gain = report.model.accuracy - baseline.accuracy;
    assert(report.accuracyGain95[0] <= gain && gain <= report.accuracyGain95[1]);
  });
}

type Totals = [number, number, number];
type PredictionPair = { seed: number; n: number; base: Totals; trial: Totals };
for (const name of ['foul', 'laplace']) {
  test('recalculate move predictions and paired intervals against ' + name, () => {
    const source = load((name === 'foul' ? 'stage-5/' : 'stage-4/') + name + '/summary');
    const saved = load('stage-5/replies/' + name);
    const rows: PredictionPair[] = readFileSync(join(root, 'stage-5/replies', name + '.jsonl'), 'utf8')
      .trim().split('\n').map(line => JSON.parse(line));
    for (const key of ['seed', 'pairs', 'revision', 'format']) assert.equal(saved[key], source[key]);
    assert.equal(saved.opponent, source.playerB.name);
    assert.equal(saved.pairs, rows.length);
    const total = rows.reduce((sum, row, index) => {
      assert.equal(row.seed, saved.seed + index);
      assert(Number.isInteger(row.n) && row.n >= 0);
      for (const values of [row.base, row.trial]) {
        assert(Number.isInteger(values[0]) && values[0] >= 0 && values[0] <= row.n);
        assert(values[1] >= 0 && values[1] <= 2 * row.n);
        assert(values[2] >= 0 && values[2] <= row.n);
      }
      return sum + row.n;
    }, 0);
    assert.equal(saved.decisions, total);
    assert(total > 0 && total <= Math.min(source.playerA.decisions, source.playerB.decisions));
    const keys = ['accuracy', 'brier', 'mass'];
    const precise = (value: number) => Number(value.toFixed(7));
    for (const side of ['base', 'trial'] as const) {
      for (const [i, key] of keys.entries()) {
        const sum = rows.reduce((s, row) => s + row[side][i], 0);
        assert.equal(saved[side][key], precise(sum / total));
      }
    }
    const deltas = rows.map(r => [r.n, ...r.trial.map((x, i) => x - r.base[i])]);
    const intervals: number[][] = [[], [], []];
    let state = 0x9708b323;
    for (let rep = 0; rep < 10_000; rep++) {
      const sums = [0, 0, 0, 0];
      for (let i = 0; i < rows.length; i++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        const row = deltas[Math.floor((state >>> 0) * rows.length / 4294967296)];
        for (let j = 0; j < 4; j++) sums[j] += row[j];
      }
      if (sums[0]) intervals.forEach((values, j) => values.push(sums[j + 1] / sums[0]));
    }
    intervals.forEach((values, i) => {
      values.sort((a, b) => a - b);
      assert.deepEqual(saved.change95[keys[i]], [.025, .975].map(p => precise(quantile(values, p))));
    });
  });
}
