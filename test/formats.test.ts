import assert from 'node:assert/strict';
import test from 'node:test';
import { Dex, Teams, toID } from '#showdown';
import type { MoveRequest } from '#showdown/side';
import { match, play, replay, type Offer } from '../src/battle';
import { championsOuTeam, FORMATS, localFixture, OU_SELECTION, ouTeam, rules, testFixture, TRAIN_TEAMS, validateChampionsOU, validateOU } from '../src/formats';
import { legalChoices, targets } from '../src/players';
import { tactical } from '../src/tactics/rank';
import { championsOu, observe, ou, probableMoves, speciesProfile } from '../src/tactics/view';
import { speed } from '../src/tactics/damage';

const players = { p1: 'damage', p2: 'random' };
function opening(format: string, seed = 0): Offer {
  const g = match(seed, players, format);
  try {
    const next = g.next();
    assert(!next.done);
    return next.value[0];
  } finally {
    g.return(undefined as never);
  }
}

for (const format of FORMATS) {
  test(format + ' uses its own rules, plays a legal opening, then replays a full game', () => {
    const spec = rules(format);
    const offer = opening(format, 11);
    const move = tactical(offer, format);
    assert(offer.legal.includes(move.action));
    const log = play(311, players, undefined, format);
    assert.equal(log.format, format);
    assert.equal(log.mod, spec.mod);
    assert.equal(log.gen, spec.gen);
    assert(log.events.includes('|gen|' + spec.gen));
    assert(log.events.includes('|gametype|' + spec.gameType));
    assert(log.turns > 0);
    replay(log);
  });
}

test('only allowlisted formats are playable, and legacy Gen 9 recordings still work', () => {
  assert.throws(() => rules('gen9anythinggoes'), /Unsupported format/);
  assert.throws(() => opening('gen10randombattle'), /Unsupported format/);
  const log = play(151, players);
  assert.throws(() => replay({ ...log, mod: 'champions' }), /diverged/);
  delete log.gen;
  delete log.mod;
  replay({ ...log, version: 1 });
});

test('an OU team must be legal, the benchmark pool is separate and preview hides moves', () => {
  const fixture = testFixture(0);
  assert(fixture.every(i => i >= TRAIN_TEAMS));
  assert.notEqual(fixture[0], fixture[1]);
  const team = Teams.unpack(ouTeam(fixture[0]))!;
  assert.equal(validateOU(team), ouTeam(fixture[0]));
  team[1] = { ...team[0] };
  assert.throws(() => validateOU(team), /Species Clause|one of each|Your team/);
  const offer = opening('gen9ou', 22);
  assert.deepEqual(offer.legal, ['team 1', 'team 2', 'team 3', 'team 4', 'team 5', 'team 6']);
  assert(offer.view.request.teamPreview);
  const board = observe(offer.view, 'gen9ou');
  assert.equal(board.them.length, 6);
  assert(board.them.every(m => m.id && !m.moves.length && !m.item));
  assert(board.them.some(m => probableMoves(board, m).size > 0));
  assert(!('fixture' in offer.view));
});

test('validated OU search pool and legal Smogon move estimates', () => {
  const table = Dex.formats.getRuleTable(Dex.formats.get('gen9ou'));
  for (const profile of Object.values(ou.profiles)) {
    for (const [move] of profile.moves) assert(!table.isBanned('move:' + move));
  }
  const unused = Array.from({ length: 1000 }, (_, i) => testFixture(8194048 + i)).flat();
  assert.equal(new Set(unused).size, 2000);
  assert(Math.min(...unused) >= TRAIN_TEAMS + 4096);
  for (const i of [unused[0], unused.at(-1)!]) {
    assert.equal(ouTeam(i), validateOU(Teams.unpack(ouTeam(i))!));
  }
});

test('pre-split categories, type charts and paralysis use the right generation', () => {
  assert.equal(Dex.forFormat('gen3randombattle').moves.get('shadowball').category, 'Physical');
  assert.equal(Dex.forFormat('gen4randombattle').moves.get('shadowball').category, 'Special');
  assert.equal(Dex.forFormat('gen1randombattle').getImmunity('Ghost', ['Psychic']), false);
  assert.equal(Dex.forFormat('gen2randombattle').getImmunity('Ghost', ['Psychic']), true);
  for (const gen of [6, 7]) {
    const id = 'gen' + gen + 'randombattle';
    const board = observe(opening(id).view, id);
    const user = { ...board.us[0], item: '', ability: '', status: 'par', stats: { spe: 240 } };
    assert.equal(speed(board, user, true), gen < 7 ? 60 : 120);
  }
});

