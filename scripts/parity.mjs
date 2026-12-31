// Compare complete public event streams including faint order, random
// effects, crits, damage rolls as displayed, and the final outcome.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { constructedTeam, isConstructed } = require('../dist/src/formats.js');
const { Teams } = require('#showdown');
const { play, stream } = require('../dist/src/battle.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const ext = process.platform === 'win32' ? '.exe' : '';
const worker = spawn(join(target, 'release', 'parity' + ext), [], { stdio: ['pipe', 'pipe', 'inherit'] });
worker.on('error', e => { throw e; });
const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
const dir = process.argv[2] === '--replays' ? process.argv[3] : undefined;
const summary = dir ? JSON.parse(readFileSync(join(dir, 'summary.json'))) : undefined;
const format = summary?.format ?? (process.argv.includes('--champions-ou') ? 'gen9championsou' :
  process.argv.includes('--ou') ? 'gen9ou' : FORMAT);
assert([FORMAT, 'gen9ou', 'gen9championsou'].includes(format));
if (summary) {
  assert.equal(summary.revision, REVISION);
  assert.equal(summary.pairs * 2, summary.games);
}
const single = process.argv[2] === '--replay' ? process.argv[3] : undefined;
if (process.argv[2] === '--replay') assert(single, 'Specify a compressed replay');
const count = single ? 1 : summary?.games ?? Number(process.argv[2] || 100);
const start = single ? JSON.parse(gunzipSync(readFileSync(single))).seed : summary?.seed ?? Number(process.argv[3] || 912000);
assert(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(start));
let mismatches = 0, messages = 0, rejections = 0;
for (let index = 0; index < count; index++) {
  const seed = start + (dir ? Math.floor(index / 2) : index);
  const file = single ?? (dir && join(dir, seed + (index % 2 ? '-2' : '-1') + '.json.gz'));
  const log = file ? JSON.parse(gunzipSync(readFileSync(file))) : play(seed, { p1: 'damage', p2: 'random' }, undefined, format);
  assert.equal(log.seed, seed);
  assert.equal(log.revision, REVISION);
  assert.equal(log.format, format);
  const game = {
    format, seed: stream(seed, 'battle').slice(5).match(/.{4}/g).map(n => parseInt(n, 16)),
    teams: isConstructed(format) ? log.fixture.map(i => constructedTeam(format, i)) :
      ['p1', 'p2'].map(s => Teams.pack(Teams.generate(format, { seed: stream(seed, s + '-team') }))),
    inputs: log.inputs, unavailable: log.unavailable,
  };
  rejections += log.unavailable;
  worker.stdin.write(JSON.stringify(game) + '\n');
  const next = await lines.next();
  assert(!next.done, 'Native replay stopped unexpectedly');
  const result = JSON.parse(next.value);
  const actual = result.Ok?.filter(line => !line.startsWith('|t:|'));
  if (!isDeepStrictEqual(log.events, actual)) {
    if (++mismatches <= 5) {
      const mismatch = log.events.findIndex((s, j) => s !== actual?.[j]);
      const i = mismatch < 0 ? log.events.length : mismatch;
      console.error({ file, seed, i, showdown: log.events[i], native: result.Err || actual?.[i] });
    }
  }
  messages += log.events.length;
}
worker.stdin.end();
console.log({ dir, format, revision: REVISION, start, count, messages, rejections, mismatches });
if (dir && process.argv.includes('--save')) {
  const result = { format, revision: REVISION, seed: start, games: count, messages, rejections, mismatches };
  writeFileSync(join(dir, 'parity.json'), JSON.stringify(result, null, 2) + '\n');
}
if (mismatches) process.exitCode = 1;
