import { Dex, PRNG } from '#showdown';
import { FORMAT } from './data';
import type { ChoiceRequest, PokemonSwitchRequestData } from '#showdown/side';

export type Policy = 'random' | 'damage';

export interface PlayerView {
  readonly request: ChoiceRequest;
  readonly events: readonly string[];
}

export interface Action {
  slot: number;
  target?: number;
  into?: number;
  mechanic?: string;
  command: string;
  move?: string;
  tera?: string;
}

// Target numbers in Showdown choices are relative to the acting side.
// In doubles, a positive position is a foe and a negative one is a teammate.
export function targets(type: string | undefined, slot: number): number[] {
  switch (type) {
  case 'normal': case 'any': return [1, 2, slot - 2];
  case 'adjacentAlly': return [slot - 2];
  case 'adjacentAllyOrSelf': return [-1, -2];
  case 'adjacentFoe': return [1, 2];
  default: return [0];
  }
}

export function slotActions(request: ChoiceRequest, slot: number,
  locations?: (type: string | undefined, slot: number) => number[]): Action[] {
  if (request.wait || request.teamPreview) return [];
  const team = request.side.pokemon;
  const width = (request.forceSwitch ?? request.active).length;
  const pass = { command: 'pass', slot };
  const options: Action[] = [];
  if (request.forceSwitch) {
    if (!request.forceSwitch[slot]) return [pass];
  } else {
    const active = request.active[slot];
    if (!active || team[slot].condition.endsWith(' fnt') || team[slot].commanding) return [pass];
    for (const [index, move] of active.moves.entries()) {
      // Struggle, recharge, and locked moves can omit PP and use slot 1.
      const add = (mechanic = '', type = move.target) => {
        for (const target of locations ? locations(type, slot) : width === 2 ? targets(type, slot) : [0]) {
          const location = target > 0 ? ' +' + target : target < 0 ? ' ' + target : '';
          const command = 'move ' + (index + 1) + location + (mechanic ? ' ' + mechanic : '');
          options.push({ command, slot, move: move.id, target, mechanic,
            tera: mechanic === 'terastallize' ? active.canTerastallize : undefined });
        }
      };
      const max = active.maxMoves?.maxMoves[index];
      if (max && !active.canDynamax) {
        if (!max.disabled && move.pp !== 0) add('', max.target);
        continue;
      }
      if (!move.disabled && move.pp !== 0) {
        add();
        if (active.canTerastallize) add('terastallize');
        if (active.canMegaEvo) add('mega');
        if (active.canMegaEvoX) add('megax');
        if (active.canMegaEvoY) add('megay');
        if (active.canUltraBurst) add('ultra');
      }
      const zMove = active.canZMove?.[index];
      if (zMove && move.pp !== 0) add('zmove', zMove.target);
      if (max && !max.disabled && move.pp !== 0) add('dynamax', max.target);
    }
    if (active.trapped) return options;
  }
  const reviving = !!team[slot]?.reviving;
  for (const [index, mon] of team.entries()) {
    const fainted = mon.condition.endsWith(' fnt');
    if (reviving ? fainted : index >= width && !mon.active && !fainted) {
      options.push({ command: 'switch ' + (index + 1), slot, into: index });
    }
  }
  if (!reviving && request.forceSwitch && options.length < request.forceSwitch.filter(Boolean).length) {
    options.push(pass);
  }
  return options;
}

function actions(request: ChoiceRequest): Action[][] {
  if (request.wait) return [];
  if (request.teamPreview) {
    // OU brings all six. Choose the lead and let Showdown keep reserve order.
    return request.side.pokemon.map((_, i) => [{ command: 'team ' + (i + 1), slot: i }]);
  }
  const first = slotActions(request, 0);
  const width = (request.forceSwitch ?? request.active).length;
  if (width === 1) return first.map(a => [a]);
  if (width !== 2) throw Error('Expected singles or doubles');
  const result: Action[][] = [];
  const second = slotActions(request, 1);
  const ability = (s: Action) => s.mechanic?.startsWith('mega') ? 'mega' : s.mechanic;
  for (const a of first) {
    for (const b of second) {
      if (a.into !== undefined && a.into === b.into) continue;
      if (a.mechanic && ability(a) === ability(b)) continue;
      if (request.forceSwitch && a.command === 'pass' && b.command === 'pass') continue;
      result.push([a, b]);
    }
  }
  return result;
}

function combine(action: Action[]) {
  return action.map(a => a.command).join(', ');
}

export function legalChoices(request: ChoiceRequest): string[] {
  return actions(request).map(combine);
}

type RulesDex = ReturnType<typeof Dex.forFormat>;

function level(details: string): number {
  return Number(details.match(/, L(\d+)/)?.[1] ?? 100);
}

