import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Battle, PRNG, Teams, toID } from '#showdown';
import { extractChannelMessages } from '#showdown/battle';
import type { ChoiceRequest } from '#showdown/side';
import { FORMAT, REVISION } from './data';
import { ouTeam, rules, testFixture, validateOU, type Fixture } from './formats';
import { chooseAction, legalChoices, type PlayerView } from './players';
import { PendingSwitch } from './pending-switch';

export type Side = 'p1' | 'p2';
export type Players<T extends string = string> = Record<Side, T>;
export interface Offer {
  side: Side;
  view: PlayerView;
  legal: readonly string[];
}
type Input = [Side, string];

export interface Replay {
  version: 1 | 2;
  mod?: string;
  gen?: number;
  fixture?: Fixture;
  format: string;
  revision: string;
  seed: number;
  players: Players;
  inputs: Input[];
  events: string[];
  winner: Side | 'tie';
  turns: number;
  waits: number;
  forcedSwitches: number;
  unavailable: number;
}

// A matchup number determines independent streams for teams, battle rolls and
// player decisions. Swapping policies does not change any of the initial rolls.
export function stream(seed: number, purpose: string): PRNGSeed {
  const digest = createHash('sha256').update(`${seed}/${purpose}`).digest('hex');
  return `gen5,${digest.slice(0, 16)}`;
}

// The simulator's "update" can contain private lines for BOTH players. Split
// the full block with Showdown's decoder before saving or forwarding any events.
export class PlayerChannels {
  events: Record<Side | 'public', string[]> = { p1: [], p2: [], public: [] };
  pending = new Map<Side, ChoiceRequest>();
  unavailable = 0;
  waits = 0;

  receive = (kind: string, data: string | string[]) => {
    if (kind === 'update') {
      const block = Array.isArray(data) ? data.join('\n') : data;
      const lines = extractChannelMessages(block, [0, 1, 2]);
      // Wall clock times differ even when every simulated outcome is the same.
      for (const id of [0, 1, 2] as const) {
        const log = this.events[id === 0 ? 'public' : id === 1 ? 'p1' : 'p2'];
        for (const line of lines[id]) if (!line.startsWith('|t:|')) log.push(line);
      }
      return;
    }
    // The end payload includes both hidden teams and the battle seed.
    if (kind !== 'sideupdate') return;
    assert(typeof data === 'string');
    const side = data.slice(0, 2);
    assert(side === 'p1' || side === 'p2');
    const message = data.slice(3);
    if (message.startsWith('|request|')) {
      const request: ChoiceRequest = JSON.parse(message.slice('|request|'.length));
      assert.equal(request.side.id, side, 'Misdirected private request');
      assert(!this.pending.has(side), 'Request overwritten before resolution');
      if (request.wait) this.waits++;
      else this.pending.set(side, request);
    } else if (message.startsWith('|error|[Unavailable choice]')) {
      this.unavailable++;
      this.events[side].push(message);
    } else if (message.startsWith('|error|')) {
      throw new Error(`${side}: ${message}`);
    } else {
      this.events[side].push(message);
    }
  };
}

// Each batch is sealed before either player sees it. The driver may be a
// synchronous test, a pair of offline workers, or a human in the local UI.
export function* match(seed: number, players: Players, format = FORMAT, fixture?: Fixture,
    onPublic?: (events: readonly string[]) => void,
    chanceFork?: Readonly<{offset: number; draw: number}>): Generator<Offer[], Replay, readonly string[]> {
  return yield* runMatch(seed, players, format, fixture, onPublic, chanceFork);
}

// Private diagnostic fixtures are validated on entry, kept out of player
// messages and deliberately incompatible with the public replay format.
export function* openingMatch(seed: number, packed: readonly [string, string],
    onPublic: (events: readonly string[]) => void, draw: number): Generator<Offer[], Replay, readonly string[]> {
  const teams = packed.map(s => {
    const roster = Teams.unpack(s);
    assert(roster, 'Invalid practice team');
    const validated = validateOU(roster);
    assert.equal(validated, s, 'Noncanonical practice team');
    return validated;
  });
  const labels = { p1: 'opening', p2: 'opening' };
  return yield* runMatch(seed, labels, 'gen9ou', undefined, onPublic, {offset: 2, draw}, teams);
}

