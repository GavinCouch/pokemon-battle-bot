// Approximate the next doubles turn against the same candidate responses
// for every joint choice. Opponents only target the pre-decision board.
import { hit, moveType, speed, types, type Hit } from './damage';
import { probableMoves, type Board, type Mon } from './view';
import type { Action } from '../players';

interface Plan {
  user: Mon;
  action: Action;
  shield: boolean;
}
interface Order {
  slot: number;
  user: Mon;
  id: string;
  target: number;
  spread: boolean;
  adjacent: boolean;
  shield: boolean;
  priority: number;
  speed: number;
  through: boolean;
  lure: string;
  strikes: Map<Mon, Hit>;
}

function chanceToAct(mon: Mon) {
  if (mon.status === 'slp') return .33;
  if (mon.status === 'frz') return .2;
  if (mon.status === 'par') return .75;
  return 1;
}

function preventsPriority(p: Mon | undefined) {
  return !!p && ['armortail', 'dazzling', 'queenlymajesty'].includes(p.ability);
}

function flinch(mon: Mon) {
  return !['innerfocus', 'shielddust'].includes(mon.ability) &&
    mon.item !== 'covertcloak' && !mon.effects.has('substitute');
}

// The slot numbers are local to this evaluation. Ours are 0 and 1,
// theirs are 2 and 3. A switch already occupies its destination.
function prepare(board: Board, slot: number, user: Mon, id: string, target: number, shield = false): Order {
  const move = board.dex.moves.get(id);
  const adjacent = move.target === 'allAdjacent';
  const type = moveType(board, move, user);
  const lure = type === 'Water' ? 'stormdrain' : type === 'Electric' ? 'lightningrod' : '';
  return {
    slot, user, id, target, lure, spread: adjacent || move.target === 'allAdjacentFoes', adjacent, shield,
    priority: hit(board, user, user, id, slot < 2).priority,
    speed: speed(board, user, slot < 2),
    through: !!move.breaksProtect || user.ability === 'unseenfist' && !!move.flags.contact,
    strikes: new Map(),
  };
}

function strike(board: Board, order: Order, target: Mon) {
  let h = order.strikes.get(target);
  if (!h) {
    h = hit(board, order.user, target, order.id, order.slot < 2);
    order.strikes.set(target, h);
  }
  return h;
}

// Prefer the most immediately threatening attacks. Keep the alternatives
// and their original targets fixed when trying a switch, Tera or Protect.
function forecast(board: Board, slot: number, foe: Mon | undefined) {
  const entries: { order?: Order; weight: number }[] = [];
  if (foe?.hp) {
    for (const [id, weight] of probableMoves(board, foe)) {
      const move = board.dex.moves.get(id);
      if (move.category === 'Status') continue;
      const action = prepare(board, slot, foe, id, 0);
      const risks = [0, 1].map(i => {
        const mon = board.us[i];
        if (!mon.hp) return 0;
        const h = strike(board, action, mon);
        if (h.blocked) return 0;
        const control = id === 'fakeout' && flinch(mon) ? .48 : 0;
        const spread = action.spread && board.us[0].hp && board.us[1].hp;
        const damage = h.damage * (spread ? .75 : 1);
        return h.accuracy * (Math.min(mon.hp, damage) + control + (damage >= mon.hp ? .51 : 0));
      });
      if (action.spread) risks.splice(0, 2, risks[0] + risks[1]);
      for (const [target, risk] of risks.entries()) {
        if (risk > 0) entries.push({ order: { ...action, target },
          weight: Math.sqrt(weight) * Math.exp(3.6 * Math.min(2, risk)) });
      }
    }
  }
  entries.sort((a, b) => b.weight - a.weight);
  entries.length = Math.min(entries.length, 3);
  if (!entries.length) entries.push({ weight: 1 });
  const sum = entries.reduce((s, x) => s + x.weight, 0);
  for (const x of entries) x.weight /= sum;
  return entries;
}