// Work backwards to the most recent opponent switch. Do not carry the
// previous opponent's Tera type over to a newly revealed Pokémon.
function opponent({ request, events }: PlayerView, dex: RulesDex, pos = 'a') {
  const slot = (request.side.id === 'p1' ? 'p2' : 'p1') + pos + ':';
  let tera: string | undefined;
  let forme: string | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const [, event, who, details] = events[i].split('|');
    if (!who?.startsWith(slot)) continue;
    if (event === '-terastallize') tera ??= details;
    if (event === 'detailschange' || event === '-formechange') forme ??= details.split(',')[0];
    if (event === 'switch' || event === 'drag' || event === 'replace') {
      const species = dex.species.get(forme ?? details.split(',')[0]);
      tera ??= details.match(/, tera:([^,]+)/)?.[1];
      const types = tera && tera !== 'Stellar' ? [tera] : species.types;
      return { types, base: species.baseStats, level: level(details) };
    }
  }
  // A partial log might not yet identify the opponent.
  return { types: [], base: { def: 90, spd: 90 }, level: 85 };
}

// A one-hit damage heuristic for comparing attacks, not a full simulator.
// Ignore abilities, items, volatile boosts, and conditional power changes.
function score(action: Action, user: PokemonSwitchRequestData, target: ReturnType<typeof opponent>, dex: RulesDex): number {
  if (!action.move) return 0;
  const move = dex.moves.get(action.move);
  if (move.category === 'Status') return 0;
  const tera = action.tera || user.terastallized;
  const teraBlast = move.id === 'terablast' && !!tera;
  const type = teraBlast ? tera : move.type;
  if (!move.ignoreImmunity && !dex.getImmunity(type, target.types)) return 0;
  const accuracy = move.accuracy === true ? 1 : move.accuracy / 100;
  const attackerLevel = level(user.details);
  if (move.damage) return accuracy * (move.damage === 'level' ? attackerLevel : move.damage);
  if (!move.basePower) return 0;

  const physical = teraBlast ? user.stats.atk > user.stats.spa : move.category === 'Physical';
  const attack = physical ? user.stats.atk : user.stats.spa;
  // Estimate a neutral defense with standard Random Battle IVs and EVs.
  const base = physical ? target.base.def : target.base.spd;
  const defense = Math.floor((2 * base + 31 + 21) * target.level / 100) + 5;
  const damage = (2 * attackerLevel / 5 + 2) * move.basePower * attack / defense / 50 + 2;
  const original = dex.species.get(user.details.split(',')[0]).types.includes(type);
  const stab = 1 + (original ? 0.5 : 0) + (tera === type ? 0.5 : 0);
  const effectiveness = 2 ** dex.getEffectiveness(type, target.types);
  const hits = Array.isArray(move.multihit) ? 3 : move.multihit ?? 1;
  return damage * accuracy * stab * effectiveness * hits;
}

// Showdown can go back to "maybe trapped" on the next turn. Remember the
// private correction until the opposing active Pokémon or its ability changes.
export function knownTrap({ request, events }: PlayerView) {
  if (!('active' in request) || request.active.length !== 1 || !request.active[0]?.maybeTrapped) return false;
  const foe = request.side.id === 'p1' ? 'p2a:' : 'p1a:';
  for (let i = events.length - 1; i >= 0; i--) {
    const line = events[i];
    if (line.startsWith("|error|[Unavailable choice] Can't switch:")) return true;
    const [, type, who] = line.split('|');
    if (who?.startsWith(foe) && ['switch', 'drag', 'replace', '-ability', '-endability'].includes(type)) {
      return false;
    }
  }
  return false;
}

export function chooseAction(policy: Policy, view: PlayerView, rng: PRNG, format = FORMAT,
    allowed?: readonly string[]): string {
  let options = actions(view.request);
  if (allowed && view.request.forceSwitch) options = options.filter(row => allowed.includes(combine(row)));
  if (knownTrap(view)) options = options.filter(([option]) => option.move);
  if (!options.length) throw new Error('No action available for this request');
  if (policy === 'random' || view.request.forceSwitch || view.request.teamPreview) {
    return combine(rng.sample(options));
  }

  const dex = Dex.forFormat(format);
  const foes = [opponent(view, dex)];
  if (options[0].length === 2) foes.push(opponent(view, dex, 'b'));
  const scores = new Map<Action, number>();
  let best: Action[] | undefined;
  let highest = 0;
  for (const option of options) {
    let damage = 0;
    for (const part of option) {
      const user = view.request.side.pokemon[part.slot];
      if (!scores.has(part)) {
        const target = part.target ?? 0;
        const spread = part.move && dex.moves.get(part.move).target?.startsWith('allAdjacent');
        scores.set(part, target < 0 ? -1 : spread && foes.length === 2 ?
          .75 * (score(part, user, foes[0], dex) + score(part, user, foes[1], dex)) :
          score(part, user, foes[Math.max(0, target - 1)], dex));
      }
      damage += scores.get(part)!;
    }
    if (damage > highest) {
      best = option;
      highest = damage;
    }
  }
  return combine(best ?? rng.sample(options));
}
