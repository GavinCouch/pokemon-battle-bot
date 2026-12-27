import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const study = JSON.parse(readFileSync('docs/ou-forecast.json', 'utf8'));
const close = (x: number, y: number) => assert(Math.abs(x - y) < 1e-11);

test('every calibration game is predicted exactly once across purged folds', () => {
  assert.equal(study.credit, 0);
  assert.deepEqual(study.seeds, [279005, 279006, 279007]);
  assert.equal(study.folds.length, 5);
  let games = 0, rows = 0;
  for (const fold of study.folds) {
    assert.equal(fold.seed, study.seeds[0]);
    assert.equal(fold.batches, 1600);
    assert.equal(fold.predictionGames, 283);
    assert(fold.trainingGames > 0 && fold.trainingGames + fold.predictionGames < study.trainingGames);
    assert(fold.trainingRows > 0 && fold.trainingRows + fold.predictionRows < study.trainingChoices);
    games += fold.predictionGames;
    rows += fold.predictionRows;
  }
  assert.equal(games, 1415);
  assert.equal(rows, 78769);
  assert.equal(study.trainingGames, games);
  assert.equal(study.trainingChoices, rows);
  assert.equal(study.evaluationGames, 144);
  assert.equal(study.evaluationChoices, 8448);
  const expected = new Set(study.seeds.flatMap((s: number) => ['raw', 'context', 'online'].map(a => s + a)));
  for (const check of study.native) {
    assert(expected.delete(check.seed + check.model));
    assert.equal(check.rows, study.evaluationChoices);
    assert.equal(check.topChanges, 0);
    assert(check.maxError >= 0 && check.maxError < 4.7e-7);
  }
  assert.equal(expected.size, 0);
});

interface Comparison {
  games: number;
  seeds: number[];
  change: number;
  trial: number;
  baseline: number;
  paired95: [number, number];
}

test('the primary forecast improves but incremental history remains uncertain', () => {
  const c: Record<string, Record<string, Comparison>> = study.comparisons;
  const endpoints = ['allBrier', 'allNll'];
  const positive = (name: string) => endpoints.every(metric => c[name][metric].paired95[1] < 0);
  for (const [comparison, scores] of Object.entries(c)) {
    for (const [metric, s] of Object.entries(scores)) {
      assert(s.games > 0 && s.games <= study.evaluationGames);
      if (endpoints.includes(metric)) assert.equal(s.games, study.evaluationGames);
      assert.equal(s.seeds.length, study.seeds.length);
      assert(s.trial >= 0 && s.baseline >= 0);
      close(s.trial - s.baseline, s.change);
      close(s.seeds.reduce((sum, v) => sum + v, 0) / s.seeds.length, s.change);
      assert(s.paired95.every(Number.isFinite) && s.paired95[0] <= s.paired95[1]);
      const [trial, reference] = comparison.split('-');
      close(s.trial, c[trial + '-raw'][metric].trial);
      close(s.baseline, reference === 'raw' ? c['online-raw'][metric].baseline : c[reference + '-raw'][metric].trial);
    }
  }
  const regression = ['switch', 'tera', 'seen'].some(task =>
    ['Nll', 'Brier'].some(metric => c['online-raw'][task + metric].paired95[0] > 0));
  assert.equal(regression, study.binaryRegression);
  assert.equal(positive('online-raw') && !regression, study.primary);
  assert.equal(study.primary, true);
  assert.equal(study.primary && positive('online-context') && positive('online-opposite'), study.history);
  assert.equal(study.history, false);
  assert(c['online-context'].allBrier.paired95[1] > 0 && c['online-context'].allBrier.paired95[0] < 0);
});

test('all paired timing resamples use full repeats of equal work', () => {
  const { reuse } = study;
  assert(reuse.allResponsesIdentical);
  assert.deepEqual(reuse.commonWork, { requests: 2376, active: 2030, simulations: 337248, edges: 547549 });
  assert.equal(reuse.rows.length, 12);
  const pairs = Array.from({ length: 6 }, (_, i) => {
    const runs = reuse.rows.slice(2 * i, 2 * i + 2);
    assert.deepEqual(runs.map((v: { key: string }) => v.key), i % 2 ? ['memo', 'reference'] : ['reference', 'memo']);
    assert(runs.every((v: {i: number, elapsed: number, late: number}) => v.i === i && v.late === 0 && v.elapsed > 0));
    return [runs[i % 2].elapsed, runs[1 - i % 2].elapsed];
  });
  const samples: number[] = [];
  function resample(count: number, before: number, after: number) {
    if (!count) samples.push(before / after - 1);
    else for (const [a, b] of pairs) resample(count - 1, before + a, after + b);
  }
  resample(6, 0, 0);
  samples.sort((a, b) => a - b);
  const total = (k: number) => pairs.reduce((n, p) => n + p[k], 0);
  close(total(0) / total(1) - 1, reuse.gain);
  assert.equal(samples.length, reuse.resamples);
  close(samples[Math.floor(.025 * samples.length)], reuse.interval[0]);
  close(samples[Math.ceil(.975 * samples.length) - 1], reuse.interval[1]);
});
