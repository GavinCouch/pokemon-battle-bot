import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync, gunzipSync } from 'node:zlib';
import { match, replay, stream, type Replay, type Side } from './battle';
import { competitor, type Competitor, type Decision, type Settings } from './competitor';
import { checkData, checkUpstream, FORMAT, REVISION } from './data';
import { rules } from './formats';
import { pairedStats, timing } from './statistics';

interface Config {
  format: string;
  a: Settings;
  b: Settings;
  dir: string;
  seed: number;
  pairs: number;
  workers: number;
  trace: boolean;
  keep: string;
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
  rows: Row[];
  a: Totals;
  b: Totals;
}

function save(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

async function runGame(config: Config, seed: number, swap: boolean,
    bots: Record<'a' | 'b', Competitor>, chunk: Chunk): Promise<GameResult> {
  const side = swap ? { p1: 'b', p2: 'a' } as const : { p1: 'a', p2: 'b' } as const;
  const players = { p1: config[side.p1].name, p2: config[side.p2].name };
  const path = join(config.dir, String(seed) + (swap ? '-2' : '-1'));
  for (const s of ['p1', 'p2'] as const) {
    await bots[side[s]].start({ side: s, format: config.format, seed: stream(seed, s + '-bot') });
  }
  const game = match(seed, players, config.format);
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
    writeFileSync(path + '.json.gz', data, { flag: 'wx' });
    if (config.trace) writeFileSync(path + '.trace.json.gz', gzipSync(JSON.stringify(trace)), { flag: 'wx' });
  }
  replay(JSON.parse(gunzipSync(keep ? readFileSync(path + '.json.gz') : data).toString()));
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
  const chunk: Chunk = { rows: [], a: stats(), b: stats() };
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
    budget: { type: 'string', default: '1000' },
    pairs: { type: 'string', default: '10' }, workers: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' }, out: { type: 'string' },
    current: { type: 'boolean', default: false }, trace: { type: 'boolean', default: false },
    keep: { type: 'string', default: 'all' },
  } });
  const budgetMs = Number(v.budget);
  const pairs = Number(v.pairs), seed = Number(v.seed), workers = Number(v.workers);
  assert([budgetMs, pairs, workers].every(n => Number.isSafeInteger(n) && n > 0));
  assert(Number.isSafeInteger(seed) && seed >= 0 && Number.isSafeInteger(seed + pairs));
  assert(v.a !== v.b && [v.a, v.b].every(s => /^[\w.-]{1,80}$/.test(s)), 'Use distinct player labels');
  assert(['all', 'losses', 'none'].includes(v.keep));
  const config: Config = {
    format: rules(v.format).format,
    a: { name: v.a, command: v['a-command'] && JSON.parse(v['a-command']), budgetMs },
    b: { name: v.b, command: v['b-command'] && JSON.parse(v['b-command']), budgetMs },
    dir: v.out ?? join('runs', new Date().toISOString().replaceAll(':', '-')),
    pairs, seed, workers: Math.min(workers, pairs), trace: v.trace, keep: v.keep,
  };
  checkData();
  if (v.current) assert.equal(await checkUpstream(), REVISION, 'Review the new Showdown revision');
  const checkedAt = v.current ? new Date().toISOString() : null;
  const start = performance.now();
  mkdirSync(dirname(config.dir), { recursive: true });
  mkdirSync(config.dir);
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
  const report = {
    ...rules(config.format), revision: REVISION, checkedAt, seed, pairs, workers: config.workers, budgetMs,
    playerA: totals('a'), playerB: totals('b'), ...pairedStats(rows.map(r => r.games.map(g => g.score))),
    verifiedReplays: games.length, turns: games.reduce((n, g) => n + g.turns, 0),
    unavailable: games.reduce((n, g) => n + g.unavailable, 0),
    cpu: cpus()[0]?.model, node: process.version, nodePeakKiB: process.resourceUsage().maxRSS,
    wallSeconds: Number(((performance.now() - start) / 1000).toFixed(3)),
  };
  writeFileSync(join(config.dir, 'pairs.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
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
