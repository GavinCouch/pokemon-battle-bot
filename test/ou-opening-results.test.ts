import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const study = JSON.parse(readFileSync('docs/ou-openings.json', 'utf8'));
const close = (a: number, b: number) => assert(Math.abs(a - b) < 1e-11);

test('the opening cohort contains development games only and every loss of coverage is explicit', () => {
  const { enrollment, coverage, draws, mapping, counts, protocol } = study;
  assert.equal(study.credit, 0);
  assert.deepEqual(enrollment.map((r: { source: number }) => r.source), [1415, 144]);
  let total = 0;
  for (const fold of enrollment) {
    assert.equal(fold.source, fold.accepted + (fold.missing1 || 0) + (fold.missing2 || 0));
    total += fold.accepted;
  }
  assert.equal(total, 1484);
  assert.equal(draws.tried, total * protocol.worlds);
  assert.equal(draws.tried, draws.accepted + draws.excluded.species + draws.excluded.different +
    draws.excluded.forcedBeforeTurnOne);
  assert.equal(draws.excluded.forcedBeforeTurnOne, 1);
  assert.equal(draws.accepted, counts.worlds);
  assert.equal(draws.sources, coverage.all.opportunitiesGames);
  assert.equal(coverage.all.opportunities, draws.accepted * 2);
  assert.equal(mapping.supported + mapping.skip.move + mapping.skip.tera, coverage.all.opportunities);
  assert.equal(mapping.supported, coverage.all.supported);
  assert.equal(mapping.supported, coverage.all.proposed);
  assert.equal(mapping.same + coverage.all.changed, mapping.supported);
  for (const [a, b] of [['training', 'validation'], ['p1', 'p2'], ['move', 'switch']]) {
    for (const item of ['changed', 'proposed']) {
      assert.equal(coverage[a][item] + coverage[b][item], coverage.all[item]);
    }
  }
  assert.equal(mapping.fallback, 0);
  assert.equal(counts.fallback, 0);
  assert.equal(protocol.bootstrap, 10_000);
  assert.equal(protocol.draws, 2);
  assert.equal(protocol.workersPerDecision, 1);
  assert.equal(protocol.propose, 4096);
  assert.equal(protocol.continuation, 1536);
});

test('the unavailable switches remain quarantined and the failure and replication counts never add games', () => {
  const { counts: c, mapping: m, recovery: r, native: n } = study;
  assert.equal(n.credit, 0);
  assert.equal(n.revision, 'fffbaec21d70695badea6bdf6b6c2d2747c56954');
  assert.equal(n.worlds, c.branched);
  assert.equal(n.worlds, m.selected);
  assert.equal(n.orders, c.orders);
  assert.equal(n.messages, c.events);
  assert.equal(n.games, c.games);
  assert.equal(n.games, m.branches);
  assert.equal(n.mismatches, 0);
  assert.equal(n.rejected, c.unavailable);
  assert.equal(c.unavailable, 4);
  assert.equal(c.quarantined, 2);
  assert.equal(c.fallbacks, 0);
  assert.equal(c.later, c.searched + c.forced + c.fallbacks);
  assert.equal(c.orders, 4 * c.games + c.later);
  assert.equal(r.saved, 16128);
  assert.equal(r.failedOrders, 1);
  assert.equal(r.changedMenus, 1);
  assert.equal(r.worlds, r.artifacts + 1);
  assert.equal(r.worlds + r.missing, n.worlds);
  assert.equal(r.covered + r.recomputed, r.saved);
  assert.equal(r.saved + r.nNew, n.games);
  assert.equal(n.games, 16196);
  assert.equal(r.identical + r.changedMenus, r.recomputed);
  assert.equal(r.changedActions + r.changedEvents + r.changedResults, 0);
  assert.equal(r.replicaWorlds, Math.ceil(n.worlds / 100));
  assert.equal(r.replicated, 168);
});

test('paired opening effects count each source once, preserve uncertain effects and expose cancellation', () => {
  const { results: e, coverage: c, mapping: m } = study;
  assert.equal(Object.keys(e).length, 16);
  for (const key of Object.keys(e)) {
    const r = e[key];
    assert.equal(r.benefit + r.cost + r.equal, r.clusters);
    assert(r.comparisons >= r.clusters);
    assert(r.clusters > 0);
    assert(Number.isFinite(r.change));
    if (key === 'includingAgreements') assert(!('means' in r));
    else close(r.means[0] - r.means[1], r.change);
    assert(r.paired95[0] <= r.change && r.change <= r.paired95[1]);
  }
  assert.equal(e.all.clusters, 1137);
  assert.equal(e.all.comparisons, 4046);
  assert.equal(e.all.comparisons, e.move.comparisons + e.switch.comparisons);
  assert.equal(e.all.comparisons, e.p1.comparisons + e.p2.comparisons);
  assert.equal(e.all.comparisons, e.training.comparisons + e.validation.comparisons);
  assert.equal(e.all.clusters, e.training.clusters + e.validation.clusters);
  assert.equal(e.includingAgreements.comparisons, e.all.comparisons + m.same);
  assert.equal(e.adverse.comparisons, c.all.changed);
  assert.equal(e.favorable.comparisons, c.all.changed);
  assert(e.adverse.change <= e.all.change && e.all.change <= e.favorable.change);
  assert(e.adverse.paired95[1] > 0 && e.favorable.paired95[0] < 0);
  close(e.all.change, 0.00036070276835448465);
  assert(e.all.paired95[0] < 0 && e.all.paired95[1] > 0);
  assert.equal(e.observedReply.comparisons, e.sameSubsetBotReply.comparisons);
  close(e.observedReply.change, e.sameSubsetBotReply.change);
  for (const key of ['interaction', 'changedReplyInteraction']) {
    assert.equal(e[key].equal, e[key].clusters);
    assert.deepEqual(e[key].paired95, [0, 0]);
  }
  assert.equal(e.changedReplyInteraction.comparisons, 2 * 851);
});


test('the two opening draws separate response effects from single-draw variation', () => {
  const d = JSON.parse(readFileSync('docs/ou-opening-sensitivity.json', 'utf8'));
  const c = d.counts, m = d.metrics;
  const paired = study.results.changedReplyInteraction;
  assert.equal(d.credit, 0);
  assert.equal(d.replicates, 10_000);
  assert.equal(d.seed, 202612272512);
  assert.equal(d.conditions * 2, paired.comparisons);
  assert.equal(d.sources, paired.clusters);
  assert.equal(c.positive + c.negative + c.zero, d.conditions);
  for (const draw of ['draw0', 'draw1']) {
    assert.equal(c[draw + 'Positive'] + c[draw + 'Zero'] + c[draw + 'Negative'], d.conditions);
  }
  assert.deepEqual([c.p1Reversed, c.p2Reversed, c.p1Repeated, c.p2Repeated], [142, 147, 9, 9]);
  for (const key of ['p1', 'p2']) {
    assert(c[key + 'Repeated'] <= c[key + 'Reversed'] && c[key + 'Reversed'] <= d.conditions);
    assert(m[key + 'Repeated'].mean <= m[key + 'Reversed'].mean);
  }
  for (const key of Object.keys(m)) {
    const {mean, paired95: [low, high]} = m[key];
    assert(Number.isFinite(low) && low <= mean && mean <= high && Number.isFinite(high));
  }
  close(2 * m.meanSquare.mean, m.singleSquare.mean + m.product.mean);
  close(m.product.mean, 0.07254069355980185);
  assert(m.signed.paired95[0] < 0 && m.signed.paired95[1] > 0);
});
