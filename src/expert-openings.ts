// Local diagnostics only. Private set hypotheses are never engine inputs.
// Controllers see exactly one offer, after the referee has sealed both.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Dex, PRNG, Teams, TeamValidator, toID } from '#showdown';
import { openingMatch, stream, type Offer, type Replay, type Side } from './battle';
import type { Competitor } from './competitor';
import { REVISION } from './data';
import { slotActions } from './players';

export const digest = (obj: unknown) => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
type Pair<T> = [T, T];
export type Opening = { slots: Pair<number[]>; state: string };
export type TeamsAtLead = Pair<string>;
export type Vocabulary = {revision: string; species: string[]; moves: string[]};
export type Observed = {kind: number; move: number; target: number};
type Sample = [number, number, string, string, string, string[], number[], number[], string];
export interface Usage {
  revision: string;
  format: string;
  species: Record<string, {total: number; sets: Sample[]}>;
}
export const seats = ['p1', 'p2'] as const;
const stats = (v: number[]) => {
  assert.equal(v.length, 6);
  const [hp, atk, def, spa, spd, spe] = v;
  return { hp, atk, def, spa, spd, spe };
};

// Draw from the fixed hypothesis frequencies, with no label or outcome input.
// Missing data or rejection ends this draw. No reroll until the move fits.
export function sampleOpening(slots: Opening['slots'], vocab: Vocabulary, usage: Usage, seed: number):
    {packed: TeamsAtLead} | {skip: 'species' | 'invalid'} {
  assert(vocab.revision === REVISION && usage.revision === REVISION && usage.format === 'gen9ou');
  const packed: string[] = [];
  const rng = new PRNG(stream(seed, 'opening-hypotheses'));
  assert.equal(slots.length, 2);
  for (const side of slots) {
    assert.equal(side.length, 6);
    const team: PokemonSet[] = [];
    for (const token of side) {
      assert(Number.isSafeInteger(token) && token >= 1 && token <= vocab.species.length);
      const species = Dex.species.get(vocab.species[token - 1]);
      const pool = usage.species[species.id];
      if (!species.exists || !pool) return {skip: 'species'};
      const {sets, total} = pool;
      assert(total > 0 && sets.every(([w]) => Number.isSafeInteger(w) && w > 0) &&
        sets.reduce((sum, [w]) => sum + w, 0) === total);
      let n = rng.random(total);
      const draw = sets.find(([w]) => (n -= w) < 0);
      assert(draw);
      const [, level, ability, item, teraType, moves, evs, ivs, nature] = draw;
      team.push({
        name: species.name, species: species.name, ability, item, level, moves: moves.map(move => Dex.moves.get(move).name),
        nature, teraType, evs: stats(evs), ivs: stats(ivs),
      } as PokemonSet);
    }
    if (TeamValidator.get('gen9ou').validateTeam(team)) return {skip: 'invalid'};
    if (team.some((s, i) => toID(s.species) !== toID(vocab.species[side[i] - 1]))) return {skip: 'species'};
    packed.push(Teams.pack(team));
  }
  return {packed: [packed[0], packed[1]]};
}

// A pre-turn Eject Pack can introduce another decision before turn one.
// Never invent this extra choice from the historical lead or move label.
export class InterruptedOpening extends Error {}

export function anchor(seed: number, packed: TeamsAtLead) {
  let publicEvents: readonly string[] = [];
  const game = openingMatch(seed, packed, e => { publicEvents = e; }, 0);
  try {
    const preview = game.next();
    assert(!preview.done && preview.value.length === 2 && preview.value.every(o =>
      o.view.request.teamPreview && o.legal.includes('team 1')));
    const batch = game.next(['team 1', 'team 1']);
    if (!batch.done && batch.value.some(o => o.view.request.forceSwitch) &&
        !publicEvents.some(e=>e.startsWith('|turn|'))) {
      throw new InterruptedOpening('Forced replacement before turn one');
    }
    assert(!batch.done && batch.value.length === 2);
    const offers = seats.map(side => {
      const o = batch.value.find(o => o.side === side);
      assert(o && !o.view.request.teamPreview && !o.view.request.forceSwitch && !o.view.request.wait &&
        o.view.request.side.id === side && o.view.request.active.length === 1);
      return o;
    }) as Pair<Offer>;
    const channels = [publicEvents, ...offers.map(o => o.view.events)];
    assert(channels.every(lines => lines.filter(l => l.startsWith('|turn|')).join('') === '|turn|1'));
    return {offers, channels};
  } finally {
    game.return(undefined as never);
  }
}

// Never feed labels or arbitrary strings to the simulator. Resolve against
// the current simulator's legal menu. Tera type is missing in this stream.
export function transfer(order: Observed, offer: Offer, slots: number[], vocab: Vocabulary) {
  assert(vocab.revision === REVISION);
  const {kind, move, target} = order;
  const r = offer.view.request;
  assert(!r.teamPreview && !r.forceSwitch && !r.wait && r.active.length === 1);
  assert(slots.length === 6 && r.side.pokemon.length === 6 && slots.every((s, i) =>
    Number.isInteger(s) && s > 0 && s <= vocab.species.length &&
    toID(vocab.species[s - 1]) === toID(r.side.pokemon[i].details.split(',')[0])), 'Roster order changed');
  const actions = slotActions(r, 0);
  let found;
  if (kind === 2) {
    assert(move === 0 && Number.isInteger(target) && target > 0 && target < 6);
    found = actions.filter(a => a.into === target);
  } else {
    assert((kind === 0 || kind === 1) && Number.isInteger(move) && move > 0 &&
      move <= vocab.moves.length && target === 0);
    if (kind === 1) return {why: 'tera'};
    found = actions.filter(a => a.move && !a.mechanic && toID(a.move) === toID(vocab.moves[move - 1]));
  }
  if (found.length !== 1 || !offer.legal.includes(found[0].command)) {
    return {why: kind === 2 ? 'switch' : 'move'};
  }
  return {action: found[0].command};
}

