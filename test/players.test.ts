import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRNG, toID } from '#showdown';
import type { MoveRequest } from '#showdown/side';
import { chooseAction, legalChoices } from '../src/players';

function rng() {
  return new PRNG('13,37,74,125');
}

function requestFor(...moves: string[]): MoveRequest {
  const user = {
    ident: 'p1: Pikachu', details: 'Pikachu, L85', condition: '120/120', active: true,
    stats: { atk: 140, def: 125, spa: 140, spd: 140, spe: 200 },
    baseAbility: toID('Static'), item: toID(''), pokeball: toID('Poké Ball'), moves: moves.map(toID),
  };
  return {
    side: {
      id: 'p1', name: 'Alice',
      pokemon: [
        user,
        { ...user, active: false, condition: '0 fnt' },
        { ...user, active: false },
      ],
    },
    active: [{ moves: moves.map(move => ({ move, id: toID(move), pp: 1 })) }],
  };
}

test('offered actions preserve slot numbers and exclude disabled moves, spent PP, and unavailable switches', () => {
  const request = requestFor('Rest', 'Thunderbolt', 'Surf');
  const active = request.active[0];
  active.canTerastallize = 'Electric';
  active.moves[0].disabled = true;
  active.moves[2].pp = 0;
  active.maybeTrapped = true;
  assert.deepEqual(legalChoices(request), ['move 2', 'move 2 terastallize', 'switch 3']);
  active.trapped = true;
  assert.deepEqual(legalChoices(request), ['move 2', 'move 2 terastallize']);
});

test('wait, forced switch, and Revival Blessing give different choices on the same team', () => {
  const { side } = requestFor('Revival Blessing');
  assert.deepEqual(legalChoices({ side, wait: true }), []);
  assert.deepEqual(legalChoices({ side, forceSwitch: [true] }), ['switch 3']);
  side.pokemon[0].reviving = true;
  assert.deepEqual(legalChoices({ side, forceSwitch: [true] }), ['switch 2']);
});

test('Struggle and locked moves remain available without PP metadata', () => {
  for (const move of ['Struggle', 'Recharge', 'Outrage']) {
    const request = requestFor(move);
    request.active[0].trapped = true;
    delete request.active[0].moves[0].pp;
    assert.deepEqual(legalChoices(request), ['move 1']);
    assert.equal(chooseAction('damage', { request, events: [] }, rng()), 'move 1');
  }
});

test('random policy samples the visible choices reproducibly', () => {
  const request = requestFor('Reflect', 'Thunderbolt');
  request.active[0].canTerastallize = 'Electric';
  const sample = (random: PRNG) => Array.from({ length: 100 }, () =>
    chooseAction('random', { request, events: [] }, random));
  const sequence = sample(rng());
  assert.deepEqual(sequence, sample(rng()));
  assert.deepEqual(new Set(sequence), new Set(legalChoices(request)));
});

test('damage policy reacts to public type, Tera, and replacement events', () => {
  const request = requestFor('Thunderbolt', 'Surf', 'Reflect');
  const events = ['|switch|p2a: Gyarados|Gyarados, L81, M|100/100'];
  const decide = () => chooseAction('damage', { request, events }, rng());
  assert.equal(decide(), 'move 1');
  events.push('|-terastallize|p2a: Gyarados|Ground');
  assert.equal(decide(), 'move 2');
  events.push('|drag|p2a: Vaporeon|Vaporeon, L85, M|100/100');
  assert.equal(decide(), 'move 1');
  events.push('|switch|p2a: Gyarados|Gyarados, L81, M, tera:Ground|90/100');
  assert.equal(decide(), 'move 2');
});

test('damage accounts for accuracy and spends Tera when it increases immediate power', () => {
  const request = requestFor('Thunder', 'Thunderbolt');
  request.side.id = 'p2';
  const events = ['|switch|p1a: Gyarados|Gyarados, L81|100/100'];
  assert.equal(chooseAction('damage', { request, events }, rng()), 'move 2');
  request.active[0].canTerastallize = 'Electric';
  assert.equal(chooseAction('damage', { request, events }, rng()), 'move 2 terastallize');
});
