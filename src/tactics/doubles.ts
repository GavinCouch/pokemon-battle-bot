import { slotActions, type Action, type PlayerView } from '../players';
import { hit, speed, types } from './damage';
import { turnValue } from './order';
import { transform } from './forms';
import { probableMoves, type Board, type Mon } from './view';
import type { Option } from './rank';

const protect = new Set(['protect', 'banefulbunker', 'kingsshield', 'spikyshield',
  'burningbulwark', 'obstruct', 'silktrap', 'detect']);
const redirect = new Set(['followme', 'ragepowder']);
const control = new Set(['tailwind', 'trickroom', 'icywind', 'electroweb', 'bulldoze']);
interface Plan {
  user: Mon;
  action: Action;
  score: number;
  reason: string;
  damage: number[];
  prevent: number[];
  exposure: number[];
  collateral: boolean;
  shield: boolean;
  status: boolean;
}

function faster(board: Board, a: Mon, d: Mon) {
  const delta = speed(board, a, true) - speed(board, d, false);
  return board.field.has('trickroom') ? delta < 0 : delta > 0;
}

// A reusable estimate of the pressure each opponent can put on one partner.
// Keep ally damage and targeting separate until both orders are known.
function threats(board: Board, foes: (Mon | undefined)[]) {
  const cache = new Map<Mon, number[]>();
  return (us: Mon) => {
    if (!cache.has(us)) cache.set(us, foes.map(foe => {
      if (!foe?.hp || !us.hp) return 0;
      let worst = 0;
      for (const [id, weight] of probableMoves(board, foe)) {
        const x = hit(board, foe, us, id, false);
        const risk = x.accuracy * Math.min(us.hp, x.damage) + .46 * x.ko;
        worst = Math.max(worst, risk * (.68 + .32 * Math.sqrt(weight)));
      }
      return Math.max(.12, worst) * (foe.status === 'slp' ? .4 : 1);
    }));
    return cache.get(us)!;
  };
}

function assess(board: Board, view: PlayerView, foes: (Mon | undefined)[],
    pressure: (p: Mon) => number[], a: Action): Plan {
  const actor = board.us[a.slot];
  const user = a.into !== undefined ? board.us[a.into] : transform(board, actor, a.mechanic ?? '');
  const active = foes.filter((m): m is Mon => !!m?.hp);
  const x: Plan = { user, action: a, score: 0, reason: 'Wait', damage: [0, 0], prevent: [0, 0],
    exposure: pressure(user), collateral: false, shield: false, status: false };
  if (a.command === 'pass') return x;
  if (a.into !== undefined) {
    const forced = !!view.request.forceSwitch;
    const reviving = view.request.side.pokemon[a.slot].reviving;
    let offense = 0;
    for (const foe of active) {
      for (const id of user.moves) {
        const h = hit(board, user, foe, id, true);
        offense = Math.max(offense, Math.min(1, h.damage) * h.accuracy + (faster(board, user, foe) ? .21 : 0));
      }
    }
    const intimidate = user.ability === 'intimidate' ? .18 : 0;
    x.score = (forced ? .61 : .18) * offense + (forced ? .23 * user.hp : -.32 - .17 * board.switches) +
      intimidate + (reviving ? speed(board, user, true) / 550 : 0);
    x.reason = (reviving ? 'Revive ' : 'Bring in ') + user.species;
    return x;
  }

  const id = a.move!;
  const move = board.dex.moves.get(id);
  const slot = (a.target ?? 0) - 1;
  const ally = board.us[1 - a.slot];
  const spread = move.target === 'allAdjacentFoes' || move.target === 'allAdjacent';
  const multiple = spread && active.length + Number(move.target === 'allAdjacent' && !!ally.hp) > 1;
  x.reason = move.name + (slot < 0 ? '' : ' on ' + (foes[slot]?.species ?? 'the open slot'));
  if (a.mechanic === 'terastallize') x.score -= .17;
  if (a.mechanic?.startsWith('mega')) x.score += .13;
  if (slot >= 0 && !foes[slot]?.hp) return { ...x, score: -2 };
  if ((a.target ?? 0) < 0) {
    const d = board.us[-a.target! - 1];
    const healing = ['healpulse', 'pollenpuff', 'lifedew', 'floralhealing'].includes(id);
    const value = healing ? Math.min(.5, 1 - d.hp) : id === 'helpinghand' ? .04 :
      id === 'coaching' && d.stats.atk >= d.stats.spa ? .4 : id === 'decorate' ? .55 :
      id === 'instruct' && !!d.last ? .35 : -1.5;
    return { ...x, status: true, score: d.hp ? value : -2, reason: move.name + ' on ' + d.species };
  }

  const outsped = active.filter(foe => !faster(board, user, foe)).length;
  if (move.category === 'Status') {
    x.status = true;
    const foe = foes[slot] ?? active[0];
    if (!foe?.hp) return x;
    const h = hit(board, user, foe, id, true);
    if (protect.has(id) || id === 'wideguard' || id === 'quickguard') {
      x.shield = protect.has(id);
      x.score += protect.has(user.last) || user.last === id ? -1 :
        x.shield ? -.12 : id === 'wideguard' && active.some(m =>
          m.last && board.dex.moves.get(m.last).target?.startsWith('allAdjacent')) ? .56 : -.15;
    } else if (redirect.has(id)) {
      x.score += ally.hp && user.hp > .34 ? .07 : -.3;
    } else if (id === 'tailwind') {
      x.score += board.screens[board.me].tailwind || board.field.has('trickroom') ? -1 :
        .32 + .19 * outsped + .11 * active.filter(foe => !faster(board, ally, foe)).length;
    } else if (id === 'trickroom') {
      const slower = active.filter(foe => !faster(board, ally, foe)).length;
      x.score += (slower + outsped) / Math.max(1, active.length) * .78 - .71;
    } else if (['auroraveil', 'reflect', 'lightscreen'].includes(id)) {
      x.score += board.screens[board.me][id] ? -1 :
        id === 'auroraveil' ? (board.weather === 'snowscape' ? .87 : -1) : .5;
    } else if (move.status) {
      const available = !h.blocked && !foe.status && !foe.effects.has('substitute');
      const value = move.status === 'slp' ? .95 : move.status === 'brn' && foe.stats.atk > foe.stats.spa ? .58 : .32;
      x.score += available ? h.accuracy * value : -1;
      if (available && slot >= 0 && move.status === 'slp' && faster(board, user, foe)) x.prevent[slot] = h.accuracy;
    } else if (id === 'encore' || id === 'taunt') {
      x.score += !h.blocked && foe.last && board.dex.moves.get(foe.last).category === 'Status' ? .56 : -.13;
    } else if (move.heal) {
      x.score += Math.min(.5, 1 - user.hp) * .91;
    } else if (move.boosts && move.target === 'self') {
      const boost = move.boosts;
      x.score += .22 * Math.max(0, boost.atk ?? 0, boost.spa ?? 0) + .15 * (boost.spe ?? 0) -
        (user.last === id ? .42 : 0);
    } else x.score -= .03;
    return x;
  }
  x.collateral = move.target === 'allAdjacent';
  for (const [i, foe] of foes.entries()) {
    if (!foe?.hp || (slot >= 0 && i !== slot)) continue;
    const h = hit(board, user, foe, id, true);
    if (h.blocked) continue;
    const dmg = h.damage * (multiple ? .75 : 1);
    const flinch = id === 'fakeout' && !['innerfocus', 'shielddust'].includes(foe.ability) &&
      !foe.effects.has('substitute');
    const before = h.priority > 0 || (h.priority === 0 && faster(board, user, foe));
    x.prevent[i] = flinch ? 1 : before && dmg >= foe.hp ? h.ko : 0;
    x.damage[i] = dmg * h.accuracy;
    if (flinch) x.score += .33;
    if (id === 'knockoff' && !foe.removed) x.score += .12;
    if (control.has(id) && !board.field.has('trickroom') && !faster(board, user, foe)) x.score += .16;
    if (before && x.damage[i] >= foe.hp) x.score += .12;
    if (h.priority < 0 || !before) x.score -= Math.min(.23, .15 * x.exposure[i]);
  }
  if (move.selfdestruct) x.score -= .88 * user.hp;
  if (move.flags?.recharge) x.score -= .39;
  return x;
}

