import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { layoutMatch } from './layout-match';

const harness = pathToFileURL(resolve('scripts/check-showdown.mjs')).href;

for (const format of ['gen9doublescustomgame', 'gen9championsdoublescustomgame']) {
  test('retain both leads when decoding a larger move list in ' + format, async () => {
    const { previewCount, decodeOrder } = await import(harness);
    const sim = layoutMatch(4808201, format, true);
    try {
      const offers = sim.next();
      assert(!offers.done && offers.value.length === 2);
      for (const offer of offers.value) {
        const { room, request } = offer.snapshot;
        assert(offer.extended && request.teamPreview);
        const n = request.side.pokemon.length;
        const size = previewCount(offer);
        assert.equal(size, 2);
        const chosen = offer.extended.action;
        const picks = [...chosen.slice(5)];
        assert.equal(picks.length, size);
        const bench = Array.from({length: n}, (_, i) => String(i + 1)).filter(i => !picks.includes(i));
        for (const order of ['/choose team ' + picks.join(', '), '/team ' + [...picks, ...bench].join('')]) {
          assert.equal(decodeOrder(room + '|' + order + '|1', room, 1, size, n), chosen);
        }
        for (const bad of ['1', '1, 1', '9, 1', '1.5, 3']) {
          assert.throws(() => decodeOrder(room + '|/choose team ' + bad + '|1', room, 1, size, n));
        }
      }
    } finally {
      sim.return(undefined as never);
    }
  });
}

test('preview decoding preserves bring limits, long rosters and request numbers', async () => {
  const { previewCount, decodeOrder } = await import(harness);
  const room = 'battle-gen9customgame-801';
  const wire = room + '|/choose team 10, 1, 12|25';
  assert.equal(previewCount({ view: {request: {maxChosenTeamSize: 4}} }), 4);
  assert.equal(previewCount({ view: {request: {teamPreview: true}} }), 1);
  assert.equal(decodeOrder(wire, room, 25, 3, 12), 'team 10,1,12');
  assert.throws(() => decodeOrder(wire, room, 26, 3, 12), /Stale/);
});
