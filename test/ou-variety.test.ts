import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { decodeVariety, ouTeam, testFixture, VARIETY_DIGEST, VARIETY_PAIRS } from '../src/formats';
import { benchmark } from '../src/benchmark';
import { REVISION } from '../src/data';

test('the documented roster counts and test hash match the referee', () => {
  const { counts, splits, revision } = JSON.parse(readFileSync(
    join(__dirname, '../../benchmarks/stage-6/ou/variety/pools.json'), 'utf8'));
  assert.equal(revision, REVISION);
  assert.equal(splits.test.sha256, VARIETY_DIGEST);
  assert.equal(splits.test.teams, 2 * VARIETY_PAIRS);
  assert.equal(splits.train.teams + splits.dev.teams + splits.test.teams,
    counts.sourceTeams - counts.invalid - counts.blocked - counts.repeats);
});

test('OU variety selections keep the two published blocks disjoint', () => {
  const used = new Set<number>();
  for (let n = 0; n < VARIETY_PAIRS; n++) {
    const [a, b] = testFixture(88120000 + n, 'variety');
    assert.equal(b, a + 1);
    assert.equal(a, 2_000_000_000 + n * 2);
    used.add(a);
    used.add(b);
  }
  assert.equal(used.size, 2 * VARIETY_PAIRS);
  assert.throws(() => testFixture(-1, 'variety'));
  assert.throws(() => ouTeam(2_000_004_000), /Invalid OU pool/);
});

test('an altered or substitute archive fails before replay', () => {
  assert.throws(() => decodeVariety(gzipSync(JSON.stringify({ split: 'train' }))), /pinned/);
  assert.throws(() => decodeVariety(Buffer.from('invalid')));
});

test('a benchmark cannot wrap the variety split or use it outside OU', async () => {
  await assert.rejects(benchmark(['--ou-teams', 'variety']), /Gen 9 OU/);
  await assert.rejects(benchmark(['--ou-teams', 'variety', '--format', 'gen9ou', '--pairs', '2001']),
    /reuse a roster/);
});
