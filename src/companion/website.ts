import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { randomBytes, randomInt } from 'node:crypto';
import { Dex } from '#showdown';
import type { ChoiceRequest } from '#showdown/side';
import { stream, type Offer } from '../battle';
import { type Decision } from '../competitor';
import { checkData, REVISION } from '../data';
import { FORMATS } from '../formats';
import { legalChoices } from '../players';
import { rank, tactical } from '../tactics/rank';
import { observe } from '../tactics/view';
import { closingPlan } from './closing';
import { advice } from './advice';
import { explain, WinTrend } from './explain';
import { presets, engineMode, type Bundle, type Factory, type Policy, type Strength } from './engine';
import { layout, widerChoices } from './layout';

export type SiteGame = 'singles' | 'doubles' | 'triples' | 'multi' | 'freeforall';
type SiteOffer = Omit<Offer, 'side'> & { side: SideID; extended?: Decision };

export interface Seat {
  room: string;
  seat: SideID;
  format: string;
  gameType: SiteGame;
}

export interface Snapshot extends Seat {
  rqid: number;
  request: ChoiceRequest;
  events: string[];
}

// Keep the native protocol independent of the practice HTTP API. No URL,
// authentication material, spectator history or server seed is required.
const claims = new Set<string>();

function checkSeat(c: Seat) {
  assert(/^battle-[a-z0-9]{1,64}-[0-9]{1,16}$/.test(c.room) &&
    c.room.split('-')[1] === c.format, 'Select a Showdown battle room');
  assert(['singles', 'doubles', 'triples', 'multi', 'freeforall'].includes(c.gameType), 'Unknown player layout');
  assert(['p1', 'p2'].includes(c.seat) || (layout(c.gameType).four && ['p3', 'p4'].includes(c.seat)),
    'A player seat is required');
  const format = Dex.formats.get(c.format);
  assert(format.exists && format.id === c.format && format.gameType === c.gameType,
    'This format is missing from the installed rules or uses a different battle layout');
  return format.name;
}

// Random Roulette picks its generation on the first turn. Only this
// official format is allowed to override the generation in the room ID.
function playingFormat(snap: Snapshot) {
  if (snap.format !== 'gen9randomroulette') return snap.format;
  const ids = snap.events.filter(line => line.startsWith('|gen|'));
  assert(ids.length === 1 && /^\|gen\|[1-9]$/.test(ids[0]), 'Unknown roulette generation');
  return 'gen' + ids[0].slice(5) + 'randombattle';
}

// Read the player request again locally. The website never supplies an
// executable action, a list of "legal" commands or an engine configuration.
export function websiteOffer(c: Seat, snap: Snapshot): SiteOffer {
  assert(c.room === snap.room && c.seat === snap.seat && c.format === snap.format &&
    c.gameType === snap.gameType, 'The selected battle changed');
  const { request, events, rqid } = snap;
  assert(Number.isSafeInteger(rqid) && rqid > 0 && request?.side?.id === c.seat &&
    !request.wait && !('ally' in request), 'No playable request for this seat');
  assert(Array.isArray(events) && events.length > 0 && events.length <= 30000 &&
    events.every(line => typeof line === 'string' && line.length <= 2048 &&
      !/[\r\n\x00]/.test(line) && /^\|(?:[a-z-]+)(?:\||$)/.test(line) &&
      !/^\|(?:chat|c|pm|raw|html|uhtml|request|split|win|tie|deinit|error|message)(?:\||$)/.test(line)),
  'Unexpected battle history');
  const effective = playingFormat(snap);
  const dex = Dex.forFormat(effective);
  assert(events.includes('|gen|' + dex.gen) && events.includes('|gametype|' + c.gameType),
    'Battle log and selected format disagree');
  const team = request.side.pokemon;
  const rules = Dex.formats.getRuleTable(Dex.formats.get(effective));
  // A team builder's move limit does not always apply during battle.
  // Some mods can grant a fifth move or replace all four with eight.
  // Let the broader scorer handle these, up to Showdown's hard limit.
  const limit = FORMATS.includes(c.format) ? 4 : 24;
  assert(Array.isArray(team) && team.length >= 1 && team.length <= Math.min(24, rules.maxTeamSize) &&
    team.every(m => m.ident.startsWith(c.seat + ': ') && typeof m.details === 'string' &&
      typeof m.condition === 'string' && Array.isArray(m.moves) && m.moves.length <= limit),
  'Unexpected team size or move count for these rules');
  if (request.teamPreview) {
    const size = request.maxChosenTeamSize ?? team.length;
    assert(Number.isSafeInteger(size) && size >= 1 && size <= team.length, 'Invalid preview size');
  } else {
    const { width } = layout(c.gameType);
    if (request.forceSwitch) {
      assert(Array.isArray(request.forceSwitch) && request.forceSwitch.length === width &&
        request.forceSwitch.some(Boolean) && request.forceSwitch.every(x => typeof x === 'boolean'),
      'Invalid replacement request');
    } else {
      assert(Array.isArray(request.active) && request.active.length === width &&
        request.active.every(a => !a || (Array.isArray(a.moves) && a.moves.length <= limit &&
          a.moves.every(m => typeof m.id === 'string' && typeof m.move === 'string'))),
      'Invalid move request');
    }
  }
  if (c.gameType !== 'singles' && c.gameType !== 'doubles' || team.length > 6 ||
    team.some(m => m.moves.length > 4) || ('active' in request && request.active.some(a => a && a.moves.length > 4))) {
    const choices = widerChoices(snap);
    assert(choices.length && choices.every(v => v.action.length < 128), 'No compatible action');
    return { side: c.seat, view: { request, events }, legal: choices.map(v => v.action), extended: choices[0] };
  }
  const legal = legalChoices(request);
  assert(legal.length && legal.every(a => a.length < 96), 'No available orders');
  return { side: c.seat, view: { request, events }, legal };
}

