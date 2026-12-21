// Use a contiguous block of full local traces in original seed order.
// The output never feeds into the match or the league progress counter.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { compare, summarize, verify } from '../dist/src/tera-window.js';
import { competitor } from '../dist/src/competitor.js';
import { REVISION } from '../dist/src/data.js';
import { nativeCommand } from '../dist/src/models.js';

const { values: flags } = parseArgs({ options: {
  source: { type: 'string' }, out: { type: 'string' }, pairs: { type: 'string' },
  verify: { type: 'boolean' },
} });
assert(flags.source && flags.out, 'Pass --source and --out');
const read = path => JSON.parse(readFileSync(path));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const summary = read(join(flags.source, 'summary.json'));
const { format, revision, pool, seed, playerA, playerB } = summary;
assert(format === 'gen9ou' && revision === REVISION && pool === 'extended');
assert(summary.verifiedReplays === 2 * summary.pairs && summary.games === summary.verifiedReplays);
assert(playerA.name !== playerB.name);
const pairs = Number(flags.pairs ?? summary.pairs);
assert(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= summary.pairs);
const rowsPath = flags.out + '.jsonl', reportPath = flags.out + '.json';
const settings = { nodes: 144, worlds: 8, threads: 1 };
const command = [...nativeCommand('hybrid', format), ...Object.entries(settings).flatMap(([k,v]) => ['--' + k, String(v)])];
const meta = {
  format, revision, pool, seed, pairs, player: playerA.name, opponent: playerB.name,
  source: hash(join(flags.source, 'summary.json')), settings,
  artifacts: command.filter(s => s.includes('/')).map(hash),
};
const run = !flags.verify;
const rows = [];
let saved;
if (run) {
  assert(!existsSync(reportPath));
  writeFileSync(rowsPath, JSON.stringify(meta) + '\n', { flag: 'wx' });
} else {
  saved = readFileSync(rowsPath, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(saved.shift(), meta);
  assert.equal(saved.length, 2 * pairs);
}
const bot = () => competitor({ name: 'hybrid', command, budgetMs: 1000 });
const bots = run ? { p1: bot(), p2: bot() } : undefined;
let events = 0;
try {
  for (let i = 0; i < 2 * pairs; i++) {
    const current = seed + Math.floor(i / 2);
    const side = i % 2 ? 'p2' : 'p1';
    const path = join(flags.source, current + '-' + (i % 2 + 1));
    const decode = ext => JSON.parse(gunzipSync(readFileSync(path + ext + '.json.gz')));
    const log = decode(''), trace = decode('.trace');
    assert.equal(log.seed, current);
    assert.equal(log.players[side], playerA.name);
    assert.equal(log.players[side === 'p1' ? 'p2' : 'p1'], playerB.name);
    const row = run ? await compare(log, side, trace, bots) : saved[i];
    assert.equal(row.side, side);
    events += verify(row, { log, trace });
    if (run) appendFileSync(rowsPath, JSON.stringify(row) + '\n');
    rows.push(row);
  }
} finally {
  bots?.p1.stop();
  bots?.p2.stop();
}
const report = { ...meta, events, records: hash(rowsPath), ...summarize(rows, seed) };
if (run) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
else assert.deepEqual(read(reportPath), report);
console.log(JSON.stringify(report, null, 2));
