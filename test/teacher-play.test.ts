import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {matchedComparison, type Matchup, pairedStats} from '../src/statistics';

const experiment = JSON.parse(readFileSync('docs/ou-teacher-play.json', 'utf8'));
const training = JSON.parse(readFileSync('docs/ou-depth.json', 'utf8'));
const roles = ['control', 'prior', 'compact', 'breadth', 'deliberate', 'hybrid', 'historical', 'pooled', 'effort'];
const hash = /^[0-9a-f]{64}$/;
const contrasts = [
  'breadth-to-deliberate', 'compact-to-deliberate', 'compact-to-breadth',
  'breadth-to-hybrid', 'deliberate-to-hybrid', 'historical-to-pooled',
  'hybrid-to-pooled', 'control-to-prior', 'control-to-effort',
  ...roles.slice(2, -1).map(role => 'prior-to-' + role),
];

function scores(seed: number, legs: string, late: number[], replacement?: 0 | 1): Matchup[] {
  const exceptions = new Set(late);
  assert.equal(exceptions.size, late.length);
  for (const i of late) assert(Number.isSafeInteger(i) && i >= 0 && i < legs.length);
  assert.match(legs, /^[WLD]{1024}$/);
  return Array.from({length: 512}, (_, i) => ({
    seed: seed + i,
    games: [2 * i, 2 * i + 1].map(j => ({
      score: replacement !== undefined && exceptions.has(j) ? replacement :
        legs[j] === 'W' ? 1 : legs[j] === 'L' ? 0 : .5,
    })),
  }));
}

test('fixed-search screens use the first initialization and isolate the unequal effort control', () => {
  const r = experiment;
  assert.equal(r.schema, 'ou-teacher-play-v1');
  assert.equal(r.leagueCredit, 0);
  assert.equal(r.defaultChanged, false);
  assert.equal(r.initialization, 271227);
  assert.deepEqual([r.workers, r.threads, r.worlds, r.safetyMs], [16, 1, 8, 1000]);
  for (const key of ['commandDigest', 'scope', 'auditDigest', 'model']) assert.match(r[key], hash);
  const seen = new Set<number>();
  const panels = r.panels;
  assert.deepEqual(Object.keys(panels).sort(), ['guests', 'ordinary']);
  for (const name of ['ordinary', 'guests']) {
    const p = panels[name];
    assert.equal(p.pool, name === 'ordinary' ? 'extended' : 'mixed');
    assert.equal(p.pairs, 512);
    assert.equal(p.fixtures.length, p.pairs);
    for (const [i, id] of p.fixtures.entries()) {
      if (i) assert(id > p.fixtures[i - 1]);
      for (const key of [id, p.seed + i]) {
        assert(Number.isSafeInteger(key) && !seen.has(key));
        seen.add(key);
      }
    }
    assert.deepEqual(Object.keys(p.metrics).sort(), roles.slice().sort());
    for (const role of roles) {
      const m = p.metrics[role];
      assert.deepEqual(m.files, panels.ordinary.metrics[role].files);
      for (const file of m.files) assert.match(file, hash);
      assert.equal(m.files.length, 3);
      assert.deepEqual(m.files.slice(0, 2), p.metrics.control.files.slice(0, 2));
      if (role === 'effort') assert.deepEqual(m.files, p.metrics.control.files);
      if (!['effort', 'control', 'prior'].includes(role)) {
        const fits = training.models.filter((f: {arm: string; seed: number}) =>
          f.arm === role && f.seed === r.initialization);
        assert.equal(fits.length, 1);
        assert.equal(m.files[2], fits[0].sha256);
      }
      assert.deepEqual(m.simulations, role === 'effort' ? [12288, 6144] : [3072, 3072]);
      assert.deepEqual([m.verified, m.fallback, m.unavailable, m.checks.length], [1024, 0, 0, 2]);
      assert(m.messages > 0 && m.forecasts > 0 && m.forecasts <= 1024 && m.brier >= 0 && m.brier <= 1);
      let overruns = 0;
      for (const [i, seat] of m.checks.entries()) {
        const {searched, visits, preview, forced} = seat.effort;
        assert.equal(preview, 1024);
        assert.equal(searched * m.simulations[i], visits);
        assert.equal(searched + forced, seat.requests);
        assert.equal(seat.requests + preview, seat.clock.decisions);
        assert(seat.hiddenChecks > 0 && seat.typeChecks > 0);
        overruns += seat.clock.overBudget;
      }
      assert(m.late.length <= overruns && (overruns === 0 || m.late.length > 0));
    }
    assert.equal(p.metrics.pooled.files[2], r.model);
  }
  assert.equal(seen.size, 2048);
});