function together(board: Board, foes: (Mon | undefined)[], a: Plan, b: Plan): number {
  let score = a.score + b.score;
  for (const [i, foe] of foes.entries()) {
    if (!foe?.hp) continue;
    const first = a.damage[i], second = b.damage[i];
    const damage = first * (b.action.move === 'helpinghand' ? 1.5 : 1) +
      second * (a.action.move === 'helpinghand' ? 1.5 : 1);
    score += Math.min(foe.hp, damage);
    if (damage >= foe.hp) score += .49;
    if (first > 0 && second > 0 && Math.max(first, second) >= foe.hp) score -= .19;
    const incoming = (1 - a.prevent[i]) * (1 - b.prevent[i]);
    let harm1 = a.shield ? 0 : a.exposure[i], harm2 = b.shield ? 0 : b.exposure[i];
    const powderImmune = types(foe).includes('Grass') || foe.ability === 'overcoat';
    const attracts = (x: Plan) => x.action.move === 'followme' || (x.action.move === 'ragepowder' && !powderImmune);
    if (attracts(a)) harm2 = harm1;
    if (attracts(b)) harm1 = harm2;
    score -= incoming * (.36 * (harm1 + harm2) + .21 * Math.max(harm1, harm2));
  }
  for (const [user, ally] of [[a, b], [b, a]]) {
    const move = user.action.move!;
    if (!move) continue;
    if (user.collateral && ally.user.hp && !ally.shield && ally.user.ability !== 'telepathy') {
      const danger = hit(board, user.user, ally.user, move, true);
      score -= danger.accuracy * Math.min(ally.user.hp, danger.damage * .75) + .4 * danger.ko;
    }
    if (move === 'helpinghand' && !ally.damage.some(d => d > 0)) score -= .9;
  }
  if (a.shield && b.shield) score -= .84;
  if (a.status && b.status && a.action.move === b.action.move && a.action.target === b.action.target) score -= .65;
  return score;
}

export function rankDoubles(view: PlayerView, legal: readonly string[], board: Board): Option[] {
  const foes = [board.active[board.foe + 'a'], board.active[board.foe + 'b']];
  const pressure = threats(board, foes);
  const project = view.request.forceSwitch ? undefined : turnValue(board, foes);
  const bySlot = [0, 1].map(slot => new Map(slotActions(view.request, slot).map(action =>
    [action.command, assess(board, view, foes, pressure, action)])));
  return legal.map(action => {
    const [left, right] = action.split(', ');
    const a = bySlot[0].get(left)!;
    const b = bySlot[1].get(right)!;
    const score = together(board, foes, a, b) + (project ? 1.15 * project(a, b) : 0);
    return { action, score, reason: a.reason + ' and ' + b.reason };
  }).sort((a, b) => b.score - a.score);
}
