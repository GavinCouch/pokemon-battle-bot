import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVISION } from '../src/data';
import { pairedStats, matchedComparison, type Matchup } from '../src/statistics';

const study = JSON.parse(readFileSync('docs/ou-partners.json', 'utf8'));

test('teammates condition public forecasts with a frozen validation fold', () => {
  const { forecast: f, native: n } = study;
  assert.equal(f.trainingGames, 1415);
  assert.equal(f.validationGames, 144);
  assert.equal(f.eligible + f.discarded, 14802);
  assert(f.effectiveMembers > 0 && f.effectiveMembers < f.eligible);
  assert(f.affectedFirst <= f.first && f.affectedFirst > 0);
  assert.deepEqual(f.seeds, [279005, 279006, 279007]);
  assert.equal(n.comparisons, 2 * f.seeds.length);
  assert(n.maxError < 1e-5 && n.maxError >= 0);
  assert.equal(n.rowsEach, 8448);
  assert.equal(n.unsupported, 0);
  assert(n.hiddenChecks > 0 && n.requests >= n.hiddenChecks && n.games === 96);
  const arms = ['pairs','partners','soft','double','inverse','opposite','complete','repeated'];
  assert.deepEqual(Object.keys(f.reports), arms);
  for (const id of arms) {
    const metrics = f.reports[id];
    assert.equal(metrics.joint.games, f.validationGames);
    for (const metric of Object.keys(f.reports.pairs)) {
      const x = metrics[metric];
      assert(x.games > 0 && x.games <= f.validationGames);
      assert.equal(x.bySeed.length, f.seeds.length);
      const mean = x.bySeed.reduce((a: number, b: number) => a + b, 0) / x.bySeed.length;
      assert(Math.abs(mean - x.delta) < 1e-9);
      assert(Math.abs(x.mean - f.reports.pairs[metric].mean - x.delta) < 1e-9);
      assert(x.paired95[0] <= x.delta && x.delta <= x.paired95[1]);
    }
    for (const metric of ['revealed','switch']) assert(Math.abs(metrics[metric].delta) < 1e-9);
  }
  for (const metric of ['joint','brier','first']) assert(f.reports.partners[metric].paired95[1] < 0);
  assert(f.reports.partners.beforeTop.paired95[0] < 0 && f.reports.partners.beforeTop.paired95[1] > 0);
  assert(f.reports.inverse.joint.paired95[0] > 0);
});

test('all human forecast play results recompute by seed including the repeated control', () => {
  const { play } = study;
  assert.equal(play.format, 'gen9ou');
  assert.equal(play.revision, REVISION);
  assert.equal(play.trainingCredit, 0);
  assert.equal(play.development, true);
  assert.deepEqual([play.worlds,play.threads,play.simulations,play.influence], [8,1,2048,.72]);
  const screens = [
    ['frequency',271300000,'broad',['broad','pool','frozen','joint']],
    ['pairs',271340000,'pool',['pool','partial','full','inverted']],
    ['composition',271340000,'full',['full','partners']],
  ] as const;
  assert.equal(play.screens.length, screens.length);
  const models = new Map<string,string>();
  const repeated: string[] = [];
  const independent = new Set<number>();
  let total = 0;
  for (const [index, [id,seed,base,arms]] of screens.entries()) {
    const panel = play.screens[index];
    assert.deepEqual([panel.id,panel.seed,panel.base,panel.pairs], [id,seed,base,384]);
    assert.deepEqual(panel.arms.map((a: {name: string}) => a.name), arms);
    const stored = new Map<string, Matchup[]>();
    for (const run of panel.arms) {
      const rows: Matchup[] = run.outcomes.split(' ').map((pair: string, i: number) => {
        assert.match(pair,/^[WTL]{2}$/);
        return {seed:seed + i, games:[...pair].map(s=>({score:s==='W'?1:s==='L'?0:.5}))};
      });
      assert.equal(rows.length, panel.pairs);
      assert.equal(panel.workers, [16, 9, 6][index]);
      assert.equal(panel.fixed.budget, 1200);
      for (const input of [panel.fixed.referee, panel.fixed.engine, run.pairsHash]) {
        assert.match(input, /^[a-f0-9]{64}$/);
      }
      for (const row of rows) independent.add(row.seed);
      total += 2 * rows.length;
      assert.deepEqual(pairedStats(rows.map(r => r.games.map(g => g.score))), run.stats);
      assert.match(run.model,/^[\da-f]{64}$/);
      if (models.has(run.name)) assert.equal(models.get(run.name),run.model);
      models.set(run.name,run.model);
      if (run.name === 'full') repeated.push(run.pairsHash,run.outcomes);
      assert(run.checks.events && run.checks.requests && run.checks.hidden);
      assert.equal(run.checks.unavailable + run.checks.fallbacks, 0);
      stored.set(run.name,rows);
    }
    assert.deepEqual(panel.differences.map((v: {arm: string}) => v.arm), arms.slice(1));
    for (const {arm,...recorded} of panel.differences) {
      assert.deepEqual(matchedComparison(stored.get(base)!,stored.get(arm)!),recorded);
    }
  }
  assert.equal(repeated.length,4);
  assert.deepEqual(repeated.slice(0,2),repeated.slice(2));
  assert.equal(play.repeated.games, 768);
  const { transport, orders, games } = play.repeated;
  assert.deepEqual(transport.workers, [9, 6]);
  assert.equal(transport.verified, 2 * (orders - 2 * games));
  assert(transport.differing > 0 && transport.differing <= transport.verified / 2);
  assert.equal(play.uniqueGames, total - games);
  assert.equal(play.uniquePairs, independent.size);
  assert.equal(play.uniqueGames, 6912);
  assert.equal(play.uniquePairs, 768);
  assert(play.repeated.events > play.repeated.orders && play.repeated.orders > 0);
});
