import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { match, type Replay, type Side } from './battle';
import { REVISION } from './data';
import { teachingFixture } from './formats';

interface Order {
  side: Side;
  action: string;
  search: boolean;
  fallback: boolean;
  simulations?: number;
  worlds?: number;
  probability?: number;
}

// Reconstruct what each player could choose before submitting either order.
// An action log alone cannot tell us whether an estimate was required.
// Refuse shifted labels even when the final event stream would be identical.
export function replayTeacher(log: Replay, decisions: readonly (readonly Order[])[], roster: number) {
  assert(log.version === 2 && log.format === 'gen9ou' && log.revision === REVISION, 'Unexpected teacher rules');
  assert.deepEqual(log.fixture, teachingFixture(roster), 'Unexpected teaching roster');
  const game = match(log.seed, log.players, log.format, log.fixture);
  let step = 0, searched = 0, forced = 0, preview = 0;
  try {
    let batch = game.next();
    while (!batch.done) {
      const labels = decisions[step++];
      assert(Array.isArray(labels) && labels.length === batch.value.length, 'Wrong number of orders');
      const actions = batch.value.map(({ side, view, legal }, i) => {
        const order = labels[i];
        assert(order.side === side && legal.includes(order.action), 'Wrong side or illegal teacher order');
        const isPreview = !!view.request.teamPreview;
        assert.equal(isPreview, step === 1, 'Unexpected preview');
        const search = legal.length > 1 && !isPreview;
        assert(order.search === search && typeof order.fallback === 'boolean', 'Mislabeled search decision');
        if (search) {
          searched++;
        } else {
          assert(!('probability' in order || 'worlds' in order || 'simulations' in order),
            'Estimate on an unsearched decision');
          if (isPreview) preview++;
          else forced++;
        }
        return order.action;
      });
      batch = game.next(actions);
    }
    assert.equal(step, decisions.length, 'Extra teacher decisions');
    assert.equal(preview, 2);
    assert(isDeepStrictEqual(batch.value, log), 'Teacher replay diverged');
    return { searched, forced, preview };
  } finally {
    game.return(undefined as never);
  }
}
