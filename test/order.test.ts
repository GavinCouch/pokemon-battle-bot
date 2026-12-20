import assert from 'node:assert/strict';
import test from 'node:test';
import { Dex } from '#showdown';
import { turnValue } from '../src/tactics/order';
import type { Board, Mon } from '../src/tactics/view';

function unit(type: string, spe: number): Mon {
  return {
    id: 'mew', name: 'Mew', species: 'Mew', level: 100, hp: 1, max: 250, types: [type],
    stats: { atk: 100, spa: 350, spe, def: 120, spd: 120 },
    moves: [], boosts: {}, status: '', ability: '', item: '', removed: false, tera: '', teraType: '',
    last: '', effects: new Set(), entered: 0, hits: 0,
  };
}

function scenario() {
  const format = 'gen9randomdoublesbattle';
  const helper = unit('Ground', 200);
  const attacker = unit('Water', 110);
  const foe = unit('Electric', 150);
  foe.moves = ['thunderbolt', 'splash', 'rest', 'protect'];
  const board: Board = {
    dex: Dex.forFormat(format), format, me: 'p1', foe: 'p2', turn: 1, switches: 0,
    weather: '', terrain: '', field: new Set(), screens: { p1: {}, p2: {} },
    us: [helper, attacker], them: [foe], active: { p1a: helper, p1b: attacker, p2a: foe },
  };
  function plan(slot: number, move: string) {
    return { user: board.us[slot], action: { command: '', slot, move, target: 1 }, shield: move === 'protect' };
  }
  function score(first: string, second = 'earthpower') {
    return turnValue(board, [foe, undefined])(plan(0, first), plan(1, second));
  }
  return { helper, attacker, foe, board, score };
}

test('an outsped partner needs protection, redirection or a mid-turn speed boost', () => {
  const { helper, board, score } = scenario();
  assert(score('splash') < -1);
  assert(score('tailwind') > 1);
  assert(score('followme') > 1);
  assert(score('splash', 'protect') === 0);
  helper.stats.spe = 90;
  assert(score('tailwind') < -1);
  board.field.add('trickroom');
  assert(score('splash') > 1);
});

test('flinching lets the slower attack land unless the target resists flinching', () => {
  const { helper, foe, score } = scenario();
  assert(score('fakeout') > 1);
  foe.ability = 'innerfocus';
  assert(score('fakeout') < 0);
  foe.ability = '';
  helper.last = 'fakeout';
  assert(score('fakeout') < 0);
});

test('a spread attack ignores Follow Me and Wide Guard protects the whole side', () => {
  const { score, foe } = scenario();
  foe.moves[0] = 'surf';
  assert.equal(score('followme'), score('splash'));
  assert(score('wideguard') > score('followme') + 1);
});

test('a priority-blocking ability protects its partner and Quick Guard covers priority', () => {
  const { helper, foe, score } = scenario();
  foe.stats.atk = 600;
  helper.types = ['Ghost'];
  foe.moves[0] = 'extremespeed';
  assert(score('splash') < -1);
  assert(score('quickguard') > 1);
  helper.ability = 'armortail';
  assert(score('splash') > 1);
});

test('speed ties split the two knockout lines and Lightning Rod intercepts a single target', () => {
  const { attacker, helper, score } = scenario();
  attacker.stats.spe = 150;
  assert(Math.abs(score('splash')) < 1e-9);
  helper.ability = 'lightningrod';
  assert(score('splash') > 1);
});