test('rebuild seat-paired results, clock sensitivities and the single pooled-model decision', () => {
  const expected = [];
  for (const id of ['ordinary', 'guests']) {
    const p = experiment.panels[id];
    const raw: Record<string, Matchup[]> = {}, low: Record<string, Matchup[]> = {}, high: Record<string, Matchup[]> = {};
    for (const role of roles) {
      const m = p.metrics[role];
      const rows = raw[role] = scores(p.seed, m.orderedLegs, m.late);
      low[role] = m.late.length ? scores(p.seed, m.orderedLegs, m.late, 0) : rows;
      high[role] = m.late.length ? scores(p.seed, m.orderedLegs, m.late, 1) : rows;
      const totals = (data: Matchup[]) => pairedStats(data.map(pair => pair.games.map(g => g.score)));
      const full = totals(rows);
      assert.deepEqual(m.stats, full);
      assert.deepEqual(m.boundary, m.late.length ? totals(low[role]) : full);
    }
    assert.equal(p.metrics.control.stats.evenPairs, 512);
    assert.deepEqual(Object.keys(p.results).sort(), contrasts.slice().sort());
    for (const key of contrasts) {
      const [base, challenger] = key.split('-to-');
      const full = matchedComparison(raw[base], raw[challenger]);
      const boundary = high[base] === raw[base] && low[challenger] === raw[challenger]
        ? full : matchedComparison(high[base], low[challenger]);
      assert.deepEqual(p.results[key], {full, boundary});
    }
    const compared = p.results['prior-to-pooled'];
    expected.push({id, raw: p.metrics.pooled.stats.score, strict: p.metrics.pooled.boundary.score,
      difference: compared.full, stressed: compared.boundary});
  }
  const both = expected.every(x => x.raw > .5 && x.strict > .5 && x.difference.delta95[1] >= 0);
  const mean = (expected[0].difference.delta + expected[1].difference.delta) / 2;
  const sensitivity = (expected[0].stressed.delta + expected[1].stressed.delta) / 2;
  assert.deepEqual(experiment.eligibility, {
    panels: expected, both, mean, sensitivity, permitted: both && mean >= 0 && sensitivity >= 0,
  });
});

test('the two simulator builds checked the same 18,432 saved games', () => {
  const truth = JSON.parse(readFileSync('docs/ou-teacher-parity.json', 'utf8'));
  assert.equal(truth.outcomes, createHash('sha256').update(readFileSync('docs/ou-teacher-play.json')).digest('hex'));
  assert.equal(truth.original, '3d8b6ce765e3545403a6f0e69b916681716b59ee');
  assert.equal(truth.comparison, '3d04c821e98f0eb57591433cd517e0a25963319e');
  assert.equal(truth.trainingCredit, 0);
  assert.equal(truth.promotionEvidence, false);
  const tally = {games: 0, orders: 0, events: 0, rejections: 0, credit: 0};
  for (const pool of ['ordinary', 'guests']) {
    for (const id of roles) {
      const m = experiment.panels[pool].metrics[id];
      tally.games += m.verified;
      tally.events += m.messages;
      tally.rejections += m.unavailable;
      for (const seat of m.checks) tally.orders += seat.requests + seat.effort.preview;
    }
  }
  assert.equal(truth.panels, 18);
  assert.equal(tally.games, 18432);
  assert.deepEqual(tally, truth.counts);
});
