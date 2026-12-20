import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { match, stream, type Offer, type Side } from '../battle';
import type { Decision } from '../competitor';
import { localFixture } from '../formats';
import { REVISION } from '../data';
import { present } from './present';
import { formats, presets, type Factory, type Policy, type Strength } from './engine';

export const token = () => randomBytes(24).toString('base64url');
export type Seat = Side | 'watch';
interface Control {
  key: string;
  epoch: number;
  permit?: { key: string; action: string; until: number };
}
type Batch = ReturnType<ReturnType<typeof match>['next']>;
interface Answer { request: string; strength: Strength; pending: Promise<Decision> }

export class Room {
  readonly id = token();
  private readonly game: ReturnType<typeof match>;
  private current: Batch;
  private events: readonly string[] = [];
  private position = token();
  private control?: Control;
  private players = new Map<Side, { policy: Policy; strength: Strength }>();
  private cache = new Map<Side, Answer>();
  private closed = false;
  private running = false;
  private active = false;
  private pauseTimer?: NodeJS.Timeout;
  private lastResult = '';
  private fault = '';

  constructor(readonly format: string, readonly seat: Seat, readonly opponent: Strength,
      private readonly factory: Factory, private readonly update: () => void,
      private readonly seed = randomInt(0x1_0000_0000), selectedTeam?: unknown) {
    assert(formats.some(x => x.format === format), 'Unsupported local format');
    assert(['p1', 'p2', 'watch'].includes(seat) && presets.includes(opponent), 'Invalid room settings');
    const fixture = localFixture(format, seed, selectedTeam);
    this.game = match(seed, { p1: 'p1', p2: 'p2' }, format, fixture, events => { this.events = events; });
    this.current = this.game.next();
  }

  private offer(): Offer | undefined {
    if (this.current.done || this.fault) return;
    return this.current.value.find(o => o.side === this.seat);
  }

  // Spectators only see public output. During a wait, keep the last rendered
  // board instead of using the other player's view.
  snapshot() {
    const offer = this.offer();
    const done = this.current.done === true;
    const events = this.current.done ? this.current.value.events : this.events;
    return {
      display: present(this.format, this.seat, events, offer),
      room: this.id, format: this.format, seat: this.seat, revision: REVISION,
      request: this.position, opponent: this.opponent, done, accepted: this.lastResult,
      ...(this.seat === 'watch' && { events: this.events }),
      ...(this.fault && { error: this.fault }),
      ...(this.current.done ? { winner: this.current.value.winner, turns: this.current.value.turns,
        events: this.current.value.events } : {}),
      ...(offer && !this.running && { view: offer.view, legal: offer.legal }),
    };
  }

  setVisible(active: boolean) {
    this.active = active;
    if (!active) {
      this.release();
      clearTimeout(this.pauseTimer);
      return;
    }
    this.auto();
  }