test('the referee accepts real Mega, Z, Dynamax and Tera requests', () => {
  for (const [id, seed, mechanic] of [
    ['gen9championsrandombattle', 19, 'mega'], ['gen7randombattle', 13, 'zmove'],
    ['gen8randombattle', 0, 'dynamax'], ['gen9randomdoublesbattle', 0, 'terastallize'],
    ['gen9championsrandomdoublesbattle', 1, 'mega'],
  ] as const) {
    const g = match(seed, players, id);
    const start = g.next();
    assert(!start.done);
    const action = start.value[0].legal.find(a => a.includes(' ' + mechanic));
    assert(action, id + ' should offer ' + mechanic);
    assert(!g.next([action, start.value[1].legal[0]]).done);
    g.return(undefined as never);
  }
});

function doubles() {
  const format = 'gen9randomdoublesbattle';
  const offer = opening(format, 145);
  const request = offer.view.request as MoveRequest;
  for (const active of request.active) {
    active.canTerastallize = 'Water';
    active.moves = [{ move: 'Tackle', id: toID('tackle'), target: 'normal', pp: 1 }];
  }
  return { format, request, offer };
}

test('doubles target locations, once-per-side mechanics and disjoint bench slots', () => {
  const { request } = doubles();
  const legal = legalChoices(request);
  assert.deepEqual(targets('adjacentAlly', 0), [-2]);
  assert.deepEqual(targets('adjacentAlly', 1), [-1]);
  assert.deepEqual(targets('adjacentAllyOrSelf', 1), [-1, -2]);
  assert.deepEqual(targets('adjacentFoe', 1), [1, 2]);
  assert.deepEqual(targets('allAdjacent', 0), [0]);
  assert(legal.includes('move 1 +1 terastallize, move 1 +2'));
  assert(legal.includes('move 1 -2, move 1 -1'));
  assert(!legal.includes('move 1 -1, move 1 -2'));
  assert(!legal.some(a => a.match(/terastallize.*terastallize/)));
  assert(!legal.includes('switch 3, switch 3'));
  assert(legal.includes('switch 3, switch 4'));
  request.side.pokemon[1].commanding = true;
  assert(legalChoices(request).every(a => a.endsWith(', pass')));
});

test('two fainted partners can send the last replacement to either empty position', () => {
  const { request: { side } } = doubles();
  for (const [i, mon] of side.pokemon.entries()) if (i !== 3) mon.condition = '0 fnt';
  assert.deepEqual(legalChoices({ side, forceSwitch: [true, true] }), ['switch 4, pass', 'pass, switch 4']);
  assert.deepEqual(legalChoices({ side, forceSwitch: [false, true] }), ['pass, switch 4']);
  side.pokemon[1].reviving = true;
  const revive = legalChoices({ side, forceSwitch: [false, true] });
  assert(revive.includes('pass, switch 3') && !revive.includes('pass, switch 4'));
});

test('doubles coordinates spread damage with a partner and avoids intentional friendly fire', () => {
  const { request, offer, format } = doubles();
  for (const active of request.active) {
    active.trapped = true;
    delete active.canTerastallize;
  }
  request.active[0].moves = [{ move: 'Earthquake', id: toID('earthquake'), target: 'allAdjacent', pp: 5 }];
  request.active[1].moves.push({ move: 'Protect', id: toID('protect'), target: 'self', pp: 5 });
  const user = request.side.pokemon[1];
  Object.assign(user, { ability: '', details: 'Heatran', ident: 'p1: Heatran', item: '' });
  user.stats.def = 40;
  user.stats.atk = 12;
  const events = ['|switch|p1a: Garchomp|Garchomp|350/350', '|switch|p1b: Heatran|Heatran|230/230',
    '|switch|p2a: Jolteon|Jolteon|100/100', '|switch|p2b: Arcanine|Arcanine|100/100', '|turn|1'];
  const result = tactical({ ...offer, view: { request, events }, legal: legalChoices(request) }, format);
  assert.equal(result.action, 'move 1, move 2');
});

test('OU selection swaps exactly one validated lineup and keeps pool identities private', () => {
  assert.equal(localFixture('gen9ou', 0, 'none'), undefined);
  assert.equal(localFixture('gen9randombattle', 0, undefined), undefined);
  assert.throws(() => localFixture('gen1randombattle', 0, 'p2'));
  assert.throws(() => localFixture('gen9ou', 0, 83));
  const expected = ['Ting-Lu', 'Clodsire', 'Darkrai', 'Dragapult', 'Ogerpon-Wellspring', 'Iron Crown'];
  assert.deepEqual(Teams.unpack(ouTeam(OU_SELECTION))!.map(x => x.species), expected);
  for (const side of ['p1', 'p2'] as const) {
    const i = Number(side === 'p2');
    const fixture = localFixture('gen9ou', 73, side)!;
    assert.equal(fixture[i], OU_SELECTION);
    assert.equal(fixture[1 - i], testFixture(73)[1 - i]);
    const g = match(73, players, 'gen9ou', fixture);
    const first = g.next();
    assert(!first.done);
    const offer = first.value.find(x => x.side === side)!;
    assert.deepEqual(offer.view.request.side.pokemon.map(p => p.details.split(',')[0]), expected);
    assert.deepEqual(Object.keys(offer.view).sort(), ['events', 'request']);
    let next = g.next(first.value.map(o => tactical(o, 'gen9ou').action));
    while (!next.done) next = g.next(next.value.map(o => tactical(o, 'gen9ou').action));
    assert.deepEqual(next.value.fixture, fixture);
    replay(next.value);
  }
});

