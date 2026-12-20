import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { match, stream, type Offer, type Side } from '../src/battle';
import { competitor } from '../src/competitor';
import { FORMATS } from '../src/formats';
import { engineFactory, type Factory } from '../src/companion/engine';
import { Room } from '../src/companion/room';

// Use an independent direct match as an oracle for the sequence of
// observations. The browser path must keep the same view while the local
// opponent is thinking. Neither seat is allowed to see the other's offers.
for (const [index, format] of FORMATS.entries()) {
  test(format + ' agrees in the benchmark, computer seat and selected-tab controls', async t => {
    const seed = 1203100 + index;
    const seat: Side = index % 2 ? 'p1' : 'p2';
    const opponent = seat === 'p1' ? 'p2' : 'p1';
    const direct = match(seed, { p1: 'reference', p2: 'reference' }, format);
    const script: Record<Side, { offer: Offer; action: string }[]> = { p1: [], p2: [] };
    const make = async (side: Side) => {
      const player = competitor({ name: 'tactical', budgetMs: 120 });
      await player.start({ format, seed: stream(seed, side + '-bot'), side });
      t.after(() => player.stop());
      return player;
    };
    const bots = { p1: await make('p1'), p2: await make('p2') };
    let batch = direct.next();
    while (!batch.done) {
      const inputs = [];
      for (const offer of batch.value) {
        const { action } = await bots[offer.side].decide(offer);
        script[offer.side].push({ offer, action });
        inputs.push(action);
      }
      batch = direct.next(inputs);
    }
    const calls = { p1: 0, p2: 0 };
    const makePolicy = engineFactory();
    const verify: Factory = (id, side, random, strength) => {
      assert.equal(id, format);
      assert.equal(random, stream(seed, side + '-bot'));
      const policy = makePolicy(id, side, random, strength);
      return {
        stop() { policy.stop(); },
        async decide(offer) {
          const expected = script[side][calls[side]++];
          assert.deepEqual(offer, expected.offer);
          const response = await policy.decide(offer);
          assert.equal(response.action, expected.action);
          return response;
        },
      };
    };
    const room = new Room(format, seat, 'eco', verify, () => {}, seed);
    t.after(() => room.close());
    room.setVisible(true);
    let key: string | undefined;
    let accepted = 0;
    const deadline = Date.now() + 30000;
    while (true) {
      const state = room.snapshot();
      assert(Date.now() < deadline, 'Local client stalled');
      assert(!state.error, state.error);
      if (state.done) {
        assert.equal(state.winner, batch.value.winner);
        assert.equal(state.turns, batch.value.turns);
        assert.deepEqual(state.events, batch.value.events);
        break;
      }
      if (!state.view) {
        await delay(3);
        continue;
      }
      const { request, view, legal } = state;
      const proof = JSON.parse(JSON.stringify({ view, legal }));
      const entry = script[seat][accepted++];
      assert.deepEqual(proof, { view: entry.offer.view, legal: entry.offer.legal });
      key ??= room.claim(request, proof);
      const hint = await room.suggest(key, request, proof, 'eco', false);
      assert.equal(hint.action, entry.action);
      assert.equal(hint.permit, undefined);
      const decision = await room.suggest(key, request, proof, 'eco', true);
      assert.equal(decision.action, entry.action);
      assert(decision.permit);
      await room.choose(request, decision.action, decision.permit);
    }
    assert.equal(accepted, script[seat].length);
    assert.equal(calls[opponent], script[opponent].length);
    assert.equal(calls[seat], accepted);
  });
}
