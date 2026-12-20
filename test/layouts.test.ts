import assert from 'node:assert/strict';
import test from 'node:test';
import { layout, targetsFor } from '../src/companion/layout';
import { WebsiteBattle } from '../src/companion/website';
import { engineFactory } from '../src/companion/engine';
import { layoutMatch } from './layout-match';

test('opposite positions and nearby allies are distinct in triples and four-seat games', () => {
  assert.deepEqual(targetsFor('triples', 'p2', 'adjacentFoe', 0), [2, 3]);
  assert.deepEqual(targetsFor('triples', 'p1', 'adjacentFoe', 2), [1, 2]);
  assert.deepEqual(targetsFor('triples', 'p1', 'adjacentAlly', 1), [-1, -3]);
  assert.deepEqual(targetsFor('multi', 'p3', 'adjacentAlly', 0), [-1]);
  assert.deepEqual(targetsFor('multi', 'p4', 'adjacentFoe', 0), [1, 2]);
  assert.deepEqual(targetsFor('freeforall', 'p3', 'adjacentFoe', 0), [1, -1, 2]);
  assert.deepEqual(targetsFor('freeforall', 'p1', 'adjacentAllyOrSelf', 0), [-1]);
  assert.deepEqual(targetsFor('multi', 'p2', 'allAdjacentFoes', 0), [0]);
});

for (const format of ['gen9multirandombattle', 'gen8multirandombattle', 'gen9freeforallrandombattle',
  'gen8freeforallrandombattle', 'gen9triples', 'gen6triplescustomgame', 'gen5triplescustomgame',
  'gen9customgame', 'gen9doublescustomgame', 'gen9freeforall', 'gen9doublesou', 'gen9ubers', 'gen6battlespottriples', 'gen9vgc2024regg']) {
  test('the website player completes ' + format + ' from every private seat', async () => {
    const sessions = new Map<SideID, WebsiteBattle>();
    const sim = layoutMatch(4281, format);
    try {
      let turn = sim.next(), count = 0, players = 0;
      while (!turn.done) {
        const actions: string[] = [];
        for (const { snapshot, side } of turn.value) {
          assert.equal(snapshot.request.side.id, side);
          assert(!('ally' in snapshot.request));
          players = layout(snapshot.gameType).four ? 4 : 2;
          if (!sessions.has(side)) {
            const { room, gameType, seat } = snapshot;
            const session = new WebsiteBattle({ room, format, seat, gameType }, engineFactory());
            assert.equal((await session.start()).mode, 'Tactical');
            sessions.set(side, session);
          }
          const response = await sessions.get(side)!.think(snapshot, 'eco', true);
          assert(response.label && response.reason && response.rqid === snapshot.rqid);
          actions.push(response.action);
          count++;
        }
        turn = sim.next(actions);
      }
      assert.equal(sessions.size, players);
      assert(count >= players && turn.value.turns);
    } finally {
      sim.return({ turns: 0, winner: 'tie', unavailable: 0 });
      for (const session of sessions.values()) session.close();
    }
  });
}
