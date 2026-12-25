import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVISION } from '../src/data';
import { pairedStats } from '../src/statistics';

test('recompute both OU v3 comparison blocks and keep failed promotion evidence', () => {
  const r = JSON.parse(readFileSync('docs/ou-review.json', 'utf8'));
  assert.equal(r.format, 'gen9ou');
  assert.equal(r.revision, REVISION);
  assert.equal(r.trainingCredit, 0);
  assert.equal(r.a.engine, r.b.engine);
  assert.equal(r.blocks.length, 2);
  const seen = new Set<number>();
  for (const b of r.blocks) {
    assert.equal(b.duplicateTeams + b.duplicatePairs + b.parityMismatches, 0);
    assert.equal(b.verifiedReplays, 2000);
    assert.equal(b.unavailable + b.playerA.fallbacks + b.playerB.fallbacks, 0);
    assert.deepEqual(b.requests, [b.playerA.decisions - 2000, b.playerB.decisions - 2000]);
    const pairs = b.pairs.split(' ').map((row: string, i: number) => {
      assert.match(row, /^[LTW]{2}$/);
      assert(!seen.has(b.seed + i));
      seen.add(b.seed + i);
      return [...row].map(x => 'LTW'.indexOf(x) / 2);
    });
    assert.equal(pairs.length, 1000);
    const result = pairedStats(pairs);
    for (const key of ['wins', 'ties', 'losses', 'score', 'score95'] as const) {
      assert.deepEqual(result[key], b[key]);
    }
    assert(result.score95[0] <= 0.5);
  }
});

test('follow-up diagnostics reproduce their paired intervals and receive zero league credit', () => {
  const records = JSON.parse(readFileSync('docs/ou-diagnostics.json', 'utf8'));
  assert.deepEqual(records.map((r: { diagnostic: string }) => r.diagnostic), ['endgame', 'external']);
  for (const [i, r] of records.entries()) {
    const pairs = r.pairs.split(' ').map((pair: string) => {
      assert.match(pair, /^[LTW]{2}$/);
      return [...pair].map(outcome => 'LTW'.indexOf(outcome) / 2);
    });
    assert.equal(pairs.length, [128, 64][i]);
    assert.equal(r.trainingCredit, 0);
    assert.equal(r.verifiedReplays, pairs.length * 2);
    assert.equal(r.parityMismatches + r.unavailable + r.playerA.fallbacks + r.playerB.fallbacks, 0);
    assert.deepEqual(r.requests, [r.playerA.decisions - r.verifiedReplays, r.playerB.decisions - r.verifiedReplays]);
    const result = pairedStats(pairs);
    for (const key of ['wins', 'ties', 'losses', 'score', 'score95'] as const) {
      assert.deepEqual(result[key], r[key]);
    }
  }
});
