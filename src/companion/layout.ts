// Tactical coverage for the other Showdown layouts. Use one player's
// request and the public field, never the ally's private team or choices.
import assert from 'node:assert/strict';
import { Dex, toID } from '#showdown';
import { slotActions, type Action } from '../players';
import type { Snapshot, SiteGame } from './website';
import type { Decision } from '../competitor';

export function layout(game: SiteGame) {
  const four = game === 'freeforall' || game === 'multi';
  const width = game === 'triples' ? 3 : game === 'doubles' ? 2 : 1;
  return { four, width, half: four ? 2 : width };
}

// Positive target numbers count from the far side's first slot. In
// triples the two lines face one another in reverse order. P3 and P4
// occupy the second position on their half in four-player games.
export function targetsFor(game: SiteGame, seat: SideID, type: string | undefined, slot: number) {
  const { half, four } = layout(game);
  if (half === 1 || !['normal', 'any', 'adjacentFoe', 'adjacentAlly', 'adjacentAllyOrSelf'].includes(type ?? '')) {
    return [0];
  }
  const source = four ? Number(seat[1]) > 2 ? -2 : -1 : -slot - 1;
  const result: number[] = [];
  for (let i = 1; i <= half; i++) {
    for (const dest of [i, -i]) {
      const self = dest === source;
      const adjacent = dest < 0 ? Math.abs(source - dest) === 1 : Math.abs(half + 1 - dest + source) <= 1;
      const foe = game === 'freeforall' ? !self : dest > 0;
      if (type === 'normal' ? adjacent :
          type === 'any' ? !self :
          type === 'adjacentFoe' ? adjacent && foe :
          type === 'adjacentAlly' ? adjacent && (!foe || game === 'freeforall') :
          self || (adjacent && !foe)) result.push(dest);
    }
  }
  return result;
}

type Rules = ReturnType<typeof Dex.forFormat>;
interface Visible { name: string; types: string[]; hp: number; }
function fraction(condition: string) {
  const [n, d] = condition.split(' ')[0].split('/').map(Number);
  return n ? Math.min(1, n / (d || 100)) : 0;
}

function field(s: Snapshot, dex: Rules) {
  const units = new Map<number, Visible>();
  const mine = Number(s.seat[1]) % 2;
  for (const line of s.events) {
    const [, event, ident = '', data, condition] = line.split('|');
    const p = /^p([1-4])([abc]): /.exec(ident);
    if (!p) continue;
    const n = Number(p[1]);
    const pos = layout(s.gameType).four ? (n > 2 ? 2 : 1) : p[2].charCodeAt(0) - 96;
    const index = n % 2 === mine ? -pos : pos;
    const target = units.get(index);
    if (['switch', 'drag', 'replace', 'detailschange', '-formechange'].includes(event) && data) {
      const species = dex.species.get(data.split(',')[0]);
      const hp = condition && /^\d/.test(condition) ? fraction(condition) : target?.hp ?? 1;
      units.set(index, { name: species.name, types: species.types, hp });
    } else if (event === 'faint') {
      units.delete(index);
    } else if (target && event === '-terastallize' && data !== 'Stellar') {
      target.types = [data];
    } else if (target && data && ['-damage', '-heal', '-sethp'].includes(event)) {
      target.hp = fraction(data);
    } else if (target && event === 'swap' && /^[0-2]$/.test(data)) {
      const dest = Math.sign(index) * (Number(data) + 1);
      const other = units.get(dest);
      units.set(dest, target);
      if (other) units.set(index, other);
      else units.delete(index);
    }
  }
  return units;
}

function teamOrder(s: Snapshot, dex: Rules): Decision[] {
  const { request: q } = s;
  assert(q.teamPreview);
  const count = q.maxChosenTeamSize ?? Math.min(layout(s.gameType).width, q.side.pokemon.length);
  const choices = q.side.pokemon.map((member, i) => {
    const moves = member.moves.map(m => dex.moves.get(m));
    const species = dex.species.get(member.details.split(',')[0]);
    const speed = member.stats?.spe || species.baseStats.spe;
    const score = speed + (moves.some(m => m.sideCondition) ? 105 : 0)
      + (toID(member.ability ?? member.baseAbility) === 'intimidate' ? 95 : 0)
      + (moves.some(m => m.target === 'allAdjacentFoes') ? 65 : 0);
    return { score, index: i + 1 };
  }).sort((a, b) => b.score - a.score);
  const digits = choices.slice(0, count).map(c => c.index);
  return [{ action: 'team ' + digits.join(q.side.pokemon.length >= 10 ? ',' : ''),
    reason: 'Open with speed, field control and attacks that can reach several opponents.' }];
}

