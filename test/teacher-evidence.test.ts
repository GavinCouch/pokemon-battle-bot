import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pairedStats } from '../src/statistics';

const result = JSON.parse(readFileSync('docs/ou-teacher.json', 'utf8'));
const digest = /^[0-9a-f]{64}$/;

test('teacher evidence reconciles the legal menu and training totals', () => {
  assert.equal(result.defaultChanged, false);
  assert.equal(result.leagueCredit, 0);
  assert.equal(result.worlds, 8);
  assert.equal(result.threadsPerPlayer, 1);
  for (const fold of [result.data.train, result.data.val]) {
    const r = fold.reviewed;
    assert.match(fold.digest, digest);
    assert.equal(fold.games, fold.eligible);
    assert.equal(r.games, fold.eligible);
    assert.equal(r.preview, 2 * r.games);
    assert.equal(r.searched, fold.decisions);
    assert.equal(r.nodes, r.searched * fold.nodes);
    assert.equal(r.orders, r.searched + r.preview + r.forced);
  }
  for (const id of ['coverage', 'balanced', 'outcome', 'consensus', 'paired']) {
    const t = result.targets[id];
    assert.deepEqual(t.fits.map((f: { seed: number }) => f.seed), [271227, 271228, 271229]);
    for (const f of t.fits) {
      assert(f.nativeMaxError >= 0 && f.nativeMaxError < 5e-6);
      assert(Number.isInteger(f.selectedEpoch) && f.selectedEpoch > 0);
    }
    for (const fold of [t.standard, t.reconstructed]) {
      assert.equal(fold.seeds.length, 3);
      const mean = fold.seeds.reduce((a: number, b: number) => a + b, 0) / 3;
      assert(Math.abs(fold.change - mean) < 1e-9);
      assert(fold.paired95[0] <= mean && mean <= fold.paired95[1]);
    }
  }
});

test('reproduce both direct trials, including losing late games and removing earlier matchups', () => {
  const seeds = new Set<number>();
  const passes: string[] = [];
  for (const trial of result.trials) {
    assert.match(trial.protocol, digest);
    assert.match(trial.model, digest);
    assert.deepEqual(trial.comparisons.map((p: { pool: string }) => p.pool), ['extended', 'mixed']);
    let qualified = true;
    for (const block of trial.comparisons) {
      const { pairs, orderedLegs, priorPreviewSensitivity: filtered } = block;
      assert.equal(pairs, 1000);
      assert.equal(block.workers, 16);
      assert.equal(block.budgetMs, 50);
      assert.match(orderedLegs, /^[WDL]{2000}$/);
      const exclusions = new Set<number>(block.priorPairs);
      const late = new Set<number>(block.lateOrders);
      assert.equal(exclusions.size, filtered.excluded);
      assert.equal(exclusions.size, block.priorPairs.length);
      assert.equal(late.size, block.affectedLegs);
      assert.equal(block.lateOrders.length, block.measures[0].late + block.measures[1].late);
      for (const index of exclusions) assert(Number.isInteger(index) && index >= 0 && index < pairs);
      for (const leg of late) assert(Number.isInteger(leg) && leg >= 0 && leg < 2 * pairs);
      const scores: number[][] = [], stressed: number[][] = [];
      for (let i = 0; i < pairs; i++) {
        const seed = block.seed + i;
        assert(!seeds.has(seed));
        seeds.add(seed);
        const pair = [0, 1].map(j => 'LDW'.indexOf(orderedLegs[2 * i + j]) / 2);
        scores.push(pair);
        stressed.push(pair.map((s, j) => late.has(2 * i + j) ? 0 : s));
      }
      const keep = (_: number[], i: number) => !exclusions.has(i);
      assert.deepEqual(pairedStats(scores), block.stats);
      assert.deepEqual(pairedStats(stressed), block.sensitivity);
      assert.deepEqual(pairedStats(scores.filter(keep)), filtered.plain);
      assert.deepEqual(pairedStats(stressed.filter(keep)), filtered.stressed);
      assert.equal(block.verifiedReplays, pairs * 2);
      assert.equal(block.referee.games, pairs * 2);
      assert.equal(block.unavailable + block.referee.rejections + block.referee.mismatches, 0);
      assert.deepEqual(block.fallbackGames, [0, 0]);
      for (let k = 0; k < 2; k++) {
        assert.equal(block.stateChecks[k].games, pairs * 2);
        assert.equal(block.stateChecks[k].requests + 2 * pairs, block.measures[k].orders);
      }
      const pass = block.stats.score95[0] > .5 && block.sensitivity.score95[0] > .5;
      assert.equal(block.satisfiesScoreGate, pass);
      qualified &&= pass && exclusions.size === 0 && digest.test(block.scheduleDigest);
    }
    if (qualified) passes.push(trial.target);
  }
  assert.equal(seeds.size, 4000);
  assert.deepEqual(passes, ['outcome']);
});

