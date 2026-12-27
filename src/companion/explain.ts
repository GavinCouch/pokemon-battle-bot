// Descriptive comparisons for one seat. This module consumes only the
// sanitized alternatives and the user's request, after the search ends.
import { Dex } from '#showdown';
import type { Offer } from '../battle';
import type { Strength } from './engine';
import { type advice, modeledExplanation } from './advice';

type Choice = NonNullable<ReturnType<typeof advice>['alternatives']>[number] & {label:string};
const tera = ' terastallize';
const pct = (n:number) => Math.round(n * 100) + '%';
const rate = (n:number, total:number) => {
  if (n > 0 && n * 100 < total) return '<1%';
  if (n < total && n * 100 > total * 99) return '>99%';
  return pct(n / total);
};

function plan(offer: Offer, action: string, last: boolean) {
  const { request } = offer.view;
  if (last) {
    return 'Only one of your Pokémon is still standing.';
  }
  if (action.endsWith(tera)) return 'This spends your Tera.';
  if (action.startsWith('switch ')) return 'active' in request ? 'The incoming Pokémon may have to take the hit.' : undefined;
  const index = /^move ([1-4])$/.exec(action);
  if (!index || !('active' in request)) return;
  const base = request.active[0]?.moves[Number(index[1])-1];
  if (!base) return;
  const move = Dex.moves.get(base.id);
  if (!move.exists) return;
  if (move.selfSwitch === true) return 'This can bring in a teammate after the move.';
  if (move.priority > 0 && move.category !== 'Status') return 'Priority can let this hit before a faster foe.';
  if (move.heal && move.target === 'self') return 'Recovery can keep this Pokémon available for later.';
  if (move.sideCondition && move.target === 'foeSide' &&
      ['spikes','stealthrock','stickyweb','toxicspikes'].includes(move.id)) {
    return 'This sets an entry hazard to punish later switches.';
  }
  if (move.target === 'self' && move.boosts && Object.values(move.boosts).some(n => n > 0)) {
    return 'A stat boost can put pressure on later turns.';
  }
  if (move.id === 'rapidspin' || move.id === 'mortalspin') return 'A successful hit can clear hazards from your side.';
}

// Restrict the hint to the Gen 9 type chart. Skip variable-type, fixed
// damage and exceptional effectiveness moves. Only say what typing implies.
export function switchMatch(offer: Offer, action:string, moves:{name:string}[] = []) {
  const slot = /^switch ([1-6])$/.exec(action);
  if (!slot || !('active' in offer.view.request)) return;
  const member = offer.view.request.side.pokemon[Number(slot[1])-1];
  if (!member || member.active || member.reviving) return;
  const species = Dex.species.get(member.details.split(',')[0]);
  if (!species.exists) return;
  const types = member.terastallized && member.terastallized !== 'Stellar' ? [member.terastallized] : species.types;
  if (types.some(t => !Dex.types.isName(t))) return;
  for (const { name } of moves) {
    const move = Dex.moves.get(name);
    if (!move.exists || move.name !== name || move.category === 'Status' || !move.basePower || move.damage ||
        move.ignoreImmunity || ['freezedry','flyingpress','terablast','revelationdance','weatherball',
          'terrainpulse','ivycudgel','thousandarrows','judgment','ragingbull','multiattack','aurawheel',
          'terastarstorm','technoblast','naturalgift','hiddenpower'].includes(move.id)) continue;
    const multiplier = Dex.getImmunity(move.type,types) ? 2 ** Dex.getEffectiveness(move.type,types) : 0;
    if (multiplier === 1) continue;
    const relationship = multiplier === 0 ? 'is immune to' : multiplier < 1 ? 'resists' : 'is weak to';
    return 'By typing alone, ' + species.name + ' ' + relationship + ' ' + move.type +
      ' if the foe uses ' + move.name + '.';
  }
}

