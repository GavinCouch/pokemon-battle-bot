import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const data = JSON.parse(readFileSync('docs/ou-exposure.json', 'utf8'));
const baseline = JSON.parse(readFileSync('docs/ou-replay-controls.json', 'utf8'));
const arms = ['broad', 'both', 'random', 'varied'];
const close = (x: number, y: number, tol = 1e-11) => assert(Math.abs(x - y) < tol);
const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
const interval = (bounds: number[]) => {
  assert.equal(bounds.length, 2);
  assert(bounds.every(Number.isFinite) && bounds[0] <= bounds[1]);
};

test('only corrected development data count for the replay exposure comparison', () => {
  const prior = baseline.protocol;
  assert.equal(data.leagueCredit, 0);
  assert.equal(data.defaultChanged, false);
  assert.equal(data.testUsed, false);
  assert.equal(data.split, 'validation');
  assert.equal(data.device, 'cpu');
  assert.equal(prior.device, 'mps');
  assert.deepEqual(data.seeds, prior.seeds);
  assert.deepEqual(data.seeds, [279005, 279006, 279007]);
  assert.equal(data.correctedRows, prior.inputs);
  assert.equal(data.mechanics, prior.mechanics);
  assert.deepEqual([data.trainingGames, data.trainDecisions, data.developmentGames, data.developmentDecisions],
    [1415, 78769, 144, 8448]);
  assert.equal(data.strictDevelopmentGames, 12);
  assert.deepEqual([data.steps, data.batch, data.bootstrap], [1600, 768, 10000]);
  const checks = data.verification;
  assert.equal(checks.fits, data.seeds.length * (1 + 3 * 2));
  assert.equal(checks.restores, data.seeds.length * (1 + 3 * 3));
  assert.equal(checks.exactNextSteps, checks.restores);
  assert.equal(checks.positionsChecked, 8448 * checks.restores);
  assert.equal(checks.topChanges, 0);
  assert(checks.maxNativeError >= 0 && checks.maxNativeError <= 1e-4);
  assert(checks.maxError >= 0 && checks.maxError < 1e-5);
  assert(checks.checks > 1000);
});

test('smaller cohorts match exposure per choice and keep the original budget as a control', () => {
  assert.deepEqual(Object.keys(data.cohorts).sort(), [...arms].sort());
  for (const name of arms) {
    const trials = data.cohorts[name];
    assert.equal(trials.length, 3);
    for (const [index, r] of trials.entries()) {
      assert.equal(r.seed, data.seeds[index]);
      assert.equal(r.games, name === 'broad' ? 1415 : 255);
      if (name !== 'varied') assert.equal(r.rows, baseline.fits[name].decisions[index]);
      if (name === 'both') assert.equal(r.tierGames, r.games);
      if (name === 'varied') assert.equal(r.rosters, 510);
      assert.equal(r.rosters + r.duplicateAppearances, r.games * 2);
      assert(r.largest >= 1 && r.species >= 6);
      assert.equal(r.steps, Math.round(data.steps * r.rows / data.trainDecisions));
      close(r.exposure, r.steps * data.batch / r.rows);
      close(r.repeated, data.steps * data.batch / r.rows);
      close(r.exposure, data.steps * data.batch / data.trainDecisions, data.batch / (2 * r.rows) + 1e-9);
      if (name !== 'broad') assert(r.repeated > 4 * r.exposure);
    }
  }
});

test('the same games and training seeds are compared before estimating paired intervals', () => {
  const endpoints = ['broad-full', ...arms.slice(1).flatMap(k => ['full', 'prefix', 'short'].map(b => k + '-' + b))];
  assert.deepEqual(Object.keys(data.averages).sort(), endpoints.sort());
  assert.equal(Object.keys(data.contrasts).length, 16);
  for (const k of ['both-prefix_minus_both-full', 'both-short_minus_broad-full',
    'both-short_minus_random-short', 'varied-short_minus_random-short', 'varied-short_minus_broad-full']) {
    assert(data.contrasts[k]);
  }
  for (const key of Object.keys(data.contrasts)) {
    const [trial, reference] = key.split('_minus_');
    const panel = data.contrasts[key];
    const now = data.averages[trial], before = data.averages[reference];
    assert.equal(Object.keys(panel).length, 13);
    for (const metric of Object.keys(panel)) {
      const record = panel[metric];
      close(record.change, now[metric] - before[metric]);
      assert.equal(record.seeds.length, 3);
      close(record.change, mean(record.seeds));
      assert(Number.isInteger(record.games) && record.games > 0 && record.games <= 144);
      assert(record.above >= 0 && record.below >= 0 && record.above + record.below <= record.games);
      interval(record.paired95);
      if (metric.startsWith('high')) assert.equal(record.games, 12);
      if (metric === 'logLoss' || metric === 'jointBrier') {
        assert.equal(record.games, 144);
        const s = record.rosterSensitivity;
        assert(s.groups > 0 && s.groups <= record.games && s.largest * s.groups >= record.games);
        interval(s.interval);
      }
    }
  }
});

test('the lineup rarity breakdown covers all later games once and reproduces joint estimates', () => {
  assert.equal(data.rarity.unseen, 17);
  assert.equal(data.rarity.rareBoundary, 7);
  assert.equal(Object.keys(data.rarity.comparisons).length, 5);
  for (const k of Object.keys(data.rarity.comparisons)) {
    const { rare, other } = data.rarity.comparisons[k];
    for (const metric of ['logLoss', 'jointBrier', 'switchBrier', 'teraBrier', 'switchBias', 'teraBias']) {
      const a = rare[metric], b = other[metric];
      assert.deepEqual([a.games, b.games], [36, 108]);
      for (const record of [a, b]) {
        close(record.trial - record.reference, record.change);
        close(mean(record.seeds), record.change);
        interval(record.paired95);
        interval(record.roster95);
      }
      close((a.change + 3 * b.change) / 4, data.contrasts[k][metric].change, 1e-5);
    }
  }
});