test('teacher depth keeps excluded games out, locks early stopping and reconciles all model comparisons', () => {
  const report = JSON.parse(readFileSync('docs/ou-depth.json', 'utf8'));
  assert.equal(report.leagueCredit, 0);
  assert.equal(report.defaultChanged, false);
  const { ordinary, deliberate, development } = report.folds;
  for (const [fold, nodes] of [[ordinary, 6144], [deliberate, 12288], [development, 16384]]) {
    const { menus } = fold;
    assert.equal(fold.credit, 0);
    assert.equal(menus.orders, menus.preview + menus.forced + menus.searched);
    assert.equal(menus.games, fold.eligible);
    assert.equal(menus.preview, fold.eligible * 2);
    assert.equal(menus.searched, fold.searches);
    assert.equal(menus.nodes, fold.searches * nodes);
    assert.equal(menus.nodes, fold.acceptedSimulations);
    assert.equal(fold.completed, fold.attempts - fold.excluded.cut);
    const rejected = Object.values<number>(fold.excluded).reduce((a, b) => a + b, 0);
    assert.equal(fold.eligible, fold.attempts - rejected);
    assert.equal(fold.eligible, fold.bySeatWins[0] + fold.bySeatWins[1]);
  }
  const { cohort, seeds, schedule, arms } = report.method;
  const { compact, breadth, hybrid, historical, pooled } = cohort.sources;
  assert.equal(ordinary.seal, cohort.ordinary);
  assert.equal(deliberate.seal, cohort.deliberate);
  assert.equal(cohort.prior, result.data.train.digest);
  assert.equal(cohort.aligned, compact.games);
  assert.equal(compact.games, cohort.sources.deliberate.games);
  assert.equal(breadth.games, hybrid.games);
  for (const field of ['games', 'positions', 'simulations']) {
    assert.equal(pooled[field], historical[field] + hybrid[field]);
    assert.equal(hybrid[field] - cohort.sources.deliberate[field], breadth[field] - compact[field]);
  }
  assert.equal(development.eligible, 767);
  assert.equal(report.models.length, 18);
  assert.equal(arms.length, 6);
  assert.deepEqual(seeds, [271227, 271228, 271229]);
  const seen = new Set<string>();
  const close = (a: number, b: number) => assert(Math.abs(a - b) < 1e-8, a + ' vs ' + b);
  for (const fit of report.models) {
    assert(arms.includes(fit.arm) && seeds.includes(fit.seed));
    assert.match(fit.sha256, digest);
    seen.add([fit.arm, fit.seed].join('/'));
    assert.equal(fit.nextStep, schedule.steps * schedule.epochs);
    assert.equal(fit.selectionCurve.length, schedule.epochs);
    assert.equal(fit.selected, fit.selectionCurve.indexOf(Math.min(...fit.selectionCurve)) + 1);
    close(fit.validationBrier, Math.min(...fit.selectionCurve));
    close(fit.lateChange, fit.selectionCurve.at(-1) - fit.validationBrier);
    close(fit.gap, fit.validationBrier - fit.trainingBrier);
    assert(fit.native.max_error >= 0 && fit.native.max_error < 5e-6);
  }
  assert.equal(seen.size, 18);
  const mean = (v: number[]) => v.reduce((s, n) => s + n, 0) / v.length;
  for (const key of Object.keys(report.comparisons)) {
    const [a, b] = key.split('-');
    for (const [relative, field] of [['brier', 'brier'], ['loss', 'logLoss'], ['accuracy', 'accuracy']]) {
      const x = report.comparisons[key][relative];
      const values = (name: string) => report.results[name].map((r: Record<string, number>) => r[field]);
      const first = values(a), second = values(b);
      close(x.a, mean(first));
      close(x.b, mean(second));
      close(x.change, mean(first) - mean(second));
      assert.equal(x.bySeed.length, seeds.length);
      for (let k = 0; k < seeds.length; k++) close(x.bySeed[k], first[k] - second[b === 'base' ? 0 : k]);
      assert(x.paired95[0] <= x.change && x.change <= x.paired95[1]);
    }
  }
});
