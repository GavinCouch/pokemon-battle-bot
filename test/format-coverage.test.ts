import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Dex, Teams, TeamValidator } from '#showdown';
import { REVISION } from '../src/data';
import { engineFactory } from '../src/companion/engine';
import { WebsiteBattle } from '../src/companion/website';
import { fixtureTeam } from './format-teams';
import { layoutMatch } from './layout-match';

const report = (name: string) => JSON.parse(readFileSync(
  join(__dirname, '../../benchmarks/website', name + '.json'), 'utf8'));

test('the local reports cover every listed Showdown format in the pinned rules', () => {
  const listed = Dex.formats.all().filter(f => f.exists);
  for (const supplied of [true, false]) {
    const data = report(supplied ? 'constructed' : 'trap-memory');
    const expected = listed.filter(f => supplied ? !f.team : f.team).map(f => f.id);
    assert.equal(data.revision, REVISION);
    assert.deepEqual([...data.passed].sort(), expected.sort());
    assert.deepEqual(data.failures, []);
    assert.equal(data.battles, expected.length * data.repeats);
    assert(data.turns >= data.battles && data.requests >= data.turns);
  }
});

test('the supplied-team trials use reproducible, revalidated fixtures with legal preview sizes', () => {
  for (const f of ['gen9championsvgc2026regmd', 'gen9lc', 'gen9monotype', 'gen9crossevolution', 'gen1nc1997']) {
    const packed = fixtureTeam(4808201, f, 'p1');
    assert.equal(fixtureTeam(4808201, f, 'p1'), packed);
    const team = Teams.unpack(packed);
    assert(team);
    assert.equal(TeamValidator.get(f).validateTeam(team), null);
    const rules = Dex.formats.getRuleTable(Dex.formats.get(f));
    assert(team.length >= rules.minTeamSize && team.length <= rules.maxTeamSize);
    if (rules.maxTotalLevel) {
      const top = team.map(set => set.level).sort((a, b) => b - a).slice(0, rules.pickedTeamSize ?? team.length);
      assert(top.reduce((s, x) => s + x, 0) <= rules.maxTotalLevel);
    }
  }
});

test('a newly revealed restriction in Gen 3 ADV 200 gets a different legal order', async () => {
  const format = 'gen3adv200';
  const sessions = new Map<SideID, WebsiteBattle>();
  const game = layoutMatch(4808202, format, true);
  try {
    let turn = game.next();
    while (!turn.done) {
      const actions = [];
      for (const { side, snapshot } of turn.value) {
        if (!sessions.has(side)) {
          const { room, gameType, seat } = snapshot;
          const seatSession = new WebsiteBattle({ room, gameType, seat, format }, engineFactory());
          sessions.set(side, seatSession);
          await seatSession.start();
        }
        actions.push((await sessions.get(side)!.think(snapshot, 'eco', true)).action);
      }
      turn = game.next(actions);
    }
    assert.equal(turn.value.unavailable, 1);
  } finally {
    game.return({ turns: 0, winner: 'tie', unavailable: 0 });
    for (const session of sessions.values()) session.close();
  }
});

for (const [client, side, browser, totals] of [
  ['current', 'p1', 'Chrome/', [4024, 5385, 1113, 41, 365, 0]],
  ['classic', 'p2', 'Edg/', [4012, 5030, 775, 53, 370, 0]],
] as const) {
  test(client + ' client replayed a supplied-team game in every eligible format', () => {
    const expected = Dex.formats.all().filter(f => f.exists && !f.team).map(f => f.id).sort();
    const rows = report('supplied-' + client);
    assert(Array.isArray(rows));
    assert.deepEqual(rows.map(row => row.format).sort(), expected);
    const fields = ['turns', 'requests', 'forced', 'tera', 'targets', 'unavailable'];
    assert.deepEqual(fields.map(k => rows.reduce((sum, row) => sum + row[k], 0)), totals);
    for (const row of rows) {
      assert.equal(row.side, side);
      assert.equal(row.client, client);
      assert(row.browser.startsWith(browser));
      assert(['p1', 'p2', 'p3', 'p4', 'tie'].includes(row.result));
      assert(Number.isSafeInteger(row.turns) && row.turns > 0);
      assert(Number.isSafeInteger(row.requests) && row.requests > 0);
      for (const key of ['forced', 'tera', 'switches', 'targets', 'correctedOrders',
        'otherCorrections', 'unavailable']) {
        assert(Number.isSafeInteger(row[key]) && row[key] >= 0, row.format + ' ' + key);
      }
      assert(row.forced <= row.requests && row.tera <= 1);
      assert(row.correctedOrders <= row.requests);
      assert.equal(row.correctedOrders + row.otherCorrections, row.unavailable);
    }
  });
}
