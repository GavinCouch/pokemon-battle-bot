// Local, single-decision diagnostics. Never enter these starts in the
// full-game promotion table, even if a changed order wins every continuation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { match, replay, stream, type Offer, type Replay, type Side } from './battle';
import type { Competitor, Decision } from './competitor';
import { REVISION } from './data';
import { matchedComparison } from './statistics';

export type Mode = 'last' | 'tera';
export interface Reading {
  side: Side;
  decision: Decision;
}

export type Point = { offset: number; view: string; turn: number; treatment: string; control: string; reply: string };
export type RecordLeg = { seed: number; side: Side; eligible: number; solved: number; point?: Point;
  outcomes?: [number, number]; suffixInputs?: [number, number]; corrections?: [number, number] };

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const started = (seed: number, side: Side, purpose: string) =>
  ({ side, format:'gen9ou', seed:stream(seed, side + '/' + purpose) });

export function eligible(mode: Mode, offer: Offer, archived?: Decision): boolean {
  if (offer.legal.length < 2 || !offer.legal.some(x => x.startsWith('move '))) return false;
  if (mode === 'tera') {
    // The *archived* search shortlisted both variants before the original
    // orders were committed. Only the controlled seat's own ranking is read.
    const top = archived?.alternatives?.[0];
    if (!top || !/^move [1-4]( terastallize)?$/.test(top.action) ||
        top.action !== archived?.action || !offer.legal.includes(top.action)) return false;
    const suffix = ' terastallize';
    const other = top.action.endsWith(suffix) ? top.action.slice(0,-suffix.length) : top.action + suffix;
    return offer.legal.includes(other) && Boolean(archived.alternatives?.some(x =>
      x.action === other && (x.visits ?? 0) >= 4 && Math.abs(top.mean - x.mean) <= .035));
  }
  // Use the player's request and public faint and revival events. No raw
  // opponent requests, final team lists or later turns can qualify a point.
  if (offer.view.request.side.pokemon.filter(p => !p.condition.endsWith(' fnt')).length !== 1) return false;
  const foe = offer.side === 'p1' ? 'p2' : 'p1';
  let gone = 0;
  for (const line of offer.view.events) {
    if (line.startsWith('|faint|' + foe)) gone++;
    if (line.startsWith('|-heal|' + foe) && line.includes('Revival Blessing')) gone--;
  }
  return gone === 5;
}

const checked = async (player: Competitor, offer: Offer) => {
  const answer = await player.decide(structuredClone(offer));
  assert(!answer.fallback && offer.legal.includes(answer.action), 'Diagnostic needs a legal engine order');
  return answer;
};

function orders(log: Replay, offers: Offer[], index: number) {
  return offers.map(({ side, legal }, j) => {
    const [name, action] = log.inputs[index + j];
    assert.equal(name, side);
    assert(legal.includes(action));
    return action;
  });
}

async function locate(log: Replay, side: Side, mode: Mode, trace: readonly Reading[] | undefined,
                      candidates: [Competitor, Competitor]): Promise<RecordLeg> {
  assert(log.revision === REVISION && log.version === 2 && log.format === 'gen9ou');
  if (mode === 'tera') assert(trace && trace.length === log.inputs.length, 'Missing archived decisions');
  const { seed } = log;
  const row: RecordLeg = { seed, side, eligible:0, solved:0 };
  const game = match(seed, log.players, log.format, log.fixture);
  let batch = game.next(), offset = 0;
  try {
    while (!batch.done) {
      const index = batch.value.findIndex(x => x.side === side);
      if (batch.value.length === 2 && index !== -1) {
        const offer = batch.value[index];
        const old = trace?.[offset + index];
        if (mode === 'tera') {
          assert(old && old.side === side && old.decision.action === log.inputs[offset+index][1]);
        }
        if (eligible(mode, offer, old?.decision)) {
          row.eligible++;
          // A fresh mid-battle join with identical player views, independent
          // from earlier probes. Neither command sees the recorded reply.
          const context = started(seed, side, 'probe/' + offset);
          const answers = [];
          for (const player of candidates) {
            await player.start({ ...context });
            answers.push(await checked(player, offer));
          }
          const [a,b] = answers;
          row.solved += Number('endgame' in a);
          if (a.action !== b.action) {
            if (mode === 'tera') {
              assert.equal(a.action.replace(/ terastallize$/, ''), b.action.replace(/ terastallize$/, ''));
              assert(a.action.startsWith('move '));
            }
            const reply = orders(log, batch.value, offset)[1-index];
            const turn = [...offer.view.events].reverse().find(x => x.startsWith('|turn|'));
            assert(turn);
            row.point = {offset, turn:Number(turn.split('|')[2]), view:hash(offer),
              treatment:a.action, control:b.action, reply};
            return row;
          }
        }
      }
      const actions = orders(log, batch.value, offset);
      offset += actions.length;
      batch = game.next(actions);
    }
    assert.deepEqual(batch.value, log);
    return row;
  } finally {
    game.return(undefined as never);
  }
}