export function explain(offer: Offer, options?: Choice[], moves?: {name:string}[]) {
  if (!options || options.length < 2 || !options.every(o => o.immediate)) return;
  const [pick, second] = options;
  // A modeled pick may be drawn from a mix. The ordinary ranking rationale
  // would misdescribe this choice and hide the forecast uncertainty.
  const modeled = pick[modeledExplanation];
  if (modeled) return { context: undefined, detail: modeled };
  const base = pick.action.replace(/ terastallize$/, '');
  const twin = /^move [1-4]$/.test(base) && options.slice(1).find(o =>
    o.action === (pick.action === base ? base + tera : base));
  const other = twin || second;
  const a = pick.immediate!, b = other.immediate!;
  // Never present differences in sampled rates as causal effects.
  const last = offer.view.request.side.pokemon.filter(p => !p.condition.endsWith(' fnt')).length === 1;
  const context = switchMatch(offer,pick.action,moves) ?? plan(offer,pick.action,last);
  let detail: string;
  if (twin) {
    const [withTera,without] = pick.action.endsWith(tera) ? [pick,other] : [other,pick];
    detail = 'For the same move, search estimated ' + pct(withTera.mean) + ' with Tera and ' + pct(without.mean) + ' without.';
    if (Math.min(a.visits,b.visits)<32) detail += ' One version had fewer than 32 trials.';
  } else if (Math.min(a.visits,b.visits)<32) {
    detail = 'The search tried ' + (a.visits < b.visits ? pick.label : other.label) + ' only ' +
      Math.min(a.visits,b.visits) + (Math.min(a.visits,b.visits)===1 ? ' time.' : ' times.') + ' The comparison is uncertain.';
  } else {
    const safer = b.ownFaints/b.visits - a.ownFaints/a.visits;
    const pressure = a.foeFaints/a.visits - b.foeFaints/b.visits;
    if (safer >= .08 && (safer >= pressure || last)) {
      detail = 'We lost a Pokémon in ' + rate(a.ownFaints,a.visits) + ' of trials versus ' +
        rate(b.ownFaints,b.visits) + ' with ' + other.label + '.';
    } else if (pressure >= .08) {
      detail = 'A foe fainted in ' + rate(a.foeFaints,a.visits) + ' of trials versus ' +
        rate(b.foeFaints,b.visits) + ' with ' + other.label + '.';
    } else if (pick.mean < other.mean) {
      detail = 'The ranking also weighs performance within each sampled team, search effort and the initial move preference.';
    } else if (pick.mean - other.mean < .03) {
      detail = 'The top two win estimates are within 3 percentage points. A different reply could change the ranking.';
    } else {
      const gap = Math.round(pick.mean * 100) - Math.round(other.mean * 100);
      detail = 'The estimated win chance is ' + gap + ' points higher than for ' + other.label + ' across the sampled positions.';
    }
  }
  return { context, detail };
}

// Track only displayed recommendations for this connection. Replacements
// and repeated requests on a turn update the estimate without changing
// the earlier turn used for comparison. A budget change starts fresh.
export class WinTrend {
  private latest?: { turn:number; estimate:number; strength:Strength };
  private prior?: { turn:number; estimate:number };

  reset() {
    this.latest = this.prior = undefined;
  }

  update(events: string[], strength: Strength, mean: number) {
    const turn = Number([...events].reverse().find(s => /^\|turn\|[1-9]\d*$/.test(s))?.slice(6));
    if (!Number.isSafeInteger(turn) || !Number.isFinite(mean) || mean < 0 || mean > 1) return;
    if (strength !== this.latest?.strength || turn < this.latest.turn) this.reset();
    if (this.latest && turn > this.latest.turn) this.prior = this.latest;
    const estimate = Math.round(mean * 100);
    this.latest = {turn, estimate, strength};
    if (this.prior) return { turn: this.prior.turn, change: estimate - this.prior.estimate };
  }
}
