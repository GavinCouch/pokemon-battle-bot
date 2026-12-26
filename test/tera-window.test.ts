import assert from 'node:assert/strict';
import test from 'node:test';
import { play, type Offer, type Side } from '../src/battle';
import { testFixture } from '../src/formats';
import { type Competitor, type Decision } from '../src/competitor';
import { compare, first, shortlist, summarize, verify } from '../src/tera-window';

function ranking(action: string): Decision {
  const base = action.replace(' terastallize', '');
  const other = action === base ? base + ' terastallize' : base;
  return { action, alternatives: [
    { action, mean: .53, visits: 10 }, { action: other, mean: .51, visits: 4 },
  ] };
}

test('require a legal same-move Tera comparison with sufficient visits on each side', () => {
  const offer = { legal: ['move 1', 'move 1 terastallize', 'switch 3'] } as unknown as Offer;
  for (const action of offer.legal.slice(0, 2)) {
    const d = ranking(action);
    assert(shortlist(offer, d));
    assert.equal(shortlist(offer, { ...d, fallback: true }), undefined);
    assert.equal(shortlist({ ...offer, legal: [action, 'switch 3'] }, d), undefined);
    for (const i of [0, 1]) {
      for (const change of [{ visits: 3 }, { visits: 4.5 }, { mean: NaN }, { mean: .9 }]) {
        const bad = structuredClone(d);
        Object.assign(bad.alternatives![i], change);
        assert.equal(shortlist(offer, bad), undefined);
      }
    }
    d.alternatives!.push(d.alternatives![1]);
    assert.equal(shortlist(offer, d), undefined);
  }
});

const seed = 93011000;
const bot = (): Competitor => ({
  start() {}, stop() {},
  decide(o) { return { action: o.legal.find(a => a.startsWith('move ')) ?? o.legal[0] }; },
});
function source(side: Side) {
  const players = side === 'p1' ? { p1: 'random', p2: 'damage' } : { p1: 'damage', p2: 'random' };
  const log = play(seed, players, undefined, 'gen9ou', testFixture(seed, 'extended'));
  const trace = log.inputs.map(([seat, action]) => ({
    side: seat, decision: seat === side && action.startsWith('move ') ? ranking(action) : { action },
  }));
  return { log, trace };
}

test('select before seeing the reply or outcome and reconstruct each legal continuation', async () => {
  for (const side of ['p1', 'p2'] as const) {
    const { log, trace } = source(side);
    const found = first(log, side, trace);
    assert(found);
    const offset = found.point.offset;
    const earlier = structuredClone(log);
    earlier.winner = log.winner === 'p1' ? 'p2' : 'p1';
    earlier.inputs = earlier.inputs.slice(0, offset + 2);
    const rival = offset + Number(side === 'p1');
    earlier.inputs[rival][1] = 'hidden alternative reply';
    const partial = structuredClone(trace.slice(0, offset + 2));
    partial[rival].decision = { action: 'ignored rival order' };
    const updated = first(earlier, side, partial);
    assert.deepEqual(updated, { ...found, point: { ...found.point, reply: 'hidden alternative reply' } });
    const row = await compare(log, side, trace, { p1: bot(), p2: bot() });
    assert(verify(row, { log, trace }) > log.events.length);
    for (const arm of ['save', 'spend'] as const) {
      const bad = structuredClone(row);
      bad.window!.trials[arm].orders[rival - offset][1] = 'changed reply';
      assert.throws(() => verify(bad, { log, trace }));
    }
    assert.throws(() => verify({ ...row, window: undefined }, { log, trace }));
    assert.throws(() => verify({ ...row, trace: 'unverified' }, { log, trace }));
  }
});

test('retain both seats and ineligible games in the paired denominator', async () => {
  const rows = await Promise.all((['p1', 'p2'] as const).map(side => {
    const { log, trace } = source(side);
    if (side === 'p2') for (const t of trace) t.decision = { action: t.decision.action };
    return compare(log, side, trace, { p1: bot(), p2: bot() });
  }));
  assert(rows[0].window && !rows[1].window);
  rows[0].window.trials.save.score = 0;
  rows[0].window.trials.spend.score = 1;
  const result = summarize(rows, seed);
  assert.equal(result.starts, 2);
  assert.equal(result.spendInsteadOfSave.comparisons, 1);
  assert.equal(result.spendInsteadOfSave.delta, .5);
  assert.equal(result.spendInsteadOfSave.same, 0);
  assert.equal(result.flipOriginal.delta, rows[0].window.chosen === 'spend' ? -.5 : .5);
  assert.throws(() => summarize(rows.slice(1), seed));
  assert.throws(() => summarize([rows[0], rows[0]], seed));
  assert.throws(() => summarize([...rows, ...rows], seed));
});
