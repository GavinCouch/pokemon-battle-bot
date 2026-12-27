import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVISION } from '../src/data';
import { matchedComparison, pairedStats } from '../src/statistics';

const evidence = JSON.parse(readFileSync('docs/ou-guided-field.json', 'utf8'));

function unpack(outcomes: string, seed: number) {
  return outcomes.split(' ').map((s, i) => {
    assert.match(s, /^[LDW]{2}$/);
    return {seed: seed + i, games: [...s].map(c => ({score: 'LDW'.indexOf(c) / 2}))};
  });
}

test('upstream OU comparison preserves the original model pin and distinct matchups', () => {
  assert.equal(evidence.modelRevision, REVISION);
  assert.equal(evidence.simulator.revision, '3d8b6ce765e3545403a6f0e69b916681716b59ee');
  assert.equal(evidence.trainingCredit, 0);
  assert.match(evidence.engineSHA256, /^[a-f0-9]{64}$/);
  const seeds = new Set<number>();
  const cohorts = new Set<string>();
  for (const group of evidence.series) {
    assert.match(group.teamsSHA256, /^[a-f0-9]{64}$/);
    assert(!cohorts.has(group.teamsSHA256));
    cohorts.add(group.teamsSHA256);
    for (let i=0; i<group.pairs; i++) {
      assert(!seeds.has(group.seed+i));
      seeds.add(group.seed+i);
    }
  }
  assert.equal(seeds.size, 2676);
  assert.equal(cohorts.size, 18);
});

test('scores use whole swapped pairs and field differences use matched four-game fixtures', () => {
  let total = 0;
  for (const group of evidence.series) {
    const direct = group.opponent === 'base';
    assert.equal(Boolean(group.control), !direct);
    if (direct) {
      assert.equal(group.pairs, 1000);
      assert.equal(group.budgetMs, 50);
      assert.equal(group.workers, 19);
    }
    for (const block of direct ? [group.guided] : [group.control, group.guided]) {
      const rows = unpack(block.outcomes, group.seed);
      assert.equal(rows.length, group.pairs);
      const scores = rows.map(r => r.games.map(g => g.score));
      const summary = pairedStats(scores);
      for (const k of ['wins','losses','ties','score','score95'] as const) assert.deepEqual(block[k], summary[k]);
      assert.deepEqual(block.bySeat, [0,1].map(i => scores.reduce((sum,r) => sum + r[i], 0)));
      total += summary.games;
      assert.equal(block.verifiedReplays, summary.games);
      assert.deepEqual(block.requests, [block.playerA,block.playerB].map(p => p.decisions-summary.games));
      assert.equal(block.playerA.fallbacks, 0);
      assert.equal(block.unavailable, 0);
      assert.equal(block.mismatches, 0);
      assert.equal(block.rejections, 0);
      if (direct) {
        assert.equal(block.playerB.fallbacks, 0);
        for (const reason of ['late','identical','fallback']) {
          const indices: number[] = block.exclusions[reason];
          const keep = scores.filter((_,i) => !indices.includes(i));
          assert.equal(scores.length - keep.length, indices.length);
          if (indices.length) {
            const {score,score95} = pairedStats(keep);
            assert.deepEqual(block.sensitivity[reason], {pairs:keep.length,score,score95});
          }
        }
      }
    }
    if (!direct) {
      const delta = matchedComparison(unpack(group.control.outcomes,group.seed), unpack(group.guided.outcomes,group.seed));
      for (const key of ['delta','delta95','improvedPairs','worsenedPairs','evenPairs'] as const)
        assert.deepEqual(group.comparison[key],delta[key]);
    }
  }
  assert.equal(total, 6704);
});
