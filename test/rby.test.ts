import assert from 'node:assert/strict';
import test from 'node:test';
import { Battle, toID } from '#showdown';
import { match, stream } from '../src/battle';
import { observe, probableMoves } from '../src/tactics/view';
import { hit } from '../src/tactics/damage';
import { critRate } from '../src/tactics/rby';
import { rank } from '../src/tactics/rank';

const format = 'gen1randombattle';
function opening(seed: number) {
  const g = match(seed, { p1: 'damage', p2: 'random' }, format);
  const next = g.next();
  assert(!next.done);
  g.return(undefined as never);
  const [offer, rival] = next.value;
  const board = observe(offer.view, format);
  return { board, offer, rival, us: board.us[0], them: board.them[0] };
}

test('all 39 Gen 1 damage rolls with and without critical hits match the Showdown mean and KO chance', () => {
  // This separate referee instance is a test oracle. The estimator sees
  // just the same offer a player would get in an actual match.
  let cases = 0;
  for (const seed of [2, 5, 9]) {
    const { board, rival, us, them } = opening(seed);
    const sim = new Battle({
      formatid: toID(format), seed: stream(seed, 'battle'),
      p1: { name: 'p1', seed: stream(seed, 'p1-team') }, p2: { name: 'p2', seed: stream(seed, 'p2-team') },
    });
    try {
      assert.deepEqual(them.stats, rival.view.request.side.pokemon[0].stats);
      assert.equal(them.max, sim.p2.active[0].maxhp);
      for (const id of us.moves) {
        const move = board.dex.moves.get(id);
        if (move.category === 'Status') continue;
        const p = critRate(board, us, move);
        if (id === 'slash') assert.equal(p, 255 / 256);
        const outcomes = [];
        for (const critical of [false, true]) {
          sim.randomChance = (n, d) => {
            assert.equal(n / d, p);
            return critical;
          };
          for (let roll = 217; roll <= 255; roll++) {
            sim.random = (lo, hi) => {
              assert.deepEqual([lo, hi], [217, 256]);
              return roll;
            };
            const points = sim.actions.getDamage(sim.p1.active[0], sim.p2.active[0], sim.dex.getActiveMove(id), true);
            assert(typeof points === 'number');
            outcomes.push({ points, probability: (critical ? p : 1 - p) / 39 });
          }
        }
        const hp = Math.round(outcomes.reduce((s, x) => s + x.points * x.probability, 0));
        them.hp = hp / them.max;
        const actual = hit(board, us, them, id, true);
        const avg = outcomes.reduce((s, x) => s + x.probability * x.points / them.max, 0);
        const ko = outcomes.filter(x => x.points >= hp).reduce((s, x) => s + x.probability, 0);
        assert(Math.abs(actual.damage - avg) < 1e-8, id + ' mean');
        assert(Math.abs(actual.ko - ko * actual.accuracy) < 1e-8, id + ' KO');
        cases++;
      }
    } finally {
      sim.destroy();
    }
  }
  assert.equal(cases, 10);
});

test('Gen 1 forecasts respect exclusive slots and complete combinations', () => {
  const { board, them } = opening(2);
  const set = (id: string, moves: string[]) => probableMoves(board, { ...them, id, moves });
  const charizard = set('charizard', ['slash']);
  assert.equal(charizard.get('bodyslam'), 1);
  assert(!charizard.has('hyperbeam'));
  const chansey = set('chansey', ['sing']);
  assert.equal(chansey.get('icebeam'), 1);
  assert(!chansey.has('thunderbolt'));
});

test('freeze favors leaving the field, and Gen 1 Reflect is local and cannot stack', () => {
  const { board, offer, us, them } = opening(2);
  const order = () => rank(offer.view, offer.legal, board);
  assert.equal(order()[0].action, 'move 1');
  us.status = 'frz';
  assert.match(order()[0].action, /^switch /);
  us.status = '';
  const before = hit(board, us, them, 'bodyslam', true);
  them.effects.add('reflect');
  const after = hit(board, us, them, 'bodyslam', true);
  assert(after.damage < before.damage);
  assert('active' in offer.view.request);
  const active = offer.view.request.active;
  active[0].moves[0].id = toID('reflect');
  const score = () => order().find(o => o.action === 'move 1')!.score;
  const first = score();
  us.effects.add('reflect');
  assert(score() < first);
});
