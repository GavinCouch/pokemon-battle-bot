import assert from 'node:assert/strict';
import test from 'node:test';
import { toID } from '#showdown';
import type { MoveRequest, PokemonSwitchRequestData } from '#showdown/side';
import { match, type Offer } from '../src/battle';
import { legalChoices, type PlayerView } from '../src/players';
import { hit, speed, stat } from '../src/tactics/damage';
import { endgame, rank, tactical } from '../src/tactics/rank';
import { observe } from '../src/tactics/view';

function member(name: string, moves: string[], speed = 240): PokemonSwitchRequestData {
  return {
    ident: 'p1: ' + name, details: name + ', L85', condition: '240/240', active: false,
    stats: { atk: 190, def: 150, spa: 230, spd: 150, spe: speed },
    baseAbility: toID('pressure'), item: toID(''), pokeball: toID('pokeball'), moves: moves.map(toID),
  };
}

function example(foe: string, ...moves: string[]) {
  const self = member('Mew', moves);
  self.active = true;
  const request: MoveRequest = {
    side: { id: 'p1', name: 'p1', pokemon: [self] },
    active: [{ moves: moves.map(move => ({ move, id: toID(move), pp: 8 })) }],
  };
  const events = [
    '|switch|p1a: Mew|Mew, L85|240/240',
    '|switch|p2a: ' + foe + '|' + foe + ', L80|100/100', '|turn|1',
  ];
  return { events, request };
}

function offer(view: PlayerView): Offer {
  return { side: 'p1', view, legal: legalChoices(view.request) };
}

test('declines attack types blocked by typing, the revealed ability, or Tera', () => {
  const view = example('Gyarados', 'Earthquake', 'Thunderbolt', 'Ice Beam');
  assert.equal(tactical(offer(view)).action, 'move 2');
  view.events.push('|-terastallize|p2a: Gyarados|Ground');
  assert.equal(tactical(offer(view)).action, 'move 3');
  const other = example('Lanturn', 'Thunderbolt', 'Psychic');
  other.events.push('|-ability|p2a: Lanturn|Volt Absorb');
  const board = observe(other);
  assert(hit(board, board.us[0], board.them[0], 'thunderbolt', true).blocked);
  assert.equal(tactical(offer(other)).action, 'move 2');
});

test('takes a priority knockout before a faster attack and saves Tera', () => {
  const view = example('Weavile', 'Close Combat', 'Mach Punch');
  const user = view.request.side.pokemon[0];
  user.condition = '5/240';
  user.teraType = 'Fighting';
  user.stats.spe = 99;
  view.request.active[0].canTerastallize = 'Fighting';
  view.events.push('|-damage|p2a: Weavile|4/100');
  assert.equal(tactical(offer(view)).action, 'move 2');
});

test('a forced switch accounts for entry damage and known traps prevent a second try', () => {
  const view = example('Dugtrio', 'Psychic');
  const user = view.request.side.pokemon[0];
  const fragile = member('Charizard', ['Air Slash']);
  fragile.condition = '119/240';
  view.request.side.pokemon.push(fragile, member('Rotom-Wash', ['Hydro Pump']));
  view.events.push('|-sidestart|p1: p1|move: Stealth Rock');
  user.condition = '0 fnt';
  const forced = { events: view.events, request: { side: view.request.side, forceSwitch: [true] } };
  assert.equal(tactical(offer(forced)).action, 'switch 3');
  user.condition = '100/240';
  view.request.active[0].maybeTrapped = true;
  view.events.push("|error|[Unavailable choice] Can't switch: The active Pokémon is trapped");
  const options = rank(view, legalChoices(view.request), observe(view));
  assert.deepEqual(options.map(v => v.action), ['move 1']);
});

