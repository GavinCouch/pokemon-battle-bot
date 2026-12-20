import type { Hit } from './damage';
import type { Board, Mon } from './view';
import { join, dirname } from 'node:path';
import { findPackageJSON } from 'node:module';
import { REVISION } from '../data';
import assert from 'node:assert/strict';

interface Sets {
  format: string;
  revision: string;
  species: Record<string, Array<[number, string[]]>>;
}

const root = dirname(findPackageJSON('./', __filename)!);
let table: Sets | undefined;
export function firstGenMoves(mon: Mon) {
  table ??= require(join(root, 'models/gen1.json')) as Sets;
  assert(table.revision === REVISION && table.format === 'gen1randombattle', 'Rebuild Gen 1 priors');
  const choices = new Map(mon.moves.map(id => [id, 1]));
  const sets = table.species[mon.id] ?? [];
  const consistent = sets.filter(([, moves]) => mon.moves.every(m => moves.includes(m)));
  const available = consistent.length ? consistent : sets;
  const total = available.reduce((n, [mass]) => n + mass, 0);
  if (mon.moves.length < 4) {
    for (const [mass, moves] of available) for (const move of moves) {
      choices.set(move, Math.min(1, (choices.get(move) ?? 0) + mass / total));
    }
  }
  return choices;
}

function modified(m: Mon, key: string, critical: boolean) {
  const base = m.stats[key];
  if (critical) return base;
  const stage = m.boosts[key] ?? 0;
  const ratio = stage < 0 ? [100, 66, 50, 40, 33, 28, 25][-stage] / 100 : 1 + stage / 2;
  const boosted = Math.min(999, Math.max(1, Math.floor(base * ratio)));
  return key === 'atk' && m.status === 'brn' ? Math.max(1, Math.floor(boosted / 2)) : boosted;
}

export function critRate(board: Board, attacker: Mon, move: Hit['move']) {
  if (move.willCrit) return 1;
  let threshold = Math.floor(board.dex.species.get(attacker.id).baseStats.spe / 2);
  threshold = attacker.effects.has('focusenergy') ? Math.floor(threshold / 2) : Math.min(255, threshold * 2);
  return (move.critRatio === 2 ? Math.min(255, threshold * 4) : Math.floor(threshold / 2)) / 256;
}

// A Gen 1 critical hit doubles the attacker's level and ignores screens
// and boosts. Keep its damage distribution separate when testing for a KO.
export function firstGenHit(board: Board, attacker: Mon, defender: Mon, move: Hit['move'],
    accuracy: number, priority: number): Hit {
  const result = { move, accuracy, priority, blocked: false, damage: 0, ko: 0 };
  const max = Math.max(1, defender.max);
  const hp = Math.max(1, Math.round(defender.hp * max));
  const sub = defender.effects.has('substitute');
  const fixed = move.damage === 'level' ? attacker.level : move.id === 'superfang' ?
    Math.max(1, Math.floor(hp / 2)) : move.damage;
  if (fixed) return { ...result, damage: fixed / max, ko: !sub && fixed >= hp ? accuracy : 0 };
  if (!move.basePower || move.id === 'counter') return result;
  const physical = move.category === 'Physical';
  const hits = typeof move.multihit === 'number' ? move.multihit : 1;
  const rate = critRate(board, attacker, move);
  let expected = 0, chance = 0;
  for (const critical of [false, true]) {
    const p = critical ? rate : 1 - rate;
    if (!p) continue;
    const level = attacker.level * (critical ? 2 : 1);
    let atk = modified(attacker, physical ? 'atk' : 'spa', critical);
    let def = modified(defender, physical ? 'def' : 'spd', critical);
    if (!critical && defender.effects.has(physical ? 'reflect' : 'lightscreen')) def *= 2;
    if (atk >= 256 || def >= 256) {
      atk = Math.max(1, Math.floor(atk / 4) % 256);
      def = Math.max(1, Math.floor(def / 4) % 256);
    }
    if (physical && move.selfdestruct) def = Math.max(1, Math.floor(def / 2));
    const base = (Math.floor(level * 2 / 5) + 2) * move.basePower;
    let peak = 2 + Math.min(997, Math.floor(base * atk / def / 50));
    if (attacker.types.includes(move.type)) peak += Math.floor(peak / 2);
    for (const type of defender.types) peak = Math.floor(peak * 2 ** board.dex.getEffectiveness(move.type, type));
    for (let roll = 217; roll <= 255; roll++) {
      const points = (peak <= 1 ? peak : Math.floor(peak * roll / 255)) * hits;
      expected += p * points;
      if (!sub && points >= hp) chance += p;
    }
  }
  return { ...result, damage: expected / (39 * max), ko: accuracy * chance / 39 };
}
