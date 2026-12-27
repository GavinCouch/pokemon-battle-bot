// Create an independent depth study. No replay outcomes or ratings are
// read here. A local exclusions file can protect other reserved previews.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rosterKeys } from './teacher-roster.mjs';

const require = createRequire(import.meta.url);
const { checkData, REVISION } = require('../dist/src/data');
const { teachingFixture, ouTeam } = require('../dist/src/formats');
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => JSON.parse(readFileSync(path));
const [mode, root, previous, blocked] = process.argv.slice(2);
assert(['plan', 'verify'].includes(mode) && root && previous && process.argv.length <= 6,
  'Expected plan|verify OUTPUT ORIGINAL [EXCLUSIONS]');
checkData();

const dir = resolve(root);
if (mode === 'plan') {
  assert(!existsSync(dir), 'Use a new directory');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}
function bind(name, value) {
  const file = join(dir, name + '.json');
  const json = JSON.stringify(value);
  if (mode === 'plan') writeFileSync(file, json, { mode: 0o600, flag: 'wx' });
  else assert.equal(hash(readFileSync(file)), hash(json), 'Changed plan or inputs for ' + name);
  return hash(json);
}

const builds = new Set(), previews = new Set(), seeds = new Set();
function reserve(n) {
  assert(Number.isSafeInteger(n) && n >= 0 && !seeds.has(n), 'Duplicate or invalid seed');
  seeds.add(n);
}
const keys = i => teachingFixture(i).map(k => rosterKeys(ouTeam(k)));
function mark(rows) {
  for (const [build, preview] of rows) {
    builds.add(build);
    previews.add(preview);
  }
}
if (blocked) {
  const extra = read(blocked);
  assert([extra.seeds, extra.builds, extra.previews].every(Array.isArray));
  extra.seeds.forEach(reserve);
  for (const key of [...extra.builds, ...extra.previews]) assert(typeof key === 'string' && /^[a-f0-9]{64}$/.test(key));
  for (const b of extra.builds) builds.add(b);
  for (const p of extra.previews) previews.add(p);
}

const prior = {};
for (const [name, count] of [['train', 4096], ['val', 512]]) {
  const folder = join(previous, name);
  const plan = read(join(folder, 'run.json'));
  // Only identities and digests are used. Include excluded attempts too.
  const raw = readFileSync(join(folder, 'sealed.json'));
  const seal = JSON.parse(raw);
  assert(plan.source === 'teacher-v1' && plan.revision === REVISION && plan.format === 'gen9ou' &&
    !plan.fixtureIds && !plan.practice && plan.games === count && plan.nodes === 6144 && plan.worlds === 8 &&
    seal.rows.length === count && seal.run === hash(JSON.stringify(plan)), 'Unexpected anchor');
  for (const [j, r] of seal.rows.entries()) {
    assert.equal(r.id, plan.seed + j);
    reserve(r.id);
    const rows = keys(r.id);
    assert.deepEqual(rows.map(p => p[0]), r.rosters);
    mark(rows);
  }
  prior[name] = hash(raw);
}
const sets = [], teams = [];
for (const [name, seed, candidate, n, nodes] of [
  ['ordinary', 28120000, 28220000, 4096, 6144],
  ['development', 28130000, 28240000, 768, 16384],
]) {
  const ids = [];
  for (let i = 0; i < n; i++) reserve(seed + i);
  for (let k = candidate; ids.length < n; k++) {
    assert(k < candidate + 3 * n, 'Insufficient unseen teams');
    reserve(k);
    const rosters = keys(k);
    const eligible = rosters[0][1] !== rosters[1][1] &&
      rosters.every(([b,p]) => !builds.has(b) && !previews.has(p));
    if (eligible) ids.push(k);
    teams.push({ seed: k, eligible, rosters });
    mark(rosters);
  }
  sets.push({ name, seed, n, nodes, worlds: 8, hash: bind(name, ids) });
  if (name === 'ordinary') sets.push({
    name: 'deliberate', seed, n: n / 2, nodes: nodes * 2, worlds: 8,
    hash: bind('deliberate', ids.slice(0, n / 2)), repeatOf: name,
  });
}
const digest = bind('full', { revision: REVISION, prior, exclusions: blocked ? hash(readFileSync(blocked)) : null,
  script: hash(readFileSync(new URL(import.meta.url))),
  identities: hash(readFileSync(new URL('./teacher-roster.mjs', import.meta.url))), sets, teams });
if (mode === 'verify') {
  const path = join(dir, 'recheck.json');
  const cert = { digest, uniquePairs: teams.filter(t => t.eligible).length };
  if (existsSync(path)) assert.deepEqual(read(path), cert);
  else writeFileSync(path, JSON.stringify(cert), { mode: 0o600, flag: 'wx' });
}
console.log(mode, digest, sets.map(({name,n}) => [name,n]));
