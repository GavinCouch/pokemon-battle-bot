import { hit, grounded, speed, stat, types, type Hit } from './damage';
import { observe, probableMoves, type Board, type Mon } from './view';
import { knownTrap, type PlayerView } from '../players';
import type { Offer } from '../battle';
import { rankDoubles } from './doubles';
import { selectLead } from './lead';
import { transform } from './forms';
import { FORMAT } from '../data';

interface Threat { id: string; weight: number; attack: Hit }
export interface Option { action: string; score: number; reason: string }

const common: Record<string, [string, string]> = {
  Normal: ['bodyslam', 'hypervoice'], Fire: ['flareblitz', 'flamethrower'],
  Water: ['liquidation', 'surf'], Electric: ['wildcharge', 'thunderbolt'],
  Grass: ['seedbomb', 'energyball'], Ice: ['icepunch', 'icebeam'],
  Fighting: ['closecombat', 'aurasphere'], Poison: ['poisonjab', 'sludgebomb'],
  Ground: ['earthquake', 'earthpower'], Flying: ['bravebird', 'airslash'],
  Psychic: ['zenheadbutt', 'psychic'], Bug: ['leechlife', 'bugbuzz'],
  Rock: ['stoneedge', 'powergem'], Ghost: ['shadowclaw', 'shadowball'],
  Dragon: ['dragonclaw', 'dragonpulse'], Dark: ['crunch', 'darkpulse'],
  Steel: ['ironhead', 'flashcannon'], Fairy: ['playrough', 'moonblast'],
};

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const attacks = (x: Hit) => !x.blocked && x.move.category !== 'Status';
const expected = (x: Hit, target: Mon) => x.accuracy * Math.min(x.damage, target.hp);
const physical = (x: Mon) => stat(x, 'atk') > stat(x, 'spa');
const percent = (x: number) => Math.round(x * 100) + '%';

function forecast(board: Board, enemy: Mon, target: Mon): Threat[] {
  const moves = probableMoves(board, enemy);
  if ((board.format !== FORMAT && board.dex.gen > 2 && enemy.moves.length < 4) || !moves.size) {
    for (const type of enemy.types) {
      const id = common[type]?.[physical(enemy) ? 0 : 1];
      if (id && !moves.has(id) && board.dex.moves.get(id).gen <= board.dex.gen) moves.set(id, .6);
    }
  }
  const results: Threat[] = [];
  let total = 0;
  for (const [id, confidence] of moves) {
    const attack = hit(board, enemy, target, id, false);
    if (attack.blocked) continue;
    let desirability = expected(attack, target) + .45 * attack.ko + .1 * Math.min(1, attack.damage);
    if (attack.priority > 0 && attack.ko) desirability += .15;
    if (!attacks(attack)) desirability = .19;
    if (id === 'fakeout') desirability += .35;
    if (id === 'suckerpunch') desirability *= .8;
    const weight = confidence * Math.exp(6 * desirability);
    total += weight;
    results.push({ id, weight, attack });
  }
  for (const t of results) t.weight /= total;
  return results;
}

function first(board: Board, us: Mon, them: Mon, priority: number, theirs: number) {
  if (priority !== theirs) return priority > theirs ? 1 : 0;
  const diff = speed(board, us, true) - speed(board, them, false);
  if (!diff) return .5;
  return (diff > 0) !== board.field.has('trickroom') ? 1 : 0;
}

function entry(board: Board, mon: Mon) {
  if (mon.item === 'heavydutyboots' || mon.ability === 'magicguard') return 0;
  const h = board.screens[board.me];
  let n = h.stealthrock ? .125 * 2 ** board.dex.getEffectiveness('Rock', types(mon)) : 0;
  if (grounded(mon) && h.spikes) n += [0, .125, 1 / 6, .25][Math.min(3, h.spikes)];
  return n;
}

function boosts(mon: Mon) {
  return (mon.boosts[physical(mon) ? 'atk' : 'spa'] ?? 0) * .19 +
    (mon.boosts.spe ?? 0) * .13 + ((mon.boosts.def ?? 0) + (mon.boosts.spd ?? 0)) * .07;
}

function strongest(board: Board, a: Mon, d: Mon, ours: boolean, moves: string[]) {
  let n = 0;
  for (const id of moves) {
    const x = hit(board, a, d, id, ours);
    n = Math.max(n, x.accuracy * Math.min(1, x.damage) + .27 * x.ko);
  }
  return n;
}

