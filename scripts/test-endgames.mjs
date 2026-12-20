// Rewind local games to the first turn where both sides have only one
// Pokémon left. The referee selects each position before outcomes are read.
// Compare two continuations from that same point with the same opponent.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
const require = createRequire(import.meta.url);
const { REVISION } = require('../dist/src/data.js');
const { match, stream, replay } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { nativeCommand } = require('../dist/src/models.js');
const { pairedStats } = require('../dist/src/statistics.js');

const [out, limit, work, ...paths] = process.argv.slice(2);
const nodes = Number(work), worlds = 8, maximum = limit === 'all' ? Number.MAX_SAFE_INTEGER : Number(limit);
assert(out && paths.length && Number.isSafeInteger(nodes) && nodes >= worlds &&
  Number.isSafeInteger(maximum) && maximum > 0);
const sources = paths.map(path => {
  const { revision, format, seed, pairs, verifiedReplays } = JSON.parse(readFileSync(join(path, 'summary.json')));
  assert(revision === REVISION && pairs * 2 === verifiedReplays);
  return { path, seed, format, pairs };
});
const { format } = sources[0];
assert(sources.every(s => s.format === format));
assert(sources.every((v, i) => sources.every((w, j) =>
  i === j || v.seed >= w.seed + w.pairs || w.seed >= v.seed + v.pairs)));
const base = [...nativeCommand('hybrid', format), '--nodes', String(nodes), '--worlds', String(worlds)];
const opponent = pipePlayer(base, 1000);
const control = pipePlayer(base, 1000);
const trial = pipePlayer([...base, '--duels'], 1000);
const rows = [];
mkdirSync(out);

function rewind(log, seat, changed) {
  const players = { p1: 'hybrid', p2: 'hybrid', [seat]: changed ? 'duel' : 'control' };
  const game = match(log.seed, players, format, log.fixture);
  let pos = game.next(), input = 0;
  while (!pos.done) {
    const last = pos.value.length === 2 && pos.value.every(o => o.view.request.active &&
      o.view.request.side.pokemon.filter(m => !m.condition.endsWith(' fnt')).length === 1);
    if (last && pos.value.some(o => o.side === seat && o.legal.length > 1)) {
      const prior = pos.value.find(o => o.side === seat).view.events;
      const turn = Number(prior.findLast(s => s.startsWith('|turn|')).split('|')[2]);
      return { game, pos, input, turn };
    }
    pos = game.next(pos.value.map(o => {
      const [side, action] = log.inputs[input++];
      assert.equal(o.side, side);
      return action;
    }));
  }
}

async function play(log, index, seat, changed) {
  const start = rewind(log, seat, changed);
  if (!start) return;
  const { game, input, turn } = start;
  const replies = start.pos.value.find(o => o.side !== seat).legal.length;
  const bots = { p1: opponent, p2: opponent, [seat]: changed ? trial : control };
  for (const side of ['p1', 'p2']) {
    await bots[side].start({ format, side, seed: stream(log.seed, 'duel-' + side) });
  }
  let pos = start.pos, fallbacks = 0;
  while (!pos.done) {
    const orders = [];
    for (const offer of pos.value) {
      const result = await bots[offer.side].decide(offer);
      if (result.fallback) fallbacks++;
      else if (offer.legal.length > 1) assert.equal(result.simulations, nodes);
      assert(offer.legal.includes(result.action));
      orders.push(result.action);
    }
    pos = game.next(orders);
  }
  const record = pos.value;
  replay(record);
  const name = log.seed + '-' + index + (changed ? '-trial' : '-base');
  writeFileSync(join(out, name + '.json.gz'), gzipSync(JSON.stringify(record)));
  const score = record.winner === 'tie' ? .5 : Number(record.winner === seat);
  return { score, turn, input, replies, fallbacks, orders: record.inputs.slice(input) };
}

let inspected = 0;
try {
  // Interleave sources. Select at most one ending per original seed and
  // alternate the controlled seat. Never choose by the original winner.
  outer: for (let offset = 0; offset < Math.max(...sources.map(s => s.pairs)); offset++) {
    for (const { path, seed: first, pairs } of sources) {
      if (offset >= pairs) continue;
      const seed = first + offset;
      const seat = rows.length % 2 ? 'p2' : 'p1';
      inspected++;
      for (const index of seed % 2 ? [2, 1] : [1, 2]) {
        const log = JSON.parse(gunzipSync(readFileSync(join(path, seed + '-' + index + '.json.gz'))));
        assert(log.format === format && log.seed === seed && log.revision === REVISION);
        if (log.events.filter(s => s.startsWith('|faint|')).length < 10) continue;
        const a = await play(log, index, seat, false);
        if (!a) continue;
        const b = await play(log, index, seat, true);
        assert(b && b.turn === a.turn && b.input === a.input);
        const changed = JSON.stringify(a.orders) !== JSON.stringify(b.orders);
        assert(changed || a.score === b.score);
        assert.equal(a.orders.find(([s]) => s !== seat)[1], b.orders.find(([s]) => s !== seat)[1]);
        const row = { seed, index, seat, turn: a.turn, replies: a.replies, control: a.score, trial: b.score, changed,
          fallbacks: [a.fallbacks, b.fallbacks] };
        rows.push(row);
        appendFileSync(join(out, 'endings.jsonl'), JSON.stringify(row) + '\n');
        if (rows.length % 50 === 0) console.log('Verified', rows.length, 'pairs in', inspected, 'seeds');
        break;
      }
      if (rows.length === maximum) break outer;
    }
  }
} finally {
  for (const bot of [control, trial, opponent]) bot.stop();
}
const count = rows.length;
assert(count && (count === maximum || limit === 'all'), 'Insufficient eligible seeds');
const stats = pairedStats(rows.map(r => [r.trial, 1 - r.control]));
const sum = f => rows.reduce((n, r) => n + Number(f(r)), 0);
const report = { revision: REVISION, format, nodes, worlds, inspected,
  sources: sources.map(({seed, pairs}) => ({seed, pairs})),
  pairs: count, verifiedReplays: 2 * count, changed: sum(r => r.changed),
  forcedReply: sum(r => r.replies === 1), control: sum(r => r.control)/count, trial: sum(r => r.trial)/count,
  delta: stats.margin, delta95: stats.margin95, improved: stats.aheadPairs,
  worsened: stats.behindPairs, equal: stats.evenPairs,
  fallbacks: [0, 1].map(i => sum(r => r.fallbacks[i])) };
writeFileSync(join(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
console.log(report);