function resolve(board: Board, team: (Mon | undefined)[], actions: Order[], foeWinsTies = false): number {
  const hp = team.map(p => p?.hp ?? 0);
  // HP is conditional on surviving earlier actions. The survival weight
  // prevents a second attacker getting full credit for the same knockout.
  const alive = hp.map(p => Number(p > 0));
  const available = team.map(p => p ? chanceToAct(p) : 0);
  const shield = [false, false, false, false];
  const multiplier = [1, 1, 1, 1];
  let wide = false, quick = false, redirect = -1, helping = -1, score = 0;
  const trick = board.field.has('trickroom');
  let done = 0;
  for (let n = 0; n < actions.length; n++) {
    let move: Order | undefined;
    // Speed can change mid-turn after Tailwind, Icy Wind or Electroweb.
    for (const x of actions) {
      if (done & (1 << x.slot) || !hp[x.slot] || !available[x.slot]) continue;
      if (!move || x.priority > move.priority) { move = x; continue; }
      if (x.priority !== move.priority) continue;
      const delta = (trick ? -1 : 1) * (x.speed * multiplier[x.slot] - move.speed * multiplier[move.slot]);
      if (delta > 0 || delta === 0 && foeWinsTies && x.slot >= 2 && move.slot < 2) move = x;
    }
    if (!move) break;
    const { slot, user, id } = move;
    done |= 1 << slot;
    const ours = slot < 2;
    if (move.shield && user.last !== id) { shield[slot] = true; continue; }
    if (id === 'wideguard') { wide = true; continue; }
    if (id === 'quickguard') { quick = true; continue; }
    if (id === 'tailwind' && ours && !board.screens[board.me].tailwind) {
      multiplier[0] *= 2;
      multiplier[1] *= 2;
      continue;
    }
    if (id === 'helpinghand') { helping = slot ^ 1; continue; }
    if (id === 'followme' || id === 'ragepowder') { redirect = slot; continue; }
    if (!ours && ((wide && move.spread) || (quick && move.priority > 0))) continue;
    const base = ours ? 2 : 0;
    if (move.priority > 0 && (preventsPriority(team[base]) && hp[base] ||
        preventsPriority(team[base + 1]) && hp[base + 1]) &&
        !['moldbreaker', 'teravolt', 'turboblaze'].includes(user.ability)) continue;
    let target = move.target;
    if (!move.spread && target < base) continue;
    if (!move.spread && !['stalwart', 'propellertail'].includes(user.ability) && id !== 'snipeshot') {
      if (!ours && redirect >= 0 && hp[redirect] &&
          (actions.some(x => x.slot === redirect && x.id === 'followme') ||
           (!types(user).includes('Grass') && user.ability !== 'overcoat' && user.item !== 'safetygoggles'))) {
        target = redirect;
      } else if (move.lure && !['moldbreaker', 'teravolt', 'turboblaze'].includes(user.ability) &&
          team.some((m, j) => hp[j] && j !== slot && m?.ability === move.lure)) {
        // A matching ability draws this single-target move and absorbs it.
        continue;
      }
    }
    if (!move.spread && !hp[target]) target ^= 1;
    const count = Number(!!hp[base]) + Number(!!hp[base + 1]) + Number(move.adjacent && !!hp[slot ^ 1]);
    const bonus = (move.spread && count > 1 ? .75 : 1) * (helping === slot ? 1.5 : 1);
    for (let i = base; i <= base + 1; i++) {
      const mon = team[i];
      if (!mon || !hp[i] || !move.spread && i !== target || shield[i] && !move.through) continue;
      const h = strike(board, move, mon);
      if (h.blocked) continue;
      const p = alive[slot] * available[slot] * h.accuracy;
      if (h.move.status === 'slp' && !mon.status || id === 'fakeout' && flinch(mon)) {
        available[i] *= 1 - p;
      }
      if (!h.damage) continue;
      if (id === 'icywind' || id === 'electroweb' || id === 'bulldoze') multiplier[i] *= 2 / 3;
      const damage = h.damage * bonus;
      const canEndure = hp[i] === 1 && (mon.item === 'focussash' || mon.ability === 'sturdy') && !h.move.multihit;
      const ko = canEndure ? 0 : Math.max(0, Math.min(1, .5 + (damage - hp[i]) / (.165 * damage)));
      score += (ours ? 1 : -1) * alive[i] * p * (Math.min(hp[i], damage) + .6 * ko);
      const retained = 1 - p * ko;
      alive[i] *= retained;
      const afterHit = Math.max(1 / mon.max, hp[i] - damage);
      hp[i] = alive[i] < .01 ? 0 : (hp[i] * (1 - p) + afterHit * p * (1 - ko)) / retained;
    }
  }
  return score;
}

export function turnValue(board: Board, foes: (Mon | undefined)[]) {
  const left = forecast(board, 2, foes[0]);
  const right = forecast(board, 3, foes[1]);
  const cache = new Map<Plan, Order | undefined>();
  function preparePlan(plan: Plan) {
    if (!cache.has(plan)) {
      const { slot, move, target = 0 } = plan.action;
      const loc = target > 0 ? 1 + target : -1;
      cache.set(plan, move && (target >= 0 || move === 'helpinghand') ?
        prepare(board, slot, plan.user, move, loc, plan.shield) : undefined);
    }
    return cache.get(plan);
  }
  return (a: Plan, b: Plan) => {
    const team = [a.user, b.user, ...foes];
    const first = preparePlan(a), second = preparePlan(b);
    let value = 0;
    for (const x of left) for (const y of right) {
      const orders = [first, second, x.order, y.order].filter((m): m is Order => !!m);
      const ties = orders.some(o => o.slot < 2 && orders.some(rival =>
        rival.slot >= 2 && rival.speed === o.speed && rival.priority === o.priority));
      const result = resolve(board, team, orders);
      value += x.weight * y.weight * (ties ? .5 * (result + resolve(board, team, orders, true)) : result);
    }
    return value;
  };
}