// Teammates that can outspeed and knock out several remaining threats are
// valuable to preserve. A sole answer is worth more than a redundant one.
export function endgame(board: Board): Map<Mon, number> {
  const living = board.us.filter(m => m.hp);
  const values = new Map(living.map(m => [m, 0]));
  for (const foe of board.them.filter(m => m.hp)) {
    const answers = living.filter(m =>
      (speed(board, m, true) >= speed(board, foe, false) ||
        m.moves.some(id => board.dex.moves.get(id).priority > 0 && hit(board, m, foe, id, true).ko > .5)) &&
      strongest(board, m, foe, true, m.moves) >= Math.min(.68, foe.hp));
    for (const answer of answers) values.set(answer, values.get(answer)! + .17 / answers.length);
  }
  return values;
}

function switchScore(board: Board, ally: Mon, foe: Mon, incoming: Threat[], forced: boolean,
    preserve: number, reviving: boolean): Option {
  const hazard = entry(board, ally);
  const hp = (reviving ? .5 : ally.hp) - hazard;
  if (hp <= 0) return { action: '', score: -5, reason: 'Would faint on entry' };
  const user = { ...ally, hp };
  if (board.dex.gen === 1 && user.status === 'frz') {
    return { action: '', score: forced ? -3 : -2, reason: 'Frozen teammate cannot act on its own' };
  }
  const offense = strongest(board, user, foe, true, user.moves);
  if (reviving) return { action: '', score: offense + speed(board, user, true) / 500, reason: 'Revive an attacker' };
  let cost = 0;
  let before = 0;
  let retaliation = 0;
  const options = incoming.length ? incoming : forecast(board, foe, user);
  for (const { id, weight } of options) {
    const attack = hit(board, foe, user, id, false);
    let loss = attack.accuracy * Math.min(1, attack.damage);
    if (user.ability === 'intimidate' && attack.move.category === 'Physical') loss *= .72;
    if (attack.move.status && !user.status) loss += .13;
    cost += weight * (loss + .48 * attack.ko);
    before += weight * first(board, user, foe, 0, attack.priority);
    retaliation = Math.max(retaliation, loss);
  }
  const faster = options.length ? before : first(board, user, foe, 0, 0);
  const matchup = .66 * offense + .24 * faster - (.65 - .36 * faster) * retaliation;
  const survive = clamp((hp - cost) * 2);
  const value = forced ?
    matchup + .28 * hp - hazard - .4 * cost * (1 - faster) - preserve * cost :
    .43 * matchup + .16 * survive - (1.1 + preserve) * cost - hazard - .29 -
      board.switches * .32 - Math.max(-.18, boosts(board.us[0]));
  const reason = 'Bring in ' + user.species + (forced ? ' for the matchup' : ' to absorb the predicted attack') +
    (hazard ? ' after ' + percent(hazard) + ' entry damage' : '');
  return { action: '', score: value, reason };
}

const hazards: Record<string, number> = { stealthrock: .57, stickyweb: .53, spikes: .4, toxicspikes: .39 };
const sleep = ['spore', 'sleeppowder', 'hypnosis', 'lovelykiss', 'sing'];

