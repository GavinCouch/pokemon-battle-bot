// Rebuild training rows from finished local, recorded search runs. A policy
// process sees only its player's own observation, before the action is read.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { endianness } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { nativeCommand } = require('../dist/src/models.js');

const [output, cap, salt, ...paths] = process.argv.slice(2);
const limit = Number(cap), seed = Number(salt), width = 2048, columns = width + 19;
assert(output && paths.length && Number.isSafeInteger(seed) && seed >= 0 &&
  Number.isSafeInteger(limit) && limit >= 20 && limit % 20 === 0,
  'Pass OUTPUT PAIRS_PER_RUN (multiple of 20) SEED a@RUN or ab@RUN ...');
assert.equal(endianness(), 'LE');
const seen = new Set();
const jobs = [];
const sources = paths.map((path, index) => {
  const [, seats, dir] = /^(a|b|ab)@(.+)$/.exec(path) || [];
  assert(dir, 'Use a@, b@ or ab@ before each path');
  const bytes = readFileSync(join(dir, 'summary.json'));
  const summary = JSON.parse(bytes);
  assert.equal(summary.format, FORMAT);
  assert.equal(summary.revision, REVISION);
  assert.equal(summary.verifiedReplays, 2 * summary.pairs);
  assert(summary.pairs >= limit);
  for (let i = 0; i < limit; i++) {
    const key = summary.seed + i;
    assert(Number.isSafeInteger(key) && !seen.has(key), 'Duplicate or invalid matchup seed');
    seen.add(key);
    // Shuffle by matchup. Keep both reversed seats on one side of the split.
    const rank = createHash('sha256').update(seed + '/' + key).digest('hex');
    jobs.push({ key, dir, index, rank });
  }
  return { seats, start: summary.seed, players: [summary.playerA.name, summary.playerB.name],
    budgetMs: summary.budgetMs, hash: createHash('sha256').update(bytes).digest('hex') };
});
jobs.sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0);
const commands = Array.from({ length: 14 }, (_, i) => i < 8 ?
  'move ' + (1 + (i >> 1)) + (i % 2 ? ' terastallize' : '') : 'switch ' + (i - 7));
const encoders = Object.fromEntries(['p1', 'p2'].map(side => [side,
  pipePlayer([...nativeCommand('policy'), '--inspect'], 1000)]));
const read = path => JSON.parse(gunzipSync(readFileSync(path)));
let decisions = 0, omitted = 0, work = 0;

async function observe({ key, dir, index }, leg, group) {
  const { seats, players } = sources[index];
  const file = join(dir, key + '-' + (leg + 1));
  const replay = read(file + '.json.gz');
  const trace = read(file + '.trace.json.gz');
  const roles = leg ? { p1: 'b', p2: 'a' } : { p1: 'a', p2: 'b' };
  assert.equal(replay.seed, key);
  assert.equal(replay.format, FORMAT);
  assert.equal(replay.revision, REVISION);
  assert.equal(trace.length, replay.inputs.length);
  for (const side of ['p1', 'p2']) {
    assert.equal(replay.players[side], players[roles[side] === 'a' ? 0 : 1]);
    if (seats.includes(roles[side])) await encoders[side].start({
      format: FORMAT, side, seed: stream(key, side + '-bot'),
    });
  }
  const samples = [];
  const game = match(key, replay.players, FORMAT);
  let step = game.next(), pos = 0;
  while (!step.done) {
    const offers = step.value;
    const features = await Promise.all(offers.map(o =>
      seats.includes(roles[o.side]) ? encoders[o.side].decide(o) : undefined));
    const inputs = offers.map(({ side, legal }, i) => {
      const [owner, action] = replay.inputs[pos];
      const row = trace[pos++];
      assert.equal(owner, side);
      assert.equal(row.side, side);
      assert.equal(row.decision.action, action);
      assert(legal.includes(action));
      if (!features[i]) return action;
      const { probability, simulations, fallback } = row.decision;
      if (legal.length === 1 || fallback) {
        omitted++;
        return action;
      }
      const { mask, inputs } = features[i];
      const choice = commands.indexOf(action);
      assert(Number.isInteger(simulations) && simulations > 0, 'Expected a search teacher');
      assert(probability >= 0 && probability <= 1 && Number.isFinite(probability));
      assert.equal(inputs.length, width);
      assert.deepEqual(mask, commands.map(act => legal.includes(act)));
      assert(mask[choice]);
      samples.push(Float32Array.from([group * 2 + leg, 0, choice, probability,
        ...mask, ...inputs, side === 'p1' ? 1 : -1]));
      decisions++;
      work += simulations;
      return action;
    });
    step = game.next(inputs);
  }
  assert.equal(pos, trace.length);
  assert.equal(step.value.winner, replay.winner);
  assert.deepEqual(step.value.events, replay.events);
  const outcome = replay.winner === 'tie' ? 0 : replay.winner === 'p1' ? 1 : -1;
  return samples.map(row => {
    row[1] = outcome;
    return Buffer.from(row.buffer);
  });
}

const tmp = output + '.' + process.pid + '.tmp';
let fd;
try {
  fd = openSync(tmp, 'wx');
  const meta = { revision: REVISION, format: FORMAT, columns, dtype: '<f4', games: jobs.length * 2,
    kind: 'recorded-search', seed, pairsPerSource: limit, sources };
  writeFileSync(fd, JSON.stringify(meta) + '\n');
  for (const [group, job] of jobs.entries()) {
    for (const leg of [0, 1]) writeFileSync(fd, Buffer.concat(await observe(job, leg, group)));
    if ((group + 1) % 100 === 0) console.error(JSON.stringify({ pairs: group + 1, decisions, omitted, work }));
  }
  linkSync(tmp, output);
  console.log(JSON.stringify({ ...meta, decisions, omitted, work }));
} finally {
  for (const player of Object.values(encoders)) player.stop();
  if (fd !== undefined) {
    closeSync(fd);
    unlinkSync(tmp);
  }
}