export async function continueAt(log: Replay, side: Side, point: Point, replace: string,
                          players: Record<Side, Competitor>) {
  const game = match(log.seed, log.players, log.format, log.fixture);
  let batch = game.next(), offset = 0, used = false;
  try {
    while (!batch.done) {
      let actions: string[];
      if (!used) {
        assert(offset <= point.offset);
        actions = orders(log, batch.value, offset);
        if (offset === point.offset) {
          const i = batch.value.findIndex(o => o.side === side);
          assert(i >= 0 && batch.value.length === 2);
          assert.equal(hash(batch.value[i]), point.view);
          assert.equal(actions[1-i], point.reply);
          assert(batch.value[i].legal.includes(replace));
          actions[i] = replace;
          used = true;
          for (const seat of ['p1','p2'] as const) {
            await players[seat].start(started(log.seed,seat,'suffix/' + offset));
          }
        }
      } else {
        actions = [];
        for (const o of batch.value) actions.push((await checked(players[o.side],o)).action);
      }
      offset += actions.length;
      batch = game.next(actions);
    }
    assert(used && offset === batch.value.inputs.length);
    replay(batch.value);
    return {record:batch.value, score:batch.value.winner === side ? 1 : batch.value.winner === 'tie' ? .5 : 0,
      inputs:offset - point.offset - 2, corrected:batch.value.unavailable};
  } finally {
    game.return(undefined as never);
  }
}

export async function probe(log: Replay, side: Side, mode: Mode, trace: readonly Reading[] | undefined,
    candidates: [Competitor,Competitor], after: Record<Side, Competitor>,
    collect?: (a: Replay, b: Replay) => void) {
  const row = await locate(log, side, mode, trace, candidates);
  if (row.point) {
    const { point } = row;
    const a = await continueAt(log, side, point, point.treatment, after);
    const b = await continueAt(log, side, point, point.control, after);
    row.outcomes = [a.score, b.score];
    row.suffixInputs = [a.inputs, b.inputs];
    row.corrections = [a.corrected, b.corrected];
    collect?.(a.record, b.record);
  }
  return row;
}

export function summarize(rows: RecordLeg[][]) {
  let reached = 0, eligible = 0, solved = 0, changed = 0;
  const scores = (index: 0 | 1) => rows.map(legs => {
    assert(legs.length === 2 && legs[0].seed === legs[1].seed && legs[0].side !== legs[1].side);
    return {seed:legs[0].seed, games:legs.map(leg => {
      assert(Number.isSafeInteger(leg.eligible) && leg.eligible >= 0);
      assert(Boolean(leg.point) === Boolean(leg.outcomes));
      if (leg.point) assert(leg.eligible > 0 && leg.point.treatment !== leg.point.control &&
                            leg.outcomes?.length === 2);
      if (index === 0) {
        reached += Number(leg.eligible > 0);
        eligible += leg.eligible;
        solved += leg.solved;
        changed += Number(Boolean(leg.point));
      }
      // Identical orders have zero treatment effect. This neutral placeholder
      // cancels in the difference and never enters a reported win count.
      return {score:leg.outcomes?.[index] ?? .5};
    })};
  });
  const {pairs,delta,delta95,replicates,degenerate,improved,worsened} =
    matchedComparison(scores(1),scores(0));
  return {pairs,sourceGames:pairs*2,reached,eligible,solved,changed,
    continuations:2*changed,improved,worsened,sameOutcome:changed-improved-worsened,
    deltaPerStart:delta,delta95,replicates,degenerate};
}