function utility(board: Board, a: Mon, d: Mon, x: Hit, incoming: number, fast: number) {
  const m = x.move, id = m.id;
  const own = board.screens[board.me], theirs = board.screens[board.foe];
  const left = Math.max(1, 6 - board.them.filter(mon => !mon.hp).length);
  const behind = Math.max(0, boosts(d));
  const bad = d.status || d.effects.has('substitute') || (board.terrain === 'mistyterrain' && grounded(d));
  if (hazards[id]) {
    const limit = id === 'spikes' ? 3 : id === 'toxicspikes' ? 2 : 1;
    if (theirs[id] >= limit || left <= 1) return -1;
    return hazards[id] * (left - 1) / 5 - (theirs[id] ?? 0) * .14;
  }
  if (id === 'defog' || id === 'tidyup') {
    const count = (h: Record<string, number>) => Object.keys(hazards).reduce((n, k) => n + (h[k] || 0), 0);
    return .34 * (count(own) - count(theirs)) + (id === 'tidyup' ? .37 : 0);
  }
  if (['reflect', 'lightscreen', 'auroraveil', 'tailwind'].includes(id)) {
    if (board.dex.gen === 1 && a.effects.has(id)) return -1;
    if (own[id] || (id === 'auroraveil' && !['snowscape', 'hail'].includes(board.weather))) return -1;
    return id === 'auroraveil' ? .68 : id === 'tailwind' ? .18 :
      physical(d) === (id === 'reflect') ? .51 : .31;
  }
  if (['recover', 'roost', 'shoreup', 'slackoff', 'milkdrink', 'softboiled', 'strengthsap',
    'synthesis', 'morningsun', 'moonlight', 'rest', 'wish', 'healorder'].includes(id)) {
    const room = 1 - a.hp + (1 - fast) * incoming;
    if (room < .19 || (id === 'wish' && a.last === 'wish')) return -.3;
    const gain = Math.min(room, id === 'rest' || id === 'strengthsap' ? 1 : .5);
    let score = 1.12 * gain + (a.hp < .46 ? .1 : 0);
    if (id === 'rest' && a.item !== 'chestoberry' && !a.moves.includes('sleeptalk')) score -= .54;
    if (id === 'strengthsap' && physical(d)) score += .24;
    if (id === 'wish') score *= .73;
    if (a.last === id) score -= .33;
    if (incoming >= gain - .06) score *= .65;
    if (['tox', 'psn'].includes(a.status) && id !== 'rest') score *= .5;
    return score;
  }
  if (id === 'trickroom') return !board.field.has(id) && !fast && speed(board, a, true) < 150 ? .61 : -.1;
  if (m.status || sleep.includes(id) || ['yawn', 'nuzzle', 'glare'].includes(id)) {
    if (bad || ['purifyingsalt', 'goodasgold'].includes(d.ability)) return -1;
    if (sleep.includes(id) || id === 'yawn') {
      if (board.them.some(mon => mon.status === 'slp') || d.effects.has('yawn') ||
          (board.terrain === 'electricterrain' && grounded(d)) ||
          ['insomnia', 'vitalspirit', 'sweetveil'].includes(d.ability)) return -1;
      return id === 'yawn' ? .38 : .87;
    }
    if (m.status === 'par') {
      if ((board.dex.gen >= 6 && types(d).includes('Electric')) || (id === 'thunderwave' && types(d).includes('Ground'))) return -1;
      return .33 + (1 - fast) * .24 + behind;
    }
    if (m.status === 'brn') {
      if (types(d).includes('Fire') || d.ability === 'guts') return -1;
      return physical(d) ? .68 : .2;
    }
    if (['tox', 'psn'].includes(m.status ?? '')) {
      if (types(d).some(t => ['Poison', 'Steel'].includes(t)) || d.ability === 'poisonheal') return -1;
      return d.hp * .51;
    }
  }
  if (id === 'leechseed') return types(d).includes('Grass') || d.effects.has('leechseed') ? -1 : .49;
  if (id === 'trick' || id === 'switcheroo') return a.item.startsWith('choice') && !d.last ? .25 : -.22;
  if (id === 'sleeptalk') return a.status === 'slp' ? 1.5 : -1;
  if (id === 'destinybond') return a.last !== id && fast && incoming >= a.hp ? .85 : -.1;
  if (['protect', 'banefulbunker', 'kingsshield', 'silktrap', 'spikyshield', 'burningbulwark'].includes(id)) {
    if (a.last === id) return -.7;
    if (a.last === 'wish' || a.ability === 'speedboost' && !fast) return .78;
    if (d.status === 'tox' || d.effects.has('leechseed') || d.effects.has('saltcure')) return .38;
    return .03;
  }
  if (['haze', 'roar', 'whirlwind'].includes(id)) return 1.35 * behind + (theirs.stealthrock ? .13 : 0);
  if (id === 'substitute') return a.hp > .32 && incoming < .23 && !a.effects.has('substitute') ? .39 : -.3;
  if (id === 'taunt' || id === 'encore') {
    if (d.effects.has(id) || !d.last || board.dex.moves.get(d.last).category !== 'Status') return -.1;
    return id === 'encore' && fast ? .8 : .38;
  }
  if (id === 'bellydrum') return a.hp > .65 && incoming < .42 && (a.boosts.atk || 0) <= 0 ? .86 : -1;
  if (m.selfSwitch) return Math.max(.12, .45 - incoming * .48);
  if (m.boosts && m.target === 'self') {
    const b = m.boosts;
    const offense = Math.max(b.atk ?? 0, b.spa ?? 0, a.moves.includes('bodypress') ? b.def ?? 0 : 0);
    const defense = physical(d) ? b.def ?? 0 : b.spd ?? 0;
    if (boosts(a) >= .81 || d.ability === 'unaware') return -.5;
    const freedom = clamp((a.hp - incoming) * 1.4);
    return (.34 * offense + .16 * defense + (fast ? .1 : .23) * (b.spe ?? 0)) *
      (.35 + freedom) - Math.max(0, boosts(a)) * .4 - (a.last === id ? .17 : 0);
  }
  return -.02;
}