function preview(offer: Offer, format: string): Decision {
  const ranked = rank(offer.view, offer.legal, observe(offer.view, format));
  const request = offer.view.request;
  assert(request.teamPreview && ranked.length, 'No lead available');
  // Some formats bring fewer Pokémon than they show at preview. Return
  // the full selected order, with each member included at most once.
  if (request.maxChosenTeamSize) {
    const chosen = ranked.slice(0, request.maxChosenTeamSize).map(a => a.action.slice(5));
    return { action: 'team ' + chosen.join(''), reason: ranked[0].reason + '. Order remaining picks by matchup.' };
  }
  return ranked[0];
}

function label(offer: SiteOffer, command: string, gameType: SiteGame) {
  const q = offer.view.request;
  const member = (i: string) => q.side.pokemon[Number(i) - 1]?.details.split(',')[0];
  if (command.startsWith('team ')) {
    const picks = q.side.pokemon.length >= 10 ? command.slice(5).split(',') : [...command.slice(5)];
    return 'Lead · ' + picks.map(member).join(' → ');
  }
  return command.split(', ').map((part, i) => {
    const [op, index, ...flags] = part.split(' ');
    if (op === 'switch') return (q.side.pokemon[i]?.reviving ? 'Revive ' : 'Switch to ') + member(index);
    if (op === 'pass') return 'Pass';
    const active = !q.wait && !q.teamPreview && !q.forceSwitch && q.active[i];
    assert(active);
    const move = active.moves[Number(index) - 1];
    const target = flags.find(v => /^[+-]/.test(v));
    const mechanic = flags.find(v => /^[a-z]/.test(v));
    const prefix = mechanic === 'terastallize' ? 'Tera ' + active.canTerastallize :
      mechanic ? mechanic[0].toUpperCase() + mechanic.slice(1) : '';
    const from = layout(gameType).four ? (Number(offer.side[1]) > 2 ? -2 : -1) : -i - 1;
    const dest = Number(target);
    const recipient = dest === from ? 'self' : dest > 0 ? 'foe ' + dest :
      gameType === 'freeforall' ? 'near-side foe' : 'ally ' + -dest;
    return (prefix ? prefix + ' · ' : '') + move.move + (target ? ' → ' + recipient : '');
  }).join('  /  ');
}

// A hidden trapping ability can be exposed by a corrected request, then
// appear as maybeTrapped again on the very next turn. This evidence belongs
// to one seat and one arrangement of active Pokémon. Drop it conservatively
// whenever a mechanic could change who can switch.
function rememberTraps(snap: Snapshot, historyLength: number, trapped: Set<number>) {
  const q = snap.request;
  if (!('active' in q)) {
    trapped.clear();
    return snap;
  }
  if (trapped.size && snap.events.slice(historyLength).some(line =>
    /^\|(?:switch|drag|replace|swap|faint|detailschange|-formechange|-transform|-ability|-endability|-terastallize|-item|-enditem|-start|-end|-fieldstart|-fieldend)\|/.test(line))) {
    trapped.clear();
  }
  let changed = false;
  const active = q.active.map((a, slot) => {
    if (!a?.trapped && !a?.maybeTrapped) trapped.delete(slot);
    if (a?.trapped && q.update) trapped.add(slot);
    if (!a?.maybeTrapped || !trapped.has(slot) || !a.moves.some(m => !m.disabled && m.pp !== 0)) return a;
    changed = true;
    return { ...a, trapped: true, maybeTrapped: false };
  });
  return changed ? { ...snap, request: { ...q, active } } : snap;
}

export class WebsiteBattle {
  readonly key = randomBytes(24).toString('base64url');
  private readonly slot: string;
  readonly name: string;
  private epoch = 0;
  private closed = false;
  private busy = false;
  private last = 0;
  private choice?: { snap: Snapshot; strength: Strength; answer: Decision; note: string };
  private history: string[] = [];
  private readonly trend = new WinTrend();
  private readonly trapped = new Set<number>();
  private player?: Policy;
  private strength?: Strength;
  private readonly seed: PRNGSeed;

