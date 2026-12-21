// Reconstruct each decision from the player's own channel. Group losses by
// the visible event at the biggest fall in the selected action's estimate.
// These are triage labels. A missed attack can still be the optimal play.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import study from '../dist/src/research-trace.js';
import stats from '../dist/src/statistics.js';

const dir = process.argv[2];
assert(dir, 'Pass a complete --keep all --trace benchmark directory');
const summary = JSON.parse(readFileSync(join(dir, 'summary.json')));
const read = path => JSON.parse(gunzipSync(readFileSync(path)));
const planning = process.argv.includes('--planning') ? new study.PlanningTrace() : null;
const rows = readFileSync(join(dir, 'pairs.jsonl'), 'utf8').trim().split('\n').map(x => JSON.parse(x));
const reasons = {}, fallbackReasons = [{}, {}], losses = [], fallbackRecords = [];
const cal = Array.from({ length: 10 }, () => ({ n: 0, predicted: 0, actual: 0 }));
const round = x => Number(x.toFixed(5));
const add = (o, k) => { o[k] = (o[k] ?? 0) + 1; };
let brier = 0, observed = 0, fallbackGames = [0, 0], unspent = 0;

function label(lines, action, us) {
  const them = us === 'p1' ? 'p2' : 'p1';
  const has = (event, who) => lines.some(s => s.startsWith('|' + event + '|' + who));
  if (has('-miss', us)) return 'ownMiss';
  if (has('-crit', us)) return 'incomingCriticalHit';
  if (has('cant', us)) return 'unableToMove';
  if (has('-immune', them)) return 'opponentImmunity';
  if (has('-fail', us)) return 'failedMove';
  if (has('-terastallize', them)) return 'opponentTera';
  if (action.endsWith(' terastallize')) return 'ownTera';
  if (action.startsWith('switch ')) return 'ownSwitch';
  if (has('switch', them)) return 'opponentSwitch';
  if (has('-status', us)) return 'status';
  if (has('faint', us)) return 'ownKnockout';
  if (has('-boost', them)) return 'opponentSetup';
  return 'other';
}

function auditGame(seed, swap, actual) {
  const file = join(dir, String(seed) + (swap ? '-2' : '-1'));
  const log = read(file + '.json.gz'), trace = read(file + '.trace.json.gz');
  const side = swap ? 'p2' : 'p1';
  assert.equal(log.players[side], summary.playerA.name);
  assert.equal(log.inputs.length, trace.length);
  assert.equal(log.winner === 'tie' ? .5 : Number(log.winner === side), actual);
  const g = battle.match(log.seed, log.players, log.format, log.fixture);
  const fallback = [0, 0];
  const points = [];
  let t = g.next(), index = 0, at = 0, last = [];
  while (!t.done) {
    planning?.decision(t.value, trace.slice(index, index + t.value.length), side, log.unavailable > 0);
    const actions = t.value.map(o => {
      const item = trace[index];
      const d = item.decision;
      assert.equal(item.side, o.side);
      assert.deepEqual(log.inputs[index++], [o.side, d.action]);
      const who = Number(o.side !== side);
      if (d.fallback) {
        add(fallbackReasons[who], d.reason ?? 'unspecified');
        fallback[who]++;
      }
      if (o.side !== side) return d.action;
      const { request, events } = o.view;
      for (const line of events.slice(last.length)) if (line.startsWith('|turn|')) at = Number(line.slice(6));
      last = events;
      if (d.probability == null) return d.action;
      const p = d.probability;
      assert(p >= 0 && p <= 1);
      const bin = cal[Math.min(9, Math.floor(p * 10))];
      bin.n++;
      bin.predicted += p;
      bin.actual += actual;
      brier += (p - actual) ** 2;
      observed++;
      const slot = Number(d.action.split(' ')[1]) - 1;
      const name = d.action.startsWith('switch') ? request.side.pokemon[slot].details.split(',')[0] :
        request.active[0].moves[slot].move;
      points.push({ at, p, n: events.length, action: d.action, name });
      return d.action;
    });
    t = g.next(actions);
  }
  assert.equal(t.value.winner, log.winner);
  assert.equal(index, trace.length);
  for (const i of [0, 1]) if (fallback[i]) fallbackGames[i]++;
  if (fallback.some(Boolean)) fallbackRecords.push({ seed, side, player: fallback[0], opponent: fallback[1] });
  if (actual === 0) {
    if (!log.events.some(s => s.startsWith('|-terastallize|' + side))) unspent++;
    // End-of-game events are public. Count private correction lines separately
    // so the last decline is aligned to the same position in the history.
    const correction = last.filter(s => s.startsWith('|error|')).length;
    const events = [...last, ...log.events.slice(last.length - correction)];
    let drop = -Infinity, loss;
    for (const [i, point] of points.entries()) {
      const next = points[i + 1];
      const amount = point.p - (next?.p ?? 0);
      if (amount <= drop) continue;
      drop = amount;
      const evidence = events.slice(point.n, next?.n);
      const tag = label(evidence, point.action, side);
      loss = { seed, side, turn: point.at, tag, action: point.action, name: point.name,
        before: round(point.p), after: round(next?.p ?? 0), drop: round(drop) };
    }
    // A tactical player reports no probability. Retain the result with
    // its final turn, without assigning blame to any particular decision.
    losses.push(loss ?? { seed, side, turn: log.turns, tag: 'noEstimate' });
    add(reasons, loss?.tag ?? 'noEstimate');
  }
  // Sensitivity check. Award the opponent the game if it ever needed a
  // fallback, even if our player needed one too.
  return fallback[1] ? 0 : actual;
}

assert.equal(rows.length, summary.pairs);
const adjusted = rows.map(row => row.games.map((game, i) => auditGame(row.seed, !!i, game.score)));
const bins = cal.map(({ n, predicted, actual }, i) => ({ from: i / 10, n,
  mean: n ? round(predicted / n) : null, achieved: n ? round(actual / n) : null }));
const report = { format: summary.format, revision: summary.revision, seed: summary.seed,
  player: summary.playerA.name, opponent: summary.playerB.name, fallbackGames, fallbackReasons,
  countingOpponentFallbacksAsLosses: stats.pairedStats(adjusted), lossesWithoutTera: unspent,
  largestDeclineByEvent: reasons, predictions: observed, brier: observed ? round(brier / observed) : null, bins };
assert.equal(losses.length, summary.losses);
assert.equal(fallbackRecords.reduce((n, r) => n + r.player, 0), summary.playerA.fallbacks);
assert.equal(fallbackRecords.reduce((n, r) => n + r.opponent, 0), summary.playerB.fallbacks);
writeFileSync(join(dir, 'fallbacks.jsonl'), fallbackRecords.map(r => JSON.stringify(r) + '\n').join(''));
writeFileSync(join(dir, 'audit.json'), JSON.stringify(report, null, 2) + '\n');
writeFileSync(join(dir, 'losses.jsonl'), losses.map(row => JSON.stringify(row)).join('\n') + '\n');
if (planning) {
  const result = {format: summary.format, revision: summary.revision, seed: summary.seed, ...planning.report()};
  assert.equal(result.playerA.decisions,summary.playerA.decisions);
  assert.equal(result.playerB.decisions,summary.playerB.decisions);
  writeFileSync(join(dir,'planning.json'), JSON.stringify(result,null,2)+'\n');
}
console.log(report);