export function widerChoices(s: Snapshot): Decision[] {
  const dex = Dex.forFormat(s.format);
  const q = s.request;
  if (q.wait) return [];
  if (q.teamPreview) return teamOrder(s, dex);
  const { width, four } = layout(s.gameType);
  const units = field(s, dex);
  const isFoe = (dest: number) => dest > 0 ||
    (s.gameType === 'freeforall' && dest !== (Number(s.seat[1]) > 2 ? -2 : -1));
  const targets = (type: string | undefined, slot: number) => targetsFor(s.gameType, s.seat, type, slot);
  const team = q.side.pokemon;
  const rank = (a: Action) => {
    if (a.command === 'pass') return 0;
    if (a.into !== undefined) {
      const member = team[a.into];
      const hp = fraction(member.condition);
      const types = dex.species.get(member.details.split(',')[0]).types;
      let pressure = 0;
      for (const [index, foe] of units) if (isFoe(index) && foe.hp) {
        for (const type of foe.types) {
          if (dex.getImmunity(type, types)) pressure = Math.max(pressure, 2 ** dex.getEffectiveness(type, types));
        }
      }
      return (q.forceSwitch ? 70 : -18) + 10 * hp - 6 * pressure;
    }
    if (q.forceSwitch || !a.move) return -100;
    const user = team[a.slot];
    const source = four ? (Number(s.seat[1]) > 2 ? -2 : -1) : -a.slot - 1;
    const species = dex.species.get(user.details.split(',')[0]);
    const move = dex.moves.get(a.move);
    const target = a.target ? units.get(a.target) : undefined;
    if (a.target && !target?.hp) return -90;
    if (move.category === 'Status') {
      if (move.heal && fraction(user.condition) < 0.4) return 73;
      if (move.status && target && a.target && isFoe(a.target)) return 32;
      if (move.sideCondition && !s.events.some(e => e.includes('|' + user.ident.replace(': ', 'a: ') + '|' + move.name + '|'))) return 24;
      return 4;
    }
    const atk = move.category === 'Physical' ? 'atk' : 'spa';
    const def = move.category === 'Physical' ? 'def' : 'spd';
    const accuracy = typeof move.accuracy === 'number' ? move.accuracy / 100 : 1;
    const tera = user.terastallized || a.tera;
    const stab = (species.types.includes(move.type) ? 0.5 : 0) + (tera === move.type ? 0.5 : 0);
    const power = (move.basePower || (move.damage ? 62 : 40)) *
      (Array.isArray(move.multihit) ? 3 : Number(move.multihit) || 1);
    const spread = ['all', 'allAdjacent', 'allAdjacentFoes'].includes(move.target);
    let score = 0, hit = 0;
    for (const [index, enemy] of units) {
      if (index === source || !enemy.hp || (a.target && index !== a.target)) continue;
      const hostile = isFoe(index);
      if (!hostile && !a.target && !['allAdjacent', 'all'].includes(move.target)) continue;
      if (spread && move.target !== 'all' && !targets('normal', a.slot).includes(index)) continue;
      if (!move.ignoreImmunity && !dex.getImmunity(move.type, enemy.types)) continue;
      const value = 2 ** dex.getEffectiveness(move.type, enemy.types) * power * accuracy * (1 + stab) *
        (user.stats?.[atk] || species.baseStats[atk]) / (40 + dex.species.get(enemy.name).baseStats[def] * 2);
      const gain = Math.min(230 * enemy.hp, value) + (value >= 150 * enemy.hp ? 32 : 0);
      score += hostile ? gain : -1.2 * gain;
      hit++;
    }
    if (hit > 1) score *= spread ? 0.75 : 1 / hit;
    if (a.mechanic === 'terastallize') score -= 28;
    if (a.mechanic?.startsWith('mega')) score += 12;
    if (a.mechanic === 'dynamax' || a.mechanic === 'zmove') score += 15;
    return score + move.priority * 2;
  };

  // Limit the number of partial combinations on 24-move custom teams.
  // Keep switch destinations unique and use each mechanic at most once.
  type Plan = { parts: Action[]; score: number };
  let plans: Plan[] = [{ parts: [], score: 0 }];
  const key = (a: Action) => a.mechanic?.startsWith('mega') ? 'mega' : a.mechanic;
  for (let slot = 0; slot < width; slot++) {
    const choices = slotActions(q, slot, targets).map(action => ({ action, score: rank(action) }));
    const next: Plan[] = [];
    for (const plan of plans) {
      for (const { action, score } of choices) {
        if (action.into !== undefined && plan.parts.some(a => a.into === action.into)) continue;
        if (action.mechanic && plan.parts.some(a => key(a) === key(action))) continue;
        if (action.command === 'pass' && q.forceSwitch?.[slot] &&
          choices.some(c => c.action.into !== undefined && !plan.parts.some(a => a.into === c.action.into))) continue;
        next.push({ parts: [...plan.parts, action], score: plan.score + score });
      }
    }
    plans = next.sort((a, b) => b.score - a.score).slice(0, 48);
  }
  return plans.filter(p => p.parts.some(a => a.command !== 'pass')).map(p => ({
    action: p.parts.map(a => a.command).join(', '),
    reason: q.forceSwitch ? 'Compare available replacements against the visible field.' :
      'Compare move power, typing and legal targets across the visible field.',
  }));
}
