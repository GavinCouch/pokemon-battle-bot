import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { randomBytes, randomInt } from 'node:crypto';
import { Dex } from '#showdown';
import type { ChoiceRequest } from '#showdown/side';
import { stream, type Offer, type Side } from '../battle';
import { type Decision } from '../competitor';
import { checkData, REVISION } from '../data';
import { FORMATS } from '../formats';
import { legalChoices } from '../players';
import { rank, tactical } from '../tactics/rank';
import { observe } from '../tactics/view';
import { advice } from './advice';
import { presets, settingsFor, type Bundle, type Factory, type Policy, type Strength } from './engine';

export interface Seat {
  room: string;
  seat: Side;
  format: string;
  gameType: 'singles' | 'doubles';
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
  assert(c.seat === 'p1' || c.seat === 'p2', 'A player seat is required');
  assert(c.gameType === 'singles' || c.gameType === 'doubles', 'Expected a singles or doubles battle');
  const format = Dex.formats.get(c.format);
  assert(format.exists && format.id === c.format && format.gameType === c.gameType,
    'This format is missing from the installed rules or uses a different battle layout');
  return format.name;
}

// Read the player request again locally. The website never supplies an
// executable action, a list of "legal" commands or an engine configuration.
export function websiteOffer(c: Seat, snap: Snapshot): Offer {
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
  const dex = Dex.forFormat(c.format);
  assert(events.includes('|gen|' + dex.gen) && events.includes('|gametype|' + c.gameType),
    'Battle log and selected format disagree');
  const team = request.side.pokemon;
  assert(Array.isArray(team) && team.length >= 1 && team.length <= 6 &&
    team.every(m => m.ident.startsWith(c.seat + ': ') && typeof m.details === 'string' &&
      typeof m.condition === 'string' && Array.isArray(m.moves) && m.moves.length <= 4),
  'Expected a standard player team of up to six');
  if (request.teamPreview) {
    const size = request.maxChosenTeamSize ?? team.length;
    assert(Number.isSafeInteger(size) && size >= 1 && size <= team.length, 'Invalid preview size');
  } else {
    const width = c.gameType === 'singles' ? 1 : 2;
    if (request.forceSwitch) {
      assert(Array.isArray(request.forceSwitch) && request.forceSwitch.length === width &&
        request.forceSwitch.some(Boolean) && request.forceSwitch.every(x => typeof x === 'boolean'),
      'Invalid replacement request');
    } else {
      assert(Array.isArray(request.active) && request.active.length === width &&
        request.active.every(a => !a || (Array.isArray(a.moves) && a.moves.length <= 4 &&
          a.moves.every(m => typeof m.id === 'string' && typeof m.move === 'string'))),
      'Invalid move request');
    }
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

function label(offer: Offer, command: string) {
  const q = offer.view.request;
  const member = (i: string) => q.side.pokemon[Number(i) - 1]?.details.split(',')[0];
  if (command.startsWith('team ')) return 'Lead · ' + [...command.slice(5)].map(member).join(' → ');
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
    return (prefix ? prefix + ' · ' : '') + move.move +
      (target ? ' → ' + (Number(target) > 0 ? 'foe ' : 'ally ') + Math.abs(Number(target)) : '');
  }).join('  /  ');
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
    await this.open('balanced');
    const { format } = this.seat;
    const setting = settingsFor(this.bundle, format, 'balanced');
    const mode = setting.name === 'hybrid' ? 'Guided search' : setting.name === 'search' ? 'Search' : 'Tactical';
    return { key: this.key, engine: 'ready', mode, revision: REVISION, name: this.name,
      tested: FORMATS.includes(format) };
  }

  async think(snap: Snapshot, strength: Strength, execute: boolean) {
    assert(!this.closed && !this.busy && typeof execute === 'boolean', 'This engine is unavailable');
    const offer = websiteOffer(this.seat, snap);
    assert(snap.rqid >= this.last && snap.events.length >= this.history.length &&
      this.history.every((line, i) => snap.events[i] === line), 'History changed. Reconnect to this battle.');
    this.last = snap.rqid;
    this.history = snap.events;
    this.busy = true;
    const epoch = ++this.epoch;
    try {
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
          answer = await player.decide(offer);
        } catch (error) {
          if (epoch !== this.epoch || this.closed || !this.bundle ||
              !['gen9ou', 'gen9randombattle'].includes(this.seat.format)) throw error;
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
      return { ...result, rqid: snap.rqid, label: label(offer, result.action),
        reason: note + result.reason.slice(0, 300),
        alternatives: result.alternatives?.map(a => ({ ...a, label: label(offer, a.action) })) };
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
    this.choice = undefined;
    claims.delete(this.slot);
  }
}