function* runMatch(seed: number, players: Players, format: string, fixture?: Fixture,
    onPublic?: (events: readonly string[]) => void,
    chanceFork?: Readonly<{offset: number; draw: number}>, privateTeams?: readonly string[]
): Generator<Offer[], Replay, readonly string[]> {
  if (privateTeams) assert(privateTeams.length === 2 && format === 'gen9ou' && !fixture && chanceFork);
  if (chanceFork) assert(format === 'gen9ou' && Number.isSafeInteger(chanceFork.offset) && chanceFork.offset >= 2 &&
    Number.isSafeInteger(chanceFork.draw) && chanceFork.draw >= 0, 'Invalid diagnostic chance fork');
  let forked = false;
  assert(Number.isSafeInteger(seed) && seed >= 0, 'Invalid matchup seed');
  const { gen, mod } = rules(format);
  assert(!fixture || (format === 'gen9ou' && fixture.length === 2), 'Unexpected team fixture');
  if (format === 'gen9ou' && !privateTeams) fixture ??= testFixture(seed);
  const channels = new PlayerChannels();
  const battle = new Battle({
    formatid: toID(format), send: channels.receive, seed: stream(seed, 'battle'),
    p1: { name: 'p1', seed: stream(seed, 'p1-team'), team: fixture ? ouTeam(fixture[0]) : privateTeams?.[0] },
    p2: { name: 'p2', seed: stream(seed, 'p2-team'), team: fixture ? ouTeam(fixture[1]) : privateTeams?.[1] },
  });
  const inputs: Input[] = [];
  const submitted = { p1: new PendingSwitch(), p2: new PendingSwitch() };
  let forcedSwitches = 0;
  try {
    battle.sendUpdates();
    while (!battle.ended) {
      onPublic?.(channels.events.public.slice());
      assert(channels.pending.size, 'Battle stalled without an actionable request');
      // Only a completed round can advance the shared history. A hidden
      // restriction can synchronously requeue just the affected player.
      const current = [...channels.pending];
      channels.pending.clear();
      const cursors = current.map(([side]) => channels.events[side].length);
      const options = current.map(([side, request]) => submitted[side].choices(request, channels.events[side]));
      const actions = yield current.map(([side, request], i) => ({
        side,
        view: { request: structuredClone(request), events: channels.events[side].slice() },
        legal: options[i].slice(),
      }));
      assert.equal(actions.length, current.length, 'Missing or extra choice');
      // Only offline counterfactuals may resample chance, after both orders
      // are sealed. resetRNG would expose a reset message in the player view.
      if (chanceFork && inputs.length === chanceFork.offset) {
        assert(current.length === 2 && !forked, 'Fork requires a simultaneous turn');
        battle.prng.setSeed(stream(seed, 'ou-fork/' + inputs.length + '/' + chanceFork.draw));
        forked = true;
      }
      for (const [i, [side, request]] of current.entries()) {
        assert(inputs.length < 20_000, 'Decision limit exceeded');
        const action = actions[i];
        // Never interpret replay data as arbitrary simulator commands.
        assert(options[i].includes(action), `Invalid action for ${side}: ${action}`);
        if (request.forceSwitch) forcedSwitches++;
        inputs.push([side, action]);
        const before = channels.unavailable;
        if (!battle.choose(side, action)) {
          const correction = channels.pending.get(side);
          assert(channels.unavailable === before + 1 && correction &&
            !legalChoices(correction).includes(action), 'Unresolved choice rejection');
        } else {
          submitted[side].submitted(request, action, cursors[i]);
        }
      }
      battle.sendUpdates();
    }
    assert(!chanceFork || forked, 'Unreached chance fork');
    assert.equal(channels.pending.size, 0, 'Unresolved requests after battle');
    const winner = battle.winner;
    assert(winner === 'p1' || winner === 'p2' || winner === '', 'Missing result');
    return {
      // Only the fixture commitment is recorded. Keep private teams separate.
      ...(privateTeams && {opening: createHash('sha256').update(JSON.stringify(privateTeams)).digest('hex')}),
      // Preserve a marker so ordinary replay() fails closed on these records.
      ...(chanceFork && {chanceFork: {...chanceFork}}),
      version: 2, format, mod, gen, ...(fixture && { fixture }), revision: REVISION, seed, players, inputs,
      events: channels.events.public, winner: winner || 'tie', turns: battle.turn,
      waits: channels.waits, forcedSwitches, unavailable: channels.unavailable,
    };
  } finally {
    battle.destroy();
  }
}

export function play(seed: number, players: Players, recorded?: Input[], format = FORMAT, fixture?: Fixture): Replay {
  const rng = { p1: new PRNG(stream(seed, 'p1-bot')), p2: new PRNG(stream(seed, 'p2-bot')) };
  const game = match(seed, players, format, fixture);
  let index = 0;
  try {
    let batch = game.next();
    while (!batch.done) {
      const choices = batch.value.map(({ side, view, legal }) => {
        if (recorded) {
          const input = recorded[index];
          assert(input && input[0] === side, `Missing or out-of-order input ${index}`);
          assert(legal.includes(input[1]), `Invalid action for ${side}: ${input[1]}`);
          index++;
          return input[1];
        }
        const policy = players[side];
        assert(policy === 'random' || policy === 'damage', 'Unknown policy');
        return chooseAction(policy, view, rng[side], format, legal);
      });
      batch = game.next(choices);
    }
    if (recorded) assert.equal(index, recorded.length, 'Extra replay inputs');
    return batch.value;
  } finally {
    game.return(undefined as never);
  }
}

export function replay(log: Replay): void {
  assert(!('opening' in log), 'Private opening needs its practice teams');
  assert(log.version === 2 || (log.version === 1 && log.format === FORMAT), 'Unsupported recording');
  assert.equal(log.revision, REVISION, 'Recording needs a different Showdown revision');
  assert(Array.isArray(log.inputs), 'Missing recorded actions');
  const result = play(log.seed, log.players, log.inputs, log.format, log.fixture);
  if (log.version === 1) {
    result.version = 1;
    delete result.gen;
    delete result.mod;
  }
  assert(isDeepStrictEqual(result, log), 'Replay diverged from the saved match');
}
