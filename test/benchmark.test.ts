import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { match, play, replay } from '../src/battle';
import { pipePlayer } from '../src/competitor';
import { pairedStats } from '../src/statistics';

const players = { p1: 'damage', p2: 'random' };

test('a player cannot rewrite the referee history, private request, or valid actions', () => {
  const game = match(923, players);
  const turn = game.next();
  assert(!turn.done);
  const [a, b] = turn.value;
  assert.deepEqual(Object.keys(a.view).sort(), ['events', 'request']);
  assert.equal(a.view.request.side.id, a.side);
  assert.equal(b.view.request.side.id, b.side);
  (a.view.events as string[]).push('private');
  assert(!b.view.events.includes('private'));
  (a.legal as string[]).push('win');
  assert.throws(() => game.next(['win', b.legal[0]]), /Invalid action/);
});

test('paired intervals treat a split matchup as one draw and ties score half', () => {
  const split = pairedStats([[1, 0], [0, 1], [.5, .5]]);
  assert.equal(split.ties, 2);
  assert.equal(split.score, .5);
  assert.deepEqual(split.margin95, [0, 0]);
  assert(split.degenerate);
  const mixed = pairedStats([[1, 1], [0, 0], [1, 1], [.5, .5]]);
  assert.equal(mixed.margin, .25);
  assert(mixed.margin95[0] < 0 && mixed.margin95[1] > 0);
  assert.deepEqual(pairedStats([[1, 1], [0, 0], [1, 1], [.5, .5]]), mixed);
});

test('parallel execution preserves old seeded decisions and verifies both sides', t => {
  const dir = mkdtempSync(join(tmpdir(), 'local-pairs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'results');
  const result = JSON.parse(execFileSync(process.execPath, [
    join(__dirname, '../src/benchmark.js'), '--seed', '812', '--pairs', '3',
    '--workers', '2', '--out', output,
  ], { encoding: 'utf8', stdio: 'pipe', timeout: 30_000 }));
  assert.equal(result.games, 6);
  assert.equal(result.verifiedReplays, result.games);
  assert.equal(result.playerA.fallbacks + result.playerB.fallbacks, 0);
  const read = (id: string) => JSON.parse(gunzipSync(readFileSync(join(output, id + '.json.gz'))).toString());
  assert.deepEqual(read('812-1'), play(812, players));
  replay(read('814-2'));
});

test('external player must acknowledge the current request and return an offered action', async t => {
  const game = match(1, players);
  const turn = game.next();
  assert(!turn.done);
  const start = { side: 'p1' as const, format: 'gen9randombattle', seed: '1,2,3,4' as PRNGSeed };
  for (const [id, expected] of [['data.id - 1', /stale/], ['data.id', /invalid choice/]] as const) {
    const worker = pipePlayer([process.execPath, '-e', [
      "require('node:readline').createInterface({input:process.stdin}).on('line', line => {",
      "const data = JSON.parse(line); console.log(JSON.stringify({id: " + id + ", ready:true, action:'win'}));",
      '});',
    ].join('\n')], 10);
    t.after(() => worker.stop());
    await assert.rejects(async () => {
      await worker.start(start);
      await worker.decide(turn.value[0]);
    }, expected);
  }
  game.return(undefined as never);
});

test('resume validates and replays finished games, including a partially saved pair', t => {
  const dir = mkdtempSync(join(tmpdir(), 'resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'records');
  function run(...args: string[]) {
    const stdout = execFileSync(process.execPath, [
      join(__dirname, '../src/benchmark.js'), '--seed', '912', '--pairs', '2', '--out', output, '--trace',
      ...args,
    ], { encoding: 'utf8', stdio: 'pipe', timeout: 30000 });
    return JSON.parse(stdout);
  }
  const recorded = run();
  const path = (name: string) => join(output, name);
  const original = readFileSync(path('pairs.jsonl'), 'utf8');
  assert.throws(() => run('--resume'), /already complete/);
  for (const name of ['summary.json', 'pairs.jsonl', '913-2.json.gz']) rmSync(path(name));
  assert.throws(() => run('--resume', '--budget', '5'), /original matchup/);
  const file = path('912-1.trace.json.gz');
  const trace = readFileSync(file);
  const tampered = JSON.parse(gunzipSync(trace).toString());
  tampered[0].decision.action = 'switch 99';
  writeFileSync(file, gzipSync(JSON.stringify(tampered)));
  assert.throws(() => run('--resume'), /Trace diverged/);
  writeFileSync(file, trace);
  const resumed = run('--resume', '--workers', '2');
  assert.equal(resumed.restoredGames, 3);
  assert.equal(resumed.verifiedReplays, 4);
  assert.equal(resumed.playerA.decisions, recorded.playerA.decisions);
  assert.equal(resumed.playerB.decisions, recorded.playerB.decisions);
  assert.equal(readFileSync(path('pairs.jsonl'), 'utf8'), original);
});

test('resume rejects edited player files even when the command string is unchanged', t => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-bytes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'records');
  const worker = join(dir, 'first-legal.cjs');
  writeFileSync(worker, [
    "require('node:readline').createInterface({ input: process.stdin }).on('line', line => {",
    "const d = JSON.parse(line); console.log(JSON.stringify({ id: d.id, ready: true, action: d.legal?.[0] }));",
    "});",
  ].join('\n'));
  const run = (...args: string[]) => execFileSync(process.execPath, [
    join(__dirname, '../src/benchmark.js'), '--seed', '4651', '--pairs', '1', '--out', output, '--trace',
    '--a', 'first-legal', '--a-command', JSON.stringify([process.execPath, worker]), ...args,
  ], { encoding: 'utf8', stdio: 'pipe', timeout: 30_000 });
  const report = JSON.parse(run());
  assert.equal(report.inputs.a.files.length, 2);
  assert(!JSON.stringify(report.inputs).includes(dir));
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'run.json'), 'utf8')).inputs, report.inputs);
  rmSync(join(output, 'summary.json'));
  writeFileSync(worker, '\n', { flag: 'a' });
  assert.throws(() => run('--resume'), /original matchup/);
});

test('deterministic player verification restores the recorded OU pool and rejects a changed fixture', t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-extended-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'records');
  const worker = [process.execPath, '-e', [
    "require('node:readline').createInterface({input:process.stdin}).on('line', line => {",
    "const d = JSON.parse(line); console.log(JSON.stringify({id:d.id, ready:true, action:d.legal?.[0]}));",
    '});',
  ].join('\n')];
  const run = (...args: string[]) => execFileSync(process.execPath, args, {
    encoding: 'utf8', stdio: 'pipe', timeout: 30_000,
  });
  run(join(__dirname, '../src/benchmark.js'), '--format', 'gen9ou', '--ou-teams', 'extended',
    '--seed', '4652', '--pairs', '1', '--out', output, '--keep', 'all',
    '--a', 'first-legal', '--a-command', JSON.stringify(worker));
  const verify = () => run(join(__dirname, '../../scripts/verify-player.mjs'), output, 'a', ...worker);
  assert.match(verify(), /first-legal/);
  const game = join(output, '4652-2.json.gz');
  const record = JSON.parse(gunzipSync(readFileSync(game)).toString());
  record.fixture.reverse();
  writeFileSync(game, gzipSync(JSON.stringify(record)));
  assert.throws(verify, /Unexpected team fixture/);
});