  private auto() {
    if (!this.active || this.running || this.closed || this.current.done || this.fault || this.offer()) return;
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => {
      if (this.active && !this.closed) void this.advance();
    }, this.seat === 'watch' ? 420 : 0);
  }

  private verify(request: string, proof: unknown): Offer {
    const offer = this.offer();
    assert(this.active && !this.closed && !this.running && offer && request === this.position,
      'No controllable choice in this room');
    assert(isDeepStrictEqual(proof, { view: offer.view, legal: offer.legal }), 'The visible battle changed');
    return offer;
  }

  claim(request: string, proof: unknown) {
    this.verify(request, proof);
    assert(!this.control, 'This side already has a controller');
    this.control = { key: token(), epoch: 0 };
    return this.control.key;
  }

  private held(key: string) {
    assert(this.control && this.control.key === key, 'Select this battle again');
    return this.control;
  }

  pause(key: string) {
    const c = this.held(key);
    c.epoch++;
    c.permit = undefined;
  }

  release(key?: string) {
    if (key !== undefined) this.held(key);
    if (this.control) this.pause(this.control.key);
    this.control = undefined;
  }

  async suggest(key: string, request: string, proof: unknown, strength: Strength, execute: boolean) {
    const offer = this.verify(request, proof);
    const c = this.held(key);
    const epoch = ++c.epoch;
    c.permit = undefined;
    assert(presets.includes(strength), 'Unknown strength');
    const answer = await this.think(offer, strength);
    assert(this.control === c && c.epoch === epoch, 'Recommendation cancelled');
    this.verify(request, proof);
    if (execute) c.permit = { key: token(), action: answer.action, until: Date.now() + 3000 };
    // Never forward the worker's sampled rosters or arbitrary attachments.
    // The browser can see only estimates for available actions on this turn.
    const alternatives = !execute && answer.alternatives?.[0]?.action === answer.action
      ? answer.alternatives.slice(0, 3).filter(entry => offer.legal.includes(entry.action) &&
        Number.isFinite(entry.mean) && entry.mean >= 0 && entry.mean <= 1)
        .map(({ action, mean }) => ({ action, mean }))
      : undefined;
    const replies = !execute && alternatives && answer.replyVisits;
    let replyVisits: Decision['replyVisits'];
    if (replies) {
      const { move, tera, switch: changes } = replies;
      if ([move, tera, changes, move + tera + changes].every(n => Number.isSafeInteger(n) && n >= 0)
          && move + tera > 0) {
        replyVisits = { move, tera, switch: changes };
      }
    }
    return { action: answer.action, reason: answer.reason ?? 'Highest ranked available action',
      probability: answer.probability, permit: c.permit?.key,
      ...(alternatives?.[0]?.action === answer.action && alternatives.length > 1 &&
        { alternatives, ...(replyVisits && { replyVisits }) }) };
  }

  async choose(request: string, action: string, permit?: string) {
    const offer = this.offer();
    assert(!this.closed && this.active && !this.running && offer && this.position === request &&
      offer.legal.includes(action), 'Stale or illegal action');
    if (permit !== undefined) {
      const p = this.control?.permit;
      assert(p && permit === p.key && p.action === action && Date.now() <= p.until, 'Action cancelled');
    }
    if (this.control) this.pause(this.control.key);
    await this.advance(action);
  }

  private think(offer: Offer, strength: Strength): Promise<Decision> {
    const side = offer.side;
    const old = this.cache.get(side);
    if (old?.request === this.position && old.strength === strength) return old.pending;
    let player = this.players.get(side);
    if (!player || player.strength !== strength || old) {
      player?.policy.stop();
      const policy = this.factory(this.format, side, stream(this.seed, side + '-bot'), strength);
      player = { policy, strength };
      this.players.set(side, player);
    }
    const pending = player.policy.decide(structuredClone(offer));
    const entry = { pending, strength, request: this.position };
    this.cache.set(side, entry);
    pending.catch(() => {
      if (this.cache.get(side) !== entry) return;
      this.players.get(side)?.policy.stop();
      this.players.delete(side);
      this.cache.delete(side);
    });
    return pending;
  }

  private async advance(action?: string) {
    if (this.running || this.closed || this.current.done) return;
    this.running = true;
    try {
      const decisions = await Promise.all(this.current.value.map(async offer =>
        offer.side === this.seat ? action! : (await this.think(offer, this.opponent)).action));
      if (this.closed) return;
      this.current = this.game.next(decisions);
      this.cache.clear();
      this.lastResult = this.position;
      this.position = token();
      if (this.current.done) {
        this.release();
        this.dispose();
      }
    } catch (e) {
      if (this.closed) return;
      this.fault = 'Could not finish this turn. ' + (e as Error).message;
      this.release();
      this.dispose();
    } finally {
      this.running = false;
      if (!this.closed && this.active) this.update();
      this.auto();
    }
  }

  private dispose() {
    for (const player of this.players.values()) player.policy.stop();
    this.players.clear();
    this.cache.clear();
  }

  close() {
    this.closed = true;
    this.setVisible(false);
    this.dispose();
    this.game.return(undefined as never);
  }
}