test('expanded OU pools are distinct, legal and replayable without a usage table', () => {
  const indices = new Set<number>();
  for (const pool of [undefined, 'extended', 'mixed'] as const) {
    for (const id of testFixture(8496432, pool)) {
      assert(!indices.has(id));
      indices.add(id);
      assert.equal(validateOU(Teams.unpack(ouTeam(id))!), ouTeam(id));
    }
  }
  const players = { p1: 'random', p2: 'damage' };
  const fixture = testFixture(8496432, 'mixed');
  const log = play(8496432, players, undefined, 'gen9ou', fixture);
  assert.deepEqual(log.fixture, fixture);
  replay(log);
  assert.throws(() => testFixture(-1, 'extended'));
  assert.throws(() => testFixture(Number.MAX_SAFE_INTEGER, 'mixed'));
  assert.throws(() => ouTeam(999999));
});

test('Champions OU teams enforce Item/Species clauses, Level 50 preview and Mega Evolution', () => {
  const fixture = testFixture(0);
  const team = Teams.unpack(championsOuTeam(fixture[0]))!;
  assert.equal(validateChampionsOU(team), championsOuTeam(fixture[0]));
  assert(team.every(m => m.level === 50));
  const duplicateSpecies = structuredClone(team);
  duplicateSpecies[1] = { ...duplicateSpecies[0] };
  assert.throws(() => validateChampionsOU(duplicateSpecies), /Species Clause|Item Clause|Your team/);
  const duplicateItem = structuredClone(team);
  duplicateItem[0].item = 'Leftovers';
  duplicateItem[1].item = 'Leftovers';
  assert.throws(() => validateChampionsOU(duplicateItem), /Item Clause/);

  const table = Dex.formats.getRuleTable(Dex.formats.get('gen9championsou'));
  assert(Object.keys(championsOu.profiles).length > 100);
  for (const profile of Object.values(championsOu.profiles)) {
    for (const [move] of profile.moves) assert(!table.isBanned('move:' + move));
  }
  // Base-species fallback resolves Smogon Mega-keyed entries like Charizard before Mega Evolution.
  const charizard = speciesProfile('gen9championsou', 'charizard');
  assert(charizard && charizard.moves.length > 0 && charizard.lead > 0);

  const offer = opening('gen9championsou', 22);
  assert.deepEqual(offer.legal, ['team 1', 'team 2', 'team 3', 'team 4', 'team 5', 'team 6']);
  assert(offer.view.request.teamPreview);
  const board = observe(offer.view, 'gen9championsou');
  assert.equal(board.them.length, 6);
  assert(board.them.every(m => m.level === 50 && m.id && !m.moves.length && !m.item));
  assert(board.them.some(m => probableMoves(board, m).size > 0));

  // Verify a real Champions OU battle offers and executes Mega Evolution and replays cleanly.
  const g = match(22, players, 'gen9championsou');
  let step = g.next();
  assert(!step.done);
  // Lead with the Mega holder if present so Mega Evolution is offered on turn 1.
  const leads = step.value.map(o => {
    const idx = o.view.request.side.pokemon.findIndex(p => Dex.forFormat('gen9championsou').items.get(p.item).megaStone);
    return idx >= 0 ? 'team ' + (idx + 1) : o.legal[0];
  });
  step = g.next(leads);
  assert(!step.done);
  const megaOffer = step.value.find(o => o.legal.some(a => a.includes(' mega')));
  assert(megaOffer, 'gen9championsou should offer Mega Evolution for a Mega Stone holder');
  const next = g.next(step.value.map(o => o.legal.find(a => a.includes(' mega')) ?? o.legal[0]));
  assert(!next.done);
  const afterMega = next.value.find(o => o.side === megaOffer.side)!;
  assert(afterMega.view.events.some(line => line.startsWith('|-mega|')));
  const postBoard = observe(afterMega.view, 'gen9championsou');
  assert(postBoard.us.some(m => m.species.includes('Mega')));
  g.return(undefined as never);
});