test('preserve the only teammate fast enough to finish a revealed endgame threat', () => {
  const view = example('Gyarados', 'Water Gun');
  view.request.side.pokemon[0].stats.spe = 30;
  view.request.side.pokemon.push(member('Jolteon', ['Thunderbolt'], 320));
  const board = observe(view);
  const values = endgame(board);
  assert(values.get(board.us[1])! > values.get(board.us[0])!);
});

test('read public effects, bench damage and the latest private stats without retaining boosts on switch', () => {
  const view = example('Gengar', 'Psychic');
  view.events.push('|-weather|Raindance', '|-fieldstart|move: Trick Room', '|-boost|p2a: Gengar|spa|2',
    '|-damage|p2a: Gengar|54/100 brn|[from] brn', '|switch|p2a: Ditto|Ditto, L86|100/100',
    '|-boost|p1a: Mew|spa|1', '|-sidestart|p2: p2|Spikes', '|turn|2');
  const board = observe(view);
  assert.equal(board.us[0].stats.spa, 230);
  assert.equal(board.us[0].boosts.spa, 1);
  assert.equal(board.weather, 'raindance');
  assert(board.field.has('trickroom'));
  assert.equal(board.screens.p2.spikes, 1);
  assert.equal(board.them[0].hp, .54);
  assert.equal(board.active.p2a?.id, 'ditto');
  view.events.push('|switch|p2a: Gengar|Gengar, L80|54/100 brn');
  assert.deepEqual(observe(view).active.p2a?.boosts, {});
});

test('hazards, setup and recovery respond to the visible situation', () => {
  const view = example('Blissey', 'Tackle', 'Stealth Rock', 'Recover');
  assert.equal(tactical(offer(view)).action, 'move 2');
  view.events.push('|-sidestart|p2: p2|move: Stealth Rock');
  view.request.side.pokemon[0].condition = '75/240';
  assert.equal(tactical(offer(view)).action, 'move 3');
  const setup = example('Blissey', 'Tackle', 'Swords Dance');
  assert.equal(tactical(offer(setup)).action, 'move 2');
});

test('changing private information outside our observation cannot influence the choice', () => {
  const game = match(15, { p1: 'tactical', p2: 'tactical' });
  const batch = game.next();
  assert(!batch.done);
  const [a, b] = batch.value;
  const choice = tactical(a);
  b.view.request.side.pokemon[0].item = toID('Choice Scarf');
  b.view.request.side.pokemon.reverse();
  assert.deepEqual(tactical(a), choice);
  game.return(undefined as never);
});

test('Unburden lasts for one stay after losing the item', () => {
  const v = example('Hawlucha', 'Ice Beam');
  const current = () => {
    const board = observe(v);
    return speed(board, board.active.p2a!, false);
  };
  v.events.push('|-ability|p2a: Hawlucha|Unburden');
  const original = current();
  v.events.push('|-enditem|p2a: Hawlucha|White Herb');
  assert.equal(current(), 2 * original);
  v.events.push('|switch|p2a: Pawmot|Pawmot, L80|100/100', v.events[1]);
  assert.equal(current(), original);
  assert(observe(v).active.p2a!.removed);
});

test('field-triggered stat effects end when their ability ends', () => {
  const v = example('Scream Tail', 'Psychic');
  const spd = () => stat(observe(v).active.p2a!, 'spd');
  const original = spd();
  v.events.push('|-start|p2a: Scream Tail|protosynthesisspd');
  assert.equal(spd(), original * 5325 / 4096);
  v.events.push('|-end|p2a: Scream Tail|Protosynthesis');
  assert.equal(spd(), original);
  const user = example('Iron Boulder', 'Ice Beam');
  const current = () => {
    const board = observe(user);
    return speed(board, board.active.p2a!, false);
  };
  const base = current();
  user.events.push('|-start|p2a: Iron Boulder|quarkdrivespe');
  assert.equal(current(), Math.floor(base * 1.5));
  user.events.push('|-end|p2a: Iron Boulder|Quark Drive|[silent]');
  assert.equal(current(), base);
});
