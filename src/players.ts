import { Dex, PRNG } from '#showdown';
import type { ChoiceRequest, PokemonSwitchRequestData } from '#showdown/side';

export type Policy = 'random' | 'damage';

export interface PlayerView {
  readonly request: ChoiceRequest;
  readonly events: readonly string[];
}

interface Action {
  command: string;
  move?: string;
  tera?: string;
}

// Only enumerate choices offered to this player. A hidden trapping ability can
// still make an apparently valid switch unavailable and trigger a new request.
function actions(request: ChoiceRequest): Action[] {
  if (request.wait) return [];
  if (request.teamPreview) throw new Error('Unexpected team preview in Random Battle');
  const team = request.side.pokemon;
  const options: Action[] = [];
  if (request.forceSwitch) {
    if (!request.forceSwitch[0]) return [];
  } else {
    const active = request.active[0];
    for (const [index, move] of active.moves.entries()) {
      if (move.disabled || move.pp === 0) continue;
      // Struggle, recharge, and locked moves can omit PP and use slot 1.
      const command = `move ${index + 1}`;
      options.push({ command, move: move.id });
      if (active.canTerastallize) {
        options.push({ command: command + ' terastallize', move: move.id, tera: active.canTerastallize });
      }
    }
    if (active.trapped) return options;
  }

  const reviving = !!team[0].reviving;
  for (const [index, mon] of team.entries()) {
    const fainted = mon.condition.endsWith(' fnt');
    if (reviving ? fainted : !mon.active && !fainted) {
      options.push({ command: `switch ${index + 1}` });
    }
  }
  return options;
}

export function legalChoices(request: ChoiceRequest): string[] {
  return actions(request).map(action => action.command);
}

const dex = Dex.forGen(9);

function level(details: string): number {
  return Number(details.match(/, L(\d+)/)?.[1] ?? 100);
}

// Work backwards to the most recent opponent switch. Do not carry the
// previous opponent's Tera type over to a newly revealed Pokémon.
function opponent({ request, events }: PlayerView) {
  const slot = request.side.id === 'p1' ? 'p2a:' : 'p1a:';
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
function score(action: Action, user: PokemonSwitchRequestData, target: ReturnType<typeof opponent>): number {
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
  if (!('active' in request) || !request.active[0].maybeTrapped) return false;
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

export function chooseAction(policy: Policy, view: PlayerView, rng: PRNG): string {
  let options = actions(view.request);
  if (knownTrap(view)) options = options.filter(option => option.move);
  if (!options.length) throw new Error('No action available for this request');
  if (policy === 'random' || view.request.forceSwitch) return rng.sample(options).command;

  const target = opponent(view);
  const user = view.request.side.pokemon[0];
  let best: Action | undefined;
  let highest = 0;
  for (const option of options) {
    const damage = score(option, user, target);
    if (damage > highest) {
      best = option;
      highest = damage;
    }
  }
  return (best ?? rng.sample(options)).command;
}
