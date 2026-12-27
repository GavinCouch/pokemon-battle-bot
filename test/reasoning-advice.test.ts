import assert from 'node:assert/strict';
import test from 'node:test';
import { match, type Offer } from '../src/battle';
import { advice } from '../src/companion/advice';
import { explain } from '../src/companion/explain';

const legal = ['move 1', 'move 2', 'move 2 terastallize'];
const model = {
  status: 'estimated', calibrated: false, actions: legal, estimates: [.58, .63, .45],
  observedCells: 8, cells: 12, policy: [.75, .25, 0],
  response: { move: .52, tera: .1, switch: .32, other: .06 },
  forecast: { move: .55, tera: .12, switch: .33 },
  tables: ['private table'], trust: .95,
};
const decision = {
  action: legal[0], simulations: 120, probability: .58, reason: 'private worker note',
  alternatives: legal.map((action, i) => ({
    action, mean: model.estimates[i], visits: 40, ownFaints: 5, foeFaints: 1,
    hidden: 'private sample',
  })),
  reasoning: model,
};

function opening(): Offer {
  const sim = match(19038, { p1: 'me', p2: 'other' }, 'gen9ou');
  try {
    const preview = sim.next();
    assert(!preview.done);
    const first = sim.next(preview.value.map(v => v.legal[0]));
    assert(!first.done);
    const start = first.value[0];
    assert(legal.every(a => start.legal.includes(a)));
    return { ...start, legal };
  } finally {
    sim.return(undefined as never);
  }
}

test('show a modeled mixed pick, measured downside and visible plan without exposing debug data', () => {
  const offer = opening();
  const q = offer.view.request;
  assert('active' in q);
  const name = q.side.pokemon[1].details.split(',')[0];
  const plan = { us: { primary: { finisher: name, targets: ['private target'] } }, them: 'private' };
  const shown = advice(offer, { ...decision, plan }, false);
  assert.equal(shown.action, 'move 1');
  assert.equal(shown.probability, .58);
  assert.match(shown.reason, /58% \(uncalibrated\)/);
  assert.match(shown.reason, /52% move, 10% Tera, 32% switch, 6% other\/uncertain/);
  assert.match(shown.reason, /Mixed play/);
  assert(shown.reason.includes('Top alternative ' + q.active[0]!.moves[1].move + ' at 63%'));
  assert(shown.reason.includes('Possible finisher ' + name));
  assert.match(shown.reason, /5\/40 trials/);
  assert.match(shown.reason, /8\/12 pairs/);
  assert(shown.reason.length <= 300);
  assert.doesNotMatch(JSON.stringify(shown), /private|trust|forecast|tables|95%/);
  // The tab adds labels before rendering the comparison. Keep the modeled
  // explanation visible and the ordinary trial detail available.
  const choices = shown.alternatives?.map(a => ({...a, label: a.action}));
  assert.equal(explain(offer, choices)?.detail, shown.reason);
  assert.equal(choices?.[0]?.immediate?.visits, 40);
  q.side.pokemon[1].condition = '0 fnt';
  assert.doesNotMatch(advice(offer, { ...decision, plan }, false).reason, /finisher/);
});

test('a hidden roster or invalid reply breakdown cannot substitute for visible evidence', () => {
  const offer = opening();
  for (const response of [null, undefined, { move: .9, tera: .2, switch: .1, other: -.2 },
    { move: .9, tera: NaN, switch: 0, other: .1 }, { move: .5, tera: .1, switch: .1, other: .1 },
    { move: 0, tera: 0, switch: 0, other: 1 }]) {
    const shown = advice(offer, {
      ...decision, reasoning: { ...model, response }, plan: { us: { primary: { finisher: 'Mewtwo' } } },
    }, false);
    assert.match(shown.reason, /Reply mix unknown/);
    assert.doesNotMatch(JSON.stringify(shown), /Mewtwo|private|55%|finisher/);
  }
  const tiny = { move: .991, tera: .003, switch: .003, other: .003 };
  const text = advice(offer, { ...decision, reasoning: { ...model, response: tiny } }, false).reason;
  assert.match(text, />99% move/);
  assert.match(text, /<1% other\/uncertain/);
});

test('reject invalid support, missing shared trials, stale policies and unsupported alternatives', () => {
  for (const invalid of [
    { reasoning: null }, { simulations: 50 }, { probability: .99 },
    { alternatives: [decision.alternatives[0], decision.alternatives[2]] },
    ...[{ calibrated: true }, { cells: 7 }, { observedCells: -1 }, { policy: [1, .1, 0] },
      { policy: [0, 1, 0] }, { estimates: [.58, .63, Infinity] },
      { actions: ['move 1', 'move 2', 'switch 5'] },
      { actions: ['move 1', 'move 2', 'move 2'] },
      { actions: ['move 2', 'move 1', 'move 2 terastallize'] },
    ].map(patch => ({ reasoning: { ...model, ...patch } })),
  ]) {
    const shown = advice({ legal }, { ...decision, ...invalid }, false);
    assert.equal(shown.action, decision.action);
    assert.equal(shown.probability, undefined);
    assert.equal(shown.alternatives, undefined);
    assert.match(shown.reason, /unavailable/);
    assert.doesNotMatch(JSON.stringify(shown), /private|%/);
  }
  const partial = { status: 'insufficient shared action coverage' };
  const result = advice({ legal }, { ...decision, reasoning: partial }, false);
  assert.match(result.reason, /standard search ranking/);
  assert.equal(result.probability, undefined);
  assert.throws(() => advice({ legal: legal.slice(1) }, decision, false), /unavailable action/);
});

test('execution sends no extra analysis and ordinary answers keep their original comparison', () => {
  const sent = advice({ legal }, decision, true);
  assert.equal(sent.alternatives, undefined);
  assert.doesNotMatch(JSON.stringify(sent), /private|finisher|policy|trials|Replies/);
  assert.equal(sent.probability, .58);
  const offer = opening();
  const plain = advice(offer, { ...decision, reasoning: undefined, reason: 'Ordinary search' }, false);
  assert.equal(plain.reason, 'Ordinary search');
  const options = plain.alternatives?.map(a => ({...a, label: a.action}));
  assert.match(explain(offer, options)!.detail, /ranking/);
});
