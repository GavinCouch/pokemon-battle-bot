import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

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
