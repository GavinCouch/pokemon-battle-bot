import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync, gunzipSync } from 'node:zlib';
import { match, replay, stream, type Replay, type Side } from './battle';
import { competitor, type Competitor, type Decision, type Settings } from './competitor';
import { checkData, FORMAT, REVISION } from './data';
import { current, ouStats } from './freshness';
import { rules, testFixture, type OUPool } from './formats';
import { benchmarkInputs } from './benchmark-inputs';
import { pairedStats, timing } from './statistics';

interface Config {
  pool?: OUPool;
  fixtureSeeds?: number[];
  format: string;
  a: Settings;
  b: Settings;
  dir: string;
  seed: number;
  pairs: number;
  workers: number;
  trace: boolean;
  keep: string;
  resume: boolean;
}

interface Totals {
  durations: number[];
  fallbacks: number;
  nodes: number;
}

interface GameResult {
  score: number;
  turns: number;
  unavailable: number;
  events: Record<string, number>;
}

interface Row {
  seed: number;
  games: GameResult[];
}

interface Chunk {
  restored: number;
  rows: Row[];
  a: Totals;
  b: Totals;
}

// Publish complete files only. The replay is the commit point for each
// game. Interrupted temporary files are ignored, never scored.
export function publish(
  path: string,
  data: string | Buffer,
  options?: { link?: typeof linkSync; allowLockFallback?: boolean },
) {
  const link = options?.link ?? linkSync;
  const allowLockFallback = options?.allowLockFallback ?? process.platform === 'win32';
  const tmp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, data, { flag: 'wx' });
  try {
    if (process.platform === 'win32' || allowLockFallback) publishWithLock(tmp, path, link, allowLockFallback);
    else link(tmp, path);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

// Every Windows publisher must hold the same guard. Otherwise a hard link
// could appear after the fallback checks the destination but before rename.
function publishWithLock(tmp: string, path: string, link: typeof linkSync, allowFallback: boolean) {
  const guard = path + '.publish.lock';
  const fd = openSync(guard, 'wx');
  try {
    try {
      link(tmp, path);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (!allowFallback || (code !== 'EPERM' && code !== 'EXDEV' && code !== 'ENOSYS')) throw err;
      if (lstatSync(path, { throwIfNoEntry: false })) {
        throw Object.assign(new Error(`EEXIST: file already exists, publish '${path}'`), { code: 'EEXIST' });
      }
      renameSync(tmp, path);
    }
  } finally {
    closeSync(fd);
    unlinkSync(guard);
  }
}

function save(path: string, value: unknown) {
  publish(path, JSON.stringify(value, null, 2) + '\n');
}

// Select a held-out pair of lineups independently from the battle and player
// RNG streams. Keep the exact, ordered selection in the run identity so a
// resumed game cannot silently switch teams. The players see neither seed.
export function parseFixtureSeeds(text: string, pairs: number, pool?: OUPool): number[] {
  assert(pool, 'Fixture seeds require an explicit OU team pool');
  const seeds: unknown = JSON.parse(text);
  assert(Array.isArray(seeds) && seeds.length === pairs, 'Expected one fixture seed per pair');
  let previous = -1;
  for (const seed of seeds) {
    assert(Number.isSafeInteger(seed) && seed > previous, 'Use strictly increasing fixture seeds');
    testFixture(seed, pool);
    previous = seed;
  }
  return seeds;
}

function lineup(config: Config, seed: number) {
  if (!config.fixtureSeeds) return testFixture(seed, config.pool);
  const fixtureSeed = config.fixtureSeeds[seed - config.seed];
  assert(fixtureSeed !== undefined && config.pool, 'Missing registered fixture');
  return testFixture(fixtureSeed, config.pool);
}

function prepare(config: Config, current: string | null) {
  const file = join(config.dir, 'run.json');
  const inputs = benchmarkInputs(config.format, config.a, config.b);
  const identity = createHash('sha256').update(JSON.stringify({
    format: config.format, revision: REVISION, seed: config.seed, pairs: config.pairs,
    inputs, pool: config.pool, fixtureSeeds: config.fixtureSeeds, a: config.a, b: config.b, trace: config.trace, keep: config.keep,
    node: process.version, cpu: cpus()[0]?.model,
  })).digest('hex');
  if (config.resume) {
    assert(config.trace && config.keep === 'all', 'Resume requires --trace and --keep all');
    assert(!existsSync(join(config.dir, 'summary.json')), 'Benchmark is already complete');
    const previous = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(previous.identity, identity, 'Must resume the original matchup and settings');
    assert(Number.isSafeInteger(previous.start), 'Invalid run timestamp');
    assert.deepEqual(previous.inputs, inputs, 'Changed worker inputs');
    return { start: Number(previous.start), checkedAt: previous.checkedAt as string | null, inputs };
  }
  mkdirSync(dirname(config.dir), { recursive: true });
  mkdirSync(config.dir);
  const run = { start: Date.now(), checkedAt: current, identity, inputs };
  if (config.trace && config.keep === 'all') save(file, run);
  return run;
}

async function runGame(config: Config, seed: number, swap: boolean,
    bots: Record<'a' | 'b', Competitor>, chunk: Chunk): Promise<GameResult> {
  const side = swap ? { p1: 'b', p2: 'a' } as const : { p1: 'a', p2: 'b' } as const;
  const players = { p1: config[side.p1].name, p2: config[side.p2].name };
  const path = join(config.dir, String(seed) + (swap ? '-2' : '-1'));
  if (config.resume && existsSync(path + '.json.gz')) {
    const read = (suffix: string) => JSON.parse(gunzipSync(readFileSync(path + suffix)).toString());
    const log: Replay = read('.json.gz');
    assert.equal(log.seed, seed);
    assert.equal(log.format, config.format);
    if (config.format === 'gen9ou') assert.deepEqual(log.fixture, lineup(config, seed));
    assert.deepEqual(log.players, players);
    replay(log);
    const trace: { side: Side; decision: Decision; ms: number }[] = read('.trace.json.gz');
    assert(Array.isArray(trace) && trace.length === log.inputs.length);
    for (const [i, input] of log.inputs.entries()) {
      const { side: seat, decision, ms } = trace[i];
      assert.deepEqual([seat, decision.action], input, 'Trace diverged from the replay');
      assert(Number.isFinite(ms) && ms >= 0, 'Invalid decision time');
      assert(Number.isSafeInteger(decision.nodes ?? 0) && (decision.nodes ?? 0) >= 0);
      const stats = chunk[side[input[0]]];
      stats.durations.push(ms);
      stats.fallbacks += Number(!!decision.fallback);
      stats.nodes += decision.nodes ?? 0;
    }
    chunk.restored++;
    return result(log, side);
  }
  if (config.resume && existsSync(path + '.trace.json.gz')) {
    renameSync(path + '.trace.json.gz', path + '.' + randomUUID() + '.partial.gz');
  }
  for (const s of ['p1', 'p2'] as const) {
    await bots[side[s]].start({ side: s, format: config.format, seed: stream(seed, s + '-bot') });
  }
  const game = match(seed, players, config.format, config.pool ? lineup(config, seed) : undefined);
  const trace: { side: Side; decision: Decision; ms: number }[] = [];
  let log: Replay;
  try {
    let turn = game.next();
    while (!turn.done) {
      const actions: string[] = [];
      for (const offer of turn.value) {
        const key = side[offer.side];
        const start = performance.now();
        const decision = await bots[key].decide(offer);
        const ms = performance.now() - start;
        const stats = chunk[key];
        stats.durations.push(ms);
        stats.fallbacks += Number(!!decision.fallback);
        stats.nodes += decision.nodes ?? 0;
        if (config.trace) trace.push({ side: offer.side, decision, ms });
        actions.push(decision.action);
      }
      turn = game.next(actions);
    }
    log = turn.value;
  } finally {
    game.return(undefined as never);
  }
  const score = log.winner === 'tie' ? .5 : side[log.winner] === 'a' ? 1 : 0;
  const keep = config.keep === 'all' || (config.keep === 'losses' && score === 0);
  const data = gzipSync(JSON.stringify(log), { level: 1 });
  if (keep) {
    if (config.trace) publish(path + '.trace.json.gz', gzipSync(JSON.stringify(trace)));
    publish(path + '.json.gz', data);
  }
  replay(JSON.parse(gunzipSync(keep ? readFileSync(path + '.json.gz') : data).toString()));
  return result(log, side);
}

function result(log: Replay, side: Record<Side, 'a' | 'b'>): GameResult {
  const score = log.winner === 'tie' ? .5 : side[log.winner] === 'a' ? 1 : 0;
  const events: Record<string, number> = {};
  for (const line of log.events) {
    const [, kind, who] = line.split('|');
    if (!['-miss', '-crit', '-terastallize', 'faint', 'switch'].includes(kind)) continue;
    const target = who?.slice(0, 2);
    if (target !== 'p1' && target !== 'p2') continue;
    const k = side[target] + '.' + kind.replace(/^-/, '');
    events[k] = (events[k] ?? 0) + 1;
  }
  return { score, turns: log.turns, unavailable: log.unavailable, events };
}

async function runWorker(config: Config, index: number) {
  const stats = (): Totals => ({ durations: [], fallbacks: 0, nodes: 0 });
  const chunk: Chunk = { restored: 0, rows: [], a: stats(), b: stats() };
  const a = competitor(config.a);
  let b: Competitor | undefined;
  try {
    b = competitor(config.b);
    for (let i = index; i < config.pairs; i += config.workers) {
      const seed = config.seed + i;
      const games: GameResult[] = [];
      for (const swap of [false, true]) {
        try {
          games.push(await runGame(config, seed, swap, { a, b }, chunk));
        } catch (error) {
          throw Error('Failed seed ' + seed + ', swap ' + swap + '\n' + (error as Error).stack);
        }
      }
      chunk.rows.push({ seed, games });
      parentPort!.postMessage('pair');
    }
    parentPort!.postMessage(chunk);
  } finally {
    a.stop();
    b?.stop();
  }
}

export async function benchmark(args: string[]) {
  const { values: v } = parseArgs({ args, options: {
    a: { type: 'string', default: 'damage' }, b: { type: 'string', default: 'random' },
    'a-command': { type: 'string' }, 'b-command': { type: 'string' },
    format: { type: 'string', default: FORMAT },
    'ou-teams': { type: 'string' }, 'ou-fixture-seeds': { type: 'string' },
    budget: { type: 'string', default: '1000' },
    pairs: { type: 'string', default: '10' }, workers: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' }, out: { type: 'string' },
    resume: { type: 'boolean', default: false },
    current: { type: 'boolean', default: false }, trace: { type: 'boolean', default: false },
    keep: { type: 'string', default: 'all' },
  } });
  const budgetMs = Number(v.budget);
  const pairs = Number(v.pairs), seed = Number(v.seed), workers = Number(v.workers);
  assert([budgetMs, pairs, workers].every(n => Number.isSafeInteger(n) && n > 0));
  assert(Number.isSafeInteger(seed) && seed >= 0 && Number.isSafeInteger(seed + pairs));
  assert(v.a !== v.b && [v.a, v.b].every(s => /^[\w.-]{1,80}$/.test(s)), 'Use distinct player labels');
  assert(['all', 'losses', 'none'].includes(v.keep));
  const teamPool = v['ou-teams'];
  if (teamPool !== undefined) {
    assert(v.format === 'gen9ou' && (teamPool === 'extended' || teamPool === 'mixed'),
      'Choose extended or mixed teams for Gen 9 OU only');
    if (v['ou-fixture-seeds'] === undefined) testFixture(seed + pairs - 1, teamPool);
  }
  const config: Config = {
    pool: teamPool,
    fixtureSeeds: v['ou-fixture-seeds'] === undefined ? undefined :
      parseFixtureSeeds(readFileSync(v['ou-fixture-seeds'], 'utf8'), pairs, teamPool),
    format: rules(v.format).format,
    a: { name: v.a, command: v['a-command'] && JSON.parse(v['a-command']), budgetMs },
    b: { name: v.b, command: v['b-command'] && JSON.parse(v['b-command']), budgetMs },
    dir: v.out ?? join('runs', new Date().toISOString().replaceAll(':', '-')),
    resume: v.resume, pairs, seed, workers: Math.min(workers, pairs), trace: v.trace, keep: v.keep,
  };
  if (!v.current) checkData();
  const latest = v.current ? (await current(config.format)).checkedAt : null;
  const { checkedAt, start: firstStart, inputs } = prepare(config, latest);
  const start = performance.now();
  let completed = 0;
  const pool: Worker[] = [];
  let chunks: Chunk[];
  try {
    chunks = await Promise.all(Array.from({ length: config.workers }, (_, index) =>
      new Promise<Chunk>((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: { config, index } });
        pool.push(worker);
        let result: Chunk | undefined;
        worker.on('message', message => {
          if (message !== 'pair') { result = message; return; }
          completed++;
          if (completed % Math.min(50, pairs) === 0 || completed === pairs) {
            console.error('Verified ' + completed + '/' + pairs + ' pairs in ' +
              ((performance.now() - start) / 1000).toFixed(1) + ' s');
          }
        });
        worker.once('error', reject);
        worker.once('exit', code => code === 0 && result ? resolve(result) : reject(Error('Worker exited ' + code)));
      })));
  } finally {
    await Promise.all(pool.map(worker => worker.terminate()));
  }
  const rows = chunks.flatMap(x => x.rows).sort((a, b) => a.seed - b.seed);
  assert(rows.length === pairs && rows.every((row, i) => row.seed === seed + i && row.games.length === 2));
  const totals = (key: 'a' | 'b') => ({
    name: config[key].name,
    ...timing(chunks.flatMap(c => c[key].durations), budgetMs),
    fallbacks: chunks.reduce((sum, c) => sum + c[key].fallbacks, 0),
    nodes: chunks.reduce((sum, c) => sum + c[key].nodes, 0),
  });
  const games = rows.flatMap(r => r.games);
  assert.deepEqual(benchmarkInputs(config.format, config.a, config.b), inputs, 'Inputs changed during benchmark');
  const report = {
    inputs,
    ...(config.fixtureSeeds && { fixtureSeeds: config.fixtureSeeds }),
    ...rules(config.format), revision: REVISION, checkedAt,
    ...(config.format === 'gen9ou' ? { usage: ouStats, pool: config.pool } : {}), seed, pairs, workers: config.workers, budgetMs,
    ...(config.resume && { restoredGames: chunks.reduce((n, c) => n + c.restored, 0),
      resumeCheckedAt: latest, secondsIncludingInterruptions: (Date.now() - firstStart) / 1000 }),
    playerA: totals('a'), playerB: totals('b'), ...pairedStats(rows.map(r => r.games.map(g => g.score))),
    verifiedReplays: games.length, turns: games.reduce((n, g) => n + g.turns, 0),
    unavailable: games.reduce((n, g) => n + g.unavailable, 0),
    cpu: cpus()[0]?.model, node: process.version, nodePeakKiB: process.resourceUsage().maxRSS,
    wallSeconds: Number(((performance.now() - start) / 1000).toFixed(3)),
  };
  const pairsFile = join(config.dir, 'pairs.jsonl');
  const lines = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
  if (config.resume && existsSync(pairsFile)) assert.equal(readFileSync(pairsFile, 'utf8'), lines);
  else publish(pairsFile, lines);
  save(join(config.dir, 'summary.json'), report);
  console.log(JSON.stringify(report, null, 2));
}

if (!isMainThread && workerData?.config) {
  runWorker(workerData.config, workerData.index).catch(e => { throw e; });
} else if (require.main === module) {
  benchmark(process.argv.slice(2)).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
