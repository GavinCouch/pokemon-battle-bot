import assert from 'node:assert/strict';
import test from 'node:test';
import { match } from '../src/battle';
import { distribution, inference } from '../src/tactics/inference';
import { observe } from '../src/tactics/view';

test('set likelihoods are normalized and keep correlated moves, items and abilities', () => {
  const game = match(4, { p1: 'inference', p2: 'damage' });
  try {
    const turn = game.next();
    assert(!turn.done);
    const [ours, theirs] = turn.value;
    const foe = observe(ours.view).them[0];
    const all = distribution(foe);
    assert(all.length > 1);
    const norm = (list: typeof all) => list.reduce((a, [p]) => a + p, 0);
    assert(Math.abs(norm(all) - 1) < 1e-8);
    const [, example] = all[0];
    const after = distribution({ ...foe, ability: example.ability, item: example.item,
      moves: example.moves.slice(0, 3) });
    assert(after.length <= all.length);
    assert(Math.abs(norm(after) - 1) < 1e-8);
    for (const [weight, mon] of after) {
      assert(weight > 0);
      assert.equal(mon.ability, example.ability);
      assert.equal(mon.item, example.item);
      assert(example.moves.slice(0, 3).every(id => mon.moves.includes(id)));
    }
    assert.equal(distribution({ ...foe, moves: ['impossible'] }).length, 0);
    const result = inference(ours);
    assert(ours.legal.includes(result.action));
    theirs.view.request.side.pokemon.reverse();
    assert.deepEqual(inference(ours), result);
  } finally {
    game.return(undefined as never);
  }
});