  constructor(readonly seat: Seat, private readonly factory: Factory, private readonly bundle?: Bundle) {
    this.name = checkSeat(seat);
    this.slot = seat.room + ':' + seat.seat;
    this.seed = stream(randomInt(0x1_0000_0000), 'site');
    assert(!claims.has(this.slot), 'This seat is already connected in another profile');
    claims.add(this.slot);
  }

  private async open(strength: Strength) {
    assert(!this.closed && presets.includes(strength), 'Invalid engine selection');
    assert(this.seat.seat === 'p1' || this.seat.seat === 'p2', 'Unexpected player for a two-player engine');
    if (!this.player || this.strength !== strength) {
      this.player?.stop();
      this.strength = strength;
      this.player = this.factory(this.seat.format, this.seat.seat, this.seed, strength);
    }
    const player = this.player;
    await player.ready;
    assert(!this.closed && this.player === player, 'Engine startup cancelled');
    return player;
  }

  async start() {
    checkData();
    if (['singles', 'doubles'].includes(this.seat.gameType)) await this.open('balanced');
    const { format } = this.seat;
    const mode = engineMode(this.bundle, format);
    return { key: this.key, engine: 'ready', mode, revision: REVISION, name: this.name,
      tested: FORMATS.includes(format) };
  }

  async think(snap: Snapshot, strength: Strength, execute: boolean) {
    assert(!this.closed && !this.busy && typeof execute === 'boolean', 'This engine is unavailable');
    // Keep the previous decision independent of callers that reuse a
    // snapshot object for Showdown's corrected request.
    snap = structuredClone(snap);
    let site = websiteOffer(this.seat, snap);
    assert(snap.rqid >= this.last && snap.events.length >= this.history.length &&
      this.history.every((line, i) => snap.events[i] === line), 'History changed. Reconnect to this battle.');
    const informed = rememberTraps(snap, this.history.length, this.trapped);
    if (informed !== snap) site = websiteOffer(this.seat, informed);
    this.last = snap.rqid;
    this.history = snap.events;
    this.busy = true;
    const epoch = ++this.epoch;
    try {
      assert(presets.includes(strength), 'Invalid engine selection');
      if (site.extended) {
        const result = advice(site, site.extended, execute);
        return { ...result, rqid: snap.rqid, label: label(site, result.action, this.seat.gameType),
          alternatives: undefined };
      }
      assert(site.side === 'p1' || site.side === 'p2');
      const offer: Offer = { ...site, side: site.side };
      const player = await this.open(strength);
      let answer: Decision;
      let note = '';
      if (snap.request.teamPreview) {
        answer = preview(offer, this.seat.format);
        if (!offer.legal.includes(answer.action)) {
          const order = [...answer.action.slice(5)];
          assert(order.length === snap.request.maxChosenTeamSize && new Set(order).size === order.length &&
            order.every(i => offer.legal.includes('team ' + i)), 'Invalid team order');
          offer.legal = [answer.action];
        }
      } else if (this.choice?.strength === strength && isDeepStrictEqual(this.choice.snap, snap)) {
        // Play the recommendation the user saw. Re-running a time-limited
        // search on the same request can sample a different close result.
        ({ answer, note } = this.choice);
      } else {
        try {
          answer = this.seat.format === 'gen9randomroulette' ? tactical(offer, playingFormat(snap)) :
            await player.decide(offer);
        } catch (error) {
          if (epoch !== this.epoch || this.closed || !this.bundle ||
              !['gen9ou', 'gen9championsou', 'gen9randombattle'].includes(this.seat.format)) throw error;
          // A set or mechanic may be outside the native simulator's coverage.
          // Re-evaluate the same restricted request in TypeScript.
          player.stop();
          this.player = undefined;
          answer = tactical(offer, this.seat.format);
          note = 'Tactical fallback · ';
        }
      }
      assert(epoch === this.epoch && !this.closed, 'Analysis cancelled');
      const result = advice(offer, answer, execute);
      this.choice = { snap, strength, answer, note };
      const alternatives = result.alternatives?.map(a => ({ ...a, label: label(offer, a.action, this.seat.gameType) }));
      const explanation = explain(offer, alternatives, result.details?.moves);
      const closing = !execute && (this.seat.format === 'gen9ou' || this.seat.format === 'gen9championsou') &&
        closingPlan(offer.view);
      const change = explanation && alternatives && this.trend.update(snap.events, strength, alternatives[0].mean);
      return { ...result, rqid: snap.rqid, label: label(offer, result.action, this.seat.gameType),
        reason: note + result.reason.slice(0, 300), alternatives,
        ...(closing && { closing }), ...(explanation && { explanation }), ...(change && { change }) };
    } finally {
      if (epoch === this.epoch) this.busy = false;
    }
  }

  pause() {
    this.epoch++;
    if (this.busy) {
      this.player?.stop();
      this.player = undefined;
      this.busy = false;
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.pause();
    this.player?.stop();
    this.player = undefined;
    this.history = [];
    this.trapped.clear();
    this.trend.reset();
    this.choice = undefined;
    claims.delete(this.slot);
  }
}
