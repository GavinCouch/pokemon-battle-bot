// Exercise a pair of OU checkpoints before putting them into an app.
// Only local player views from disposable Showdown matches reach the models.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT } = require('../dist/src/data.js');
const { checkpoint } = require('../dist/src/models.js');
const argv = process.argv.slice(2);
const fmtIdx = argv.indexOf('--format');
const format = fmtIdx >= 0 ? argv.splice(fmtIdx, 2)[1] : 'gen9ou';
assert(['gen9ou', 'gen9championsou'].includes(format), 'Unsupported format ' + format);
const [actor, critic, folder = join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release')] = argv;
assert(actor && critic, 'Arguments: policy, value and optionally the binary directory [--format gen9ou|gen9championsou]');
const ext = process.platform === 'win32' ? '.exe' : '';
const hybrid = join(folder, 'hybrid' + ext), policy = join(folder, 'policy' + ext);

const rejectCases = format === 'gen9ou' ? [
  ['--policy', actor],
  ['--value', critic],
  ['--ou-policy', checkpoint('policy')],
  ['--ou-value', checkpoint('value')],
  ['--policy', checkpoint('policy'), '--ou-value', critic],
  ['--value', checkpoint('value'), '--ou-policy', actor],
  ['--ou-transfer', '--policy', checkpoint('policy'), '--ou-policy', actor],
] : [
  ['--policy', actor],
  ['--value', critic],
  ['--format', format, '--format-policy', checkpoint('policy')],
  ['--format', format, '--format-value', checkpoint('value')],
  ['--format', format, '--policy', checkpoint('policy'), '--format-value', critic],
  ['--format', format, '--value', checkpoint('value'), '--format-policy', actor],
];
for (const args of rejectCases) {
  const result = spawnSync(hybrid, args, { input: '', encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /format|rules|OU weights|ou-transfer|one policy/i);
}
const flags = format === 'gen9ou'
  ? ['--ou-policy', actor, '--ou-value', critic, '--reply-weight', '0.72', '--stratified', '--nodes', '256', '--worlds', '4']
  : ['--format', format, '--format-policy', actor, '--format-value', critic, '--reply-weight', '0.72', '--stratified', '--nodes', '256', '--worlds', '4'];
const competitors = [[policy, actor, '--format', format], ...[1, 3].map(n => [hybrid, ...flags, '--threads', String(n)])]
  .map(command => pipePlayer(command, 1000));
const players = { p1: 'OU', p2: 'OU' };
let requests = 0;
try {
  for (let seed = 8544200; seed < 8544208; seed++) {
    const side = seed % 2 ? 'p1' : 'p2';
    const input = { side, seed: stream(seed, side + '-bot'), format };
    await Promise.all(competitors.map(player => player.start(input)));
    const game = match(seed, players, format);
    let turn = game.next();
    assert(!turn.done && turn.value[0].view.request.teamPreview);
    while (!turn.done) {
      const own = turn.value.find(o => o.side === side);
      let pick;
      if (own && !own.view.request.teamPreview) {
        const [actorRes, one, three] = await Promise.all(competitors.map(player => player.decide(own)));
        assert(own.legal.includes(actorRes.action));
        assert(own.legal.includes(one.action));
        assert.deepEqual(one, three, 'Fixed simulation results changed with thread count');
        pick = one.action;
        requests++;
      }
      turn = game.next(turn.value.map(o => o.side === side && pick ? pick : o.legal[0]));
    }
  }
  for (const player of competitors) {
    await assert.rejects(async () => player.start({
      format: FORMAT, side: 'p2', seed: stream(891, 'p2-bot'),
    }), /format or rules revision mismatch/);
  }
  assert(requests > 80);
  console.log({ format, requests, threads: [1, 3], wrongFormatRejected: true });
} finally {
  for (const player of competitors) player.stop();
}
