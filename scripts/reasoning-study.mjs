// Local development blocks only. No acquisition, online play or league writes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { benchmark } = require('../dist/src/benchmark.js');
const { nativeCommand } = require('../dist/src/models.js');
const [root, style, arm, seed, pairs = '24', budget = '20', workers = '3', pool = 'extended', resume] = process.argv.slice(2);
assert(['conventional', 'deceptive', 'noisy', 'desperate', 'conservative', 'adaptive', 'trap', 'stall'].includes(style));
assert(['base', 'reason', 'static', 'speed', 'lines', 'beliefs', 'combined', 'focus', 'clock', 'value', 'actor', 'average', 'guided'].includes(arm));
assert(['extended', 'mixed'].includes(pool));
assert(resume === undefined || resume === '--resume');
assert([seed, pairs, budget, workers].every(n => Number.isSafeInteger(+n) && +n > 0));
const out = join(root, arm + '-' + style);
const base = [...nativeCommand('hybrid', 'gen9ou'), '--worlds', '4', '--threads', '1'];
const a = [...base, ...({base: [], reason: ['--reasoning'], static: ['--reasoning-static'], speed: ['--reasoning', '--speed'],
  value: [], actor: [], average: ['--ou-average'], guided: ['--ou-guided','--ou-beliefs'], lines: ['--ou-lines'], beliefs: ['--ou-beliefs'], focus: ['--focus-replies'], clock:['--ou-adaptive'],
  combined:['--ou-average','--ou-beliefs','--ou-adaptive']})[arm]];
if (arm === 'value' || arm === 'actor') {
  const file=process.env.OU_PILOT;
  assert(file && existsSync(file),'Set OU_PILOT to a local, reviewed OU checkpoint');
  if (arm==='value') {
    a.splice(a.indexOf('--value'),2,'--ou-value',file);
    a.splice(a.indexOf('--ou-transfer'),1);
  } else a[a.indexOf('--ou-policy')+1]=file;
}
const rival = 'scripts/reasoning-rival.mjs';
const b = style === 'conventional' ? base : [process.execPath, rival, style, ...base];
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const meta = JSON.stringify({ style, arm, seed, pairs, budget, workers, pool, a, b,
  engine: hash(base[0]), rival: style === 'conventional' ? null : hash(rival), node: process.version,
  benchmark: hash('dist/src/benchmark.js'), battle: hash('dist/src/battle.js') }, null, 2) + '\n';
mkdirSync(root, { recursive: true });
if (resume) assert.equal(readFileSync(out + '.study.json', 'utf8'), meta);
else {
  assert(!existsSync(out));
  writeFileSync(out + '.study.json', meta, {flag:'wx'});
}
await benchmark(['--a','search','--b','search-reference','--format','gen9ou','--ou-teams',pool,
  '--pairs',pairs,'--budget',budget,'--seed',seed,'--workers',workers,'--trace','--keep','all',
  '--out',out,'--a-command',JSON.stringify(a),'--b-command',JSON.stringify(b), ...(resume ? [resume] : [])]);