export interface Proposal {
  action: string;
  fallback: boolean;
  simulations: number;
  state: string;
}

export async function propose(worker: Competitor, offer: Offer, seed: number, nodes: number): Promise<Proposal> {
  const state = digest(offer);
  await worker.start({format: 'gen9ou', side: offer.side, seed: stream(seed, 'opening/' + offer.side)});
  const d = await worker.decide(offer);
  assert.equal(state, digest(offer), 'Proposal mutated the view');
  assert(offer.legal.includes(d.action));
  if (!d.fallback) assert.equal(d.simulations, nodes, 'Unexpected opening effort');
  return {action: d.action, fallback: !!d.fallback, simulations: d.simulations ?? 0, state};
}

export function crosses(proposals: Pair<Proposal>, observed: Pair<string | null>): Pair<string>[] {
  if (proposals.some(p => p.fallback)) return [];
  const choices = proposals.map(({action}, k) =>
    observed[k] && observed[k] !== action ? [action, observed[k]] : [action]);
  if (choices[0].length * choices[1].length === 1) return [];
  return choices[0].flatMap(a => choices[1].map(b => [a, b] as Pair<string>));
}

type Branch = {seed: number; packed: TeamsAtLead; proposals: Pair<Proposal>; actions: Pair<string>; draw: number};
type Controllers = Record<Side, Competitor>;
interface RecordFork {
  log: Replay;
  views: string;
  searched: number;
  fallbacks: number;
  forced: number;
  later: number;
}

function trace(){
  const hash = createHash('sha256');
  const lengths = {p1: 0, p2: 0};
  return {
    push(o: Offer) {
      const {side, view, legal} = o;
      assert(view.request.side.id === side && view.events.length >= lengths[side]);
      hash.update(JSON.stringify([side, view.request, view.events.slice(lengths[side]), legal]));
      lengths[side] = view.events.length;
    },
    seal: () => hash.digest('hex'),
  };
}

// Same joint preview, player information, sealed orders and future RNG
// initializations across branches except the chosen intervention.
export async function fork(b: Branch, players: Controllers, nodes: number): Promise<RecordFork> {
  const {seed, packed, proposals, actions, draw} = b;
  const game = openingMatch(seed, packed, () => {}, draw);
  const history = trace();
  let searched = 0, fallbacks = 0, forced = 0, later = 0;
  try {
    for (const side of seats) {
      await players[side].start({format: 'gen9ou', side, seed: stream(seed, 'suffix/' + side + '/' + draw)});
    }
    let batch = game.next(), round = 0;
    while (!batch.done) {
      const orders: string[] = [];
      if (round < 2) {
        assert.deepEqual(batch.value.map(o => o.side).sort(), [...seats]);
      }
      for (const o of batch.value) {
        const k = seats.indexOf(o.side);
        history.push(o);
        if (round === 0) {
          assert(o.view.request.teamPreview);
          orders.push('team 1');
        } else if (round === 1) {
          assert.equal(digest(o), proposals[k].state, 'Opening information changed');
          assert(o.legal.includes(actions[k]));
          orders.push(actions[k]);
        } else {
          const d = await players[o.side].decide(o);
          assert(o.legal.includes(d.action));
          if (d.fallback) fallbacks++;
          else if (d.simulations === nodes) searched++;
          else {
            assert(o.legal.length === 1 && !d.simulations, 'Unexpected continuation effort');
            forced++;
          }
          orders.push(d.action);
          later++;
        }
      }
      batch = game.next(orders);
      round++;
    }
    assert(round >= 2 && batch.value.inputs.length === later + 4);
    return {log: batch.value, views: history.seal(), searched, fallbacks, forced, later};
  } finally {
    game.return(undefined as never);
  }
}

// An independent pass, without either policy. Compare every legal menu,
// player-specific request, channel update, public log and final result.
export function verify(b: Branch, saved: RecordFork) {
  const {seed, packed, proposals, actions, draw} = b;
  const game = openingMatch(seed, packed, () => {}, draw);
  const history = trace();
  try {
    let batch = game.next(), cursor = 0, round = 0;
    while (!batch.done) {
      if (round < 2) assert.deepEqual(batch.value.map(o => o.side).sort(), [...seats]);
      const orders = batch.value.map(o => {
        const k = seats.indexOf(o.side);
        const [side, action] = saved.log.inputs[cursor++];
        assert.equal(side, o.side);
        assert(o.legal.includes(action));
        history.push(o);
        if (round === 0) assert.equal(action, 'team 1');
        if (round === 1) {
          assert.equal(digest(o), proposals[k].state);
          assert.equal(action, actions[k]);
        }
        return action;
      });
      batch = game.next(orders);
      round++;
    }
    assert.equal(cursor, saved.log.inputs.length);
    assert.equal(cursor, saved.later + 4);
    assert.equal(saved.searched + saved.fallbacks + saved.forced, saved.later);
    assert.equal(history.seal(), saved.views);
    assert.deepEqual(batch.value, saved.log);
  } finally {
    game.return(undefined as never);
  }
}