function attackBonus(board: Board, a: Mon, d: Mon, x: Hit, fast: number) {
  const m = x.move, id = m.id;
  let value = 0;
  if (m.drain) value += Math.min(1 - a.hp, expected(x, d) * d.max / a.max * m.drain[0] / m.drain[1]) * .9;
  if (m.recoil && a.ability !== 'rockhead' && a.ability !== 'magicguard') {
    value -= Math.min(a.hp, expected(x, d) * d.max / a.max * m.recoil[0] / m.recoil[1]) * .72;
  }
  if (m.selfdestruct) value -= a.hp + .17;
  if (m.flags.recharge) value -= .36 * (board.dex.gen === 1 ? Math.max(0, x.accuracy - x.ko) : 1);
  if (a.item.startsWith('choice') && (!m.selfSwitch || board.us.filter(v => v.hp).length === 1)) {
    // Avoid locking our last Pokémon into an attack that can barely hurt the bench.
    value += Math.min(.16, (m.basePower || 0) * .001) - (m.self?.boosts ? .06 : 0);
  }
  if (id === 'fakeout' && a.item.startsWith('choice')) value -= .4;
  if (id === 'suckerpunch' && a.last === id && d.last && board.dex.moves.get(d.last).category === 'Status') value -= .48;
  if (id === 'fakeout' && !['innerfocus', 'shielddust'].includes(d.ability) && !d.effects.has('substitute')) value += .62;
  if (id === 'knockoff' && !d.removed) value += .18 * (1 - x.ko);
  if (id === 'saltcure' && !d.effects.has('saltcure')) value += .36;
  if (id === 'rapidspin' || id === 'mortalspin') {
    const h = board.screens[board.me];
    if (h.stealthrock || h.spikes || h.stickyweb || h.toxicspikes) value += .48;
  }
  if (id === 'stoneaxe' && !board.screens[board.foe].stealthrock) value += .45;
  if (id === 'ceaselessedge' && !(board.screens[board.foe].spikes >= 3)) value += .3;
  if (id === 'suckerpunch' && d.last && board.dex.moves.get(d.last).category === 'Status') value -= .18;
  if (m.selfSwitch && board.us.filter(v => v.hp).length > 1) value += fast ? .08 : .14;
  for (const s of m.secondaries ?? []) {
    const p = (s.chance ?? 100) / 100;
    if (s.status && !d.status) value += p * .3 * (1 - x.ko);
    if (s.volatileStatus === 'flinch' && fast) value += p * .29;
    if (s.self?.boosts) value += p * .15;
  }
  if (m.self?.boosts && a.ability === 'contrary') value += .33;
  return value;
}

function moveScore(board: Board, our: Mon, foe: Mon, x: Hit, threats: Threat[], reserve: number) {
  if (x.blocked) return { score: -4, reason: 'Blocked by the matchup' };
  const status = x.move.category === 'Status';
  let harm = 0, knockedOut = 0, interrupted = 0, fast = 0, incoming = 0;
  for (const { attack, weight } of threats) {
    const before = first(board, our, foe, x.priority, attack.priority);
    const firstKO = (1 - before) * attack.ko;
    const prevents = x.move.id === 'fakeout' && !['innerfocus', 'shielddust'].includes(foe.ability) ? x.accuracy :
      x.move.status === 'slp' && !foe.status ? x.accuracy : x.ko;
    const risk = board.dex.gen === 1 && ['slp', 'frz'].includes(foe.status) ? 0 :
      (1 - before * prevents) * (foe.status === 'slp' && attack.move.id !== 'sleeptalk' ? .4 : 1);
    fast += weight * before;
    incoming += weight * expected(attack, our);
    harm += weight * risk * expected(attack, our);
    knockedOut += weight * risk * attack.ko;
    interrupted += weight * firstKO;
  }
  if (!threats.length) fast = first(board, our, foe, x.priority, 0);
  const gain = status ? x.accuracy * utility(board, our, foe, x, incoming, fast) :
    expected(x, foe) + x.ko * (.52 + Math.max(0, boosts(foe))) + attackBonus(board, our, foe, x, fast);
  let score = gain * (1 - interrupted) - .8 * harm - (.39 + reserve) * knockedOut;
  if (x.move.id === 'sleeptalk' && our.status === 'slp') score += 1;
  if (our.status === 'slp' && x.move.id !== 'sleeptalk') score -= .42;
  if (board.dex.gen === 1) {
    if (our.status === 'frz') return { score: -3.9, reason: 'Frozen with no automatic thaw' };
    if (foe.status === 'frz' && x.move.type === 'Fire' && !status) score -= .65 * (1 - x.ko);
  }
  if (our.effects.has('leechseed') || our.effects.has('saltcure')) score -= .22;
  if (our.effects.has('perish1')) score -= 1.3;
  if (x.move.id === 'struggle') score -= .15;
  const reason = x.ko >= .82 ? 'Likely knockout with ' + x.move.name :
    status ? x.move.name + ' improves the position' :
    x.move.name + ' threatens about ' + percent(Math.min(1, x.damage)) + ' HP on a hit';
  return { score, reason };
}

