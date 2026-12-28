import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {matchedComparison, pairedStats, type Matchup} from '../src/statistics';

const payload = (name: string) => JSON.parse(readFileSync('docs/ou-' + name + '.json', 'utf8'));
const direct = payload('teacher-direct');
const design = {
  curriculum: ['control', 'prior', 'ordinary', 'layout', 'active'],
  'root-evidence': ['control', 'guided', 'uniform', 'halving'],
  'teacher-play': ['control', 'guided', 'left', 'right'],
};

function games(seed: number, outcomes: string, late: number[], penalty?: 0|1): Matchup[] {
  assert.match(outcomes, /^[WLD]{1024}$/);
  assert.deepEqual(late, Array.from(new Set(late)).sort((a, b) => a - b));
  assert(late.every(i => Number.isInteger(i) && i >= 0 && i < outcomes.length));
  function score(i: number) {
    if (penalty !== undefined && late.includes(i)) return penalty;
    return outcomes[i] === 'D' ? .5 : Number(outcomes[i] === 'W');
  }
  return Array.from({length: 512}, (_, i) => ({
    seed: seed+i, games: [0,1].map(j => ({score: score(2*i+j)})),
  }));
}

test('fixed-work results include every arm, swapped seat, simulation and disjoint matchup', () => {
  const used = new Set<number>();
  function reserve(x: number) {
    assert(Number.isSafeInteger(x) && !used.has(x));
    used.add(x);
  }
  for (const arm of direct.arms) {
    arm.fixtures.forEach((id: number, i: number) => {
      reserve(id);
      reserve(arm.seed+i);
    });
  }
  for (const [id, names] of Object.entries(design)) {
    const data = payload(id+'-screen');
    assert.equal(data.id, id);
    assert.equal(data.simulator, direct.original);
    assert.equal(data.secondSimulator, direct.upstream);
    assert.equal(data.eligibleForRelease, false);
    assert.equal(data.defaultChanged, false);
    for (const sha of [data.review, data.reservation]) assert.match(sha,/^[a-f0-9]{64}$/);
    assert.deepEqual(data.panels.map((p:{pool: string}) => p.pool), ['extended', 'mixed']);
    const tally = data.counts;
    assert.equal(tally.credit, 0);
    assert.equal(tally.rejections, 0);
    assert(tally.events > tally.orders && tally.orders > tally.games);
    let orders = 0, total = 0;
    for (const p of data.panels) {
      assert.deepEqual([p.pairs, p.budget, p.threads, p.workers, p.worlds, p.changedPreviews],
        [512, 1000, 1, 16, 8, 0]);
      assert.equal(p.fixtureIndices.length, p.pairs);
      assert.deepEqual(p.counts, [3072,3072]);
      p.fixtureIndices.forEach((tag:number, i:number) => {
        reserve(tag);
        reserve(p.seed+i);
        if (i > 0) assert(tag > p.fixtureIndices[i-1]);
      });
      assert.deepEqual(Object.keys(p.arms), names);
      const base = p.arms.control.files[0];
      for (const k of names) {
        const a = p.arms[k];
        assert.deepEqual(a.files, data.panels[0].arms[k].files);
        assert.deepEqual(a.files[1], base);
        assert.deepEqual(a.files[0].slice(0,2),base.slice(0,2));
        for (const f of a.files[0]) assert.match(f,/^[a-f0-9]{64}$/);
        assert.equal(base[1], 'd62443b03038fb9d069f5a63f46f5b76aed2795594ffe1b9ac7f18f73f2c6d3a');
        assert.equal(base[2], '422c81a3539be1cde65283dbaaf550e9e4cabd582f55c3be74ed18c0662a0dfd');
        if (id === 'root-evidence' && k !== 'control') assert.equal(a.files[0][2],direct.model);
        if (id === 'teacher-play') {
          const values: Record<string,string> = {
            control: base[2], guided: direct.model,
            left: '3896a3b94d22f88b5fa95beec7bd7c588631f14c40ee31256912566ed80a8f16',
            right: '3fb3a0d75f0cddce98db4ad32bb46d7de86e992bed615b011f58c62ad3917d90',
          };
          assert.equal(a.files[0][2], values[k]);
          assert.equal(new Set(Object.values(values)).size, 4);
        }
        const rows = games(p.seed,a.outcomes,a.late);
        const result = pairedStats(rows.map(r => r.games.map(g => g.score)));
        if (k === 'control') assert.equal(result.evenPairs,p.pairs);
        for (const field of ['score','score95','wins','losses','ties'] as const) {
          assert.deepEqual(result[field],a[field]);
        }
        assert.deepEqual([a.fallbacks,a.unavailable],[0,0]);
        assert(Number.isFinite(a.meanGameBrier) && a.meanGameBrier >= 0 && a.meanGameBrier <= 1);
        assert(a.wallSeconds > 0 && a.turns >= result.games);
        assert.equal(a.checks.length,2);
        assert.equal(a.effort.length,2);
        let visits=0;
        for (const j of [0,1]) {
          const e = a.effort[j], check = a.checks[j];
          assert.equal(e.searched + e.forced, check.requests);
          assert(check.typeChecks > 0 && check.hiddenChecks > 0);
          assert.equal(e.visits, 3072*e.searched);
          assert.equal(e.preview, result.games);
          orders += e.preview + check.requests;
          visits += e.visits;
        }
        assert.equal(visits,a.visits);
        total += result.games;
      }
    }
    assert.equal(orders,tally.orders);
    assert.equal(total,tally.games);
  }
});

for (const [id, names] of Object.entries(design)) {
  test(id+' preserves all paired changes and charges each late game against the tested arm', () => {
    for (const p of payload(id+'-screen').panels) {
      const seen = new Set<string>();
      for (const key of Object.keys(p.effects)) {
        const [left,right] = key.split('-to-');
        const label = [left,right].sort().join('/');
        assert(names.includes(left) && names.includes(right) && left !== right && !seen.has(label));
        seen.add(label);
        const a=p.arms[left], b=p.arms[right];
        for (const kind of ['full','boundary']) {
          const x = games(p.seed, a.outcomes, a.late, kind === 'boundary' ? 1 : undefined);
          const y = games(p.seed, b.outcomes, b.late, kind === 'boundary' ? 0 : undefined);
          const score = matchedComparison(x,y);
          assert.equal(score.replicates,10_000);
          for (const field of ['before','after','delta','delta95','improved','worsened'] as const) {
            assert.deepEqual(score[field],p.effects[key][kind][field],key+'/'+kind+'/'+field);
          }
        }
      }
      assert.equal(seen.size, names.length*(names.length-1)/2);
    }
  });
}