export function rank(view: PlayerView, legal: readonly string[], board: Board): Option[] {
  if (view.request.teamPreview) return selectLead(board, legal);
  if (board.doubles || board.format.includes('doubles')) return rankDoubles(view, legal, board);
  const foe = board.active[board.foe + 'a'];
  const original = board.us[0];
  const forced = !!view.request.forceSwitch;
  const reviving = !!view.request.side.pokemon[0].reviving;
  const trapped = knownTrap(view);
  const incoming = foe?.hp ? forecast(board, foe, original) : [];
  const values = endgame(board);
  const variants = new Map<string, { user: Mon; threats: Threat[] }>();
  const living = board.us.filter(m => m.hp).length;
  const ranking: Option[] = [];
  for (const action of legal) {
    const [kind, slot, mechanic] = action.split(' ');
    const index = Number(slot) - 1;
    if (kind === 'switch') {
      if (trapped && !forced) continue;
      const ally = board.us[index];
      if (!foe?.hp) {
        ranking.push({ action, score: ally.hp - entry(board, ally) + stat(ally, 'spe') / 500,
          reason: 'Send out a healthy, fast teammate' });
        continue;
      }
      const result = switchScore(board, ally, foe, incoming, forced, values.get(ally) ?? 0, reviving);
      ranking.push({ ...result, action });
    } else if (kind === 'move' && foe && 'active' in view.request) {
      const active = view.request.active[0];
      const id = active.moves[index].id;
      const mode = mechanic || (active.maxMoves && !active.canDynamax ? 'dynamax' : '');
      if (!variants.has(mode)) {
        const user = transform(board, original, mode);
        const threats = user === original ? incoming :
          incoming.map(t => ({ ...t, attack: hit(board, foe!, user, t.id, false) }));
        variants.set(mode, { user, threats });
      }
      const { user: us, threats } = variants.get(mode)!;
      const attack = hit(board, us, foe, id, true, mode);
      const result = moveScore(board, us, foe, attack, threats, values.get(original) ?? 0);
      if (mechanic === 'terastallize') {
        result.score -= Math.min(.31, .06 * (living - 1)) + .015;
        result.reason += ' after Terastallizing into ' + us.tera;
      } else if (mechanic?.startsWith('mega') || mechanic === 'ultra') {
        const competitors = board.us.filter(m => m.hp && board.dex.items.get(m.item).megaStone).length;
        result.score += competitors <= 1 ? .14 : .035;
        result.reason += ' as ' + us.species;
      } else if (mechanic === 'dynamax') {
        result.score += (original.hp - .6) * .18 - .027 * (living - 1);
        if (attack.move.category === 'Status') result.score -= .8;
        result.reason += ' after Dynamaxing';
      } else if (mechanic === 'zmove') {
        result.score -= .04;
        result.reason += ' using a Z-Move';
      }
      ranking.push({ ...result, action });
    }
  }
  return ranking.sort((a, b) => b.score - a.score);
}

export function tactical(offer: Offer, format = FORMAT): Option {
  const result = rank(offer.view, offer.legal, observe(offer.view, format))[0];
  if (!result || !Number.isFinite(result.score)) throw Error('Failed to evaluate legal choices');
  return result;
}
