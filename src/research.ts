import { stability } from './stability';
// Local experiment records only. Never run a player command from a report.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVISION } from './data';
import { matchedComparison, pairedStats, type Matchup } from './statistics';

export interface Player {
  name: string;
  budgetMs: number;
  command: string[];
}
export interface Variant {
  id: string;
  seed: number;
  pool: 'extended' | 'mixed' | 'selected' | 'evolved';
  baseline: string;
  candidate: string;
  branch: string;
  a: Player;
  b: Player;
  files: Record<string, string>;
  start: number;
  checkedAt: string | null;
  identity: string;
}
export interface Registry {
  format: 'gen9ou';
  revision: string;
  cpu: string;
  node: string;
  budgetMs: number;
  workers: number;
  pairs: number;
  variants: Variant[];
}

const sha = /^[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;
const integer = (x: number) => Number.isSafeInteger(x) && x > 0;

export function identity(r: Registry, v: Variant) {
  const { format, revision, pairs, node, cpu } = r;
  const { seed, pool, a, b } = v;
  return createHash('sha256').update(JSON.stringify({
    format, revision, seed, pairs, pool, a, b, trace: true, keep: 'all', node, cpu,
  })).digest('hex');
}

function sameTrial(x: Variant, y: Variant) {
  for (const k of ['baseline', 'candidate', 'branch', 'a', 'b', 'files'] as const) {
    assert.deepEqual(x[k], y[k], 'Different trial ' + k);
  }
}

export function checkRegistry(r: Registry) {
  assert.equal(r.format, 'gen9ou');
  assert.equal(r.revision, REVISION);
  assert(integer(r.pairs) && r.pairs >= 1000, 'Insufficient independent pairs');
  assert(integer(r.budgetMs) && integer(r.workers) && r.cpu && r.node);
  assert(r.variants.length);
  const names = new Set<string>();
  const seeds = new Set<number>();
  const reference = r.variants[0];
  const teams = r.variants.filter(v => v.pool === 'selected' || v.pool === 'evolved');
  if (teams.length) {
    const selected = teams.find(v => v.pool === 'selected');
    const evolved = teams.find(v => v.pool === 'evolved');
    assert(teams.length === 2 && selected && evolved, 'Need both arms of the team trial');
    assert.equal(selected.seed, evolved.seed);
    assert.deepEqual(selected.a.command, selected.b.command, 'Unequal team pilots');
    sameTrial(selected,evolved);
  }
  for (const v of r.variants) {
    assert(!names.has(v.id) && /^[a-z0-9-]+$/.test(v.id));
    names.add(v.id);
    assert(commit.test(v.baseline) && commit.test(v.candidate));
    assert.equal(v.baseline, reference.baseline);
    assert.deepEqual(v.b, reference.b, 'Baseline changed within block');
    assert(['extended','mixed','selected','evolved'].includes(v.pool));
    assert(integer(v.seed) && Number.isSafeInteger(v.seed+r.pairs));
    assert(integer(v.start));
    if (v.pool !== 'selected') {
      for (let i = 0; i < r.pairs; i++) {
        assert(!seeds.has(v.seed+i), 'Overlapping matchups');
        seeds.add(v.seed+i);
      }
    }
    assert.notEqual(v.a.name, v.b.name);
    for (const p of [v.a, v.b]) {
      assert.equal(p.budgetMs, r.budgetMs, 'Unequal clocks');
      const args = p.command;
      assert(args.length && !args.includes('--nodes'), 'Fixed work is a separate experiment');
      assert(!args.includes('--threads'), 'One default CPU thread per player');
      assert.equal(args.filter(x => x === '--worlds').length, 1);
      assert.equal(args[args.indexOf('--worlds')+1], '8');
      for (const path of args.filter(x => x.includes('/'))) {
        assert(sha.test(v.files[path]), 'Missing digest for ' + path);
      }
    }
    for (const arg of v.b.command.filter(x => x.includes('/'))) {
      assert.equal(v.files[arg],reference.files[arg], 'Baseline file changed');
    }
    assert.equal(identity(r,v), v.identity, 'Settings differ from recorded run');
  }
}

export function checkConfirmation(first: Registry, later: Registry) {
  checkRegistry(first);
  checkRegistry(later);
  for (const k of ['format','revision','cpu','node','budgetMs','workers'] as const) {
    assert.equal(first[k],later[k], 'Changed test conditions');
  }
  for (const y of later.variants) {
    const x = first.variants.find(t => t.id === y.id);
    assert(x, 'No matching screening trial');
    sameTrial(x,y);
    assert.equal(x.pool, y.pool);
    for (const earlier of first.variants) {
      assert(earlier.seed + first.pairs <= y.seed || y.seed + later.pairs <= earlier.seed,
        'Reuse of screening matchups');
    }
  }
}

interface DrawReport {
  revision: string;
  sourceTeams: number;
  sourceRosters: number;
  distinctAcrossManifests: number;
  results: {
    id: string; seed: number; pool: string; pairs: number; teams: number;
    overlaps: number; baseMatches: number; duplicateRosters: number; draws: string;
  }[];
}

export function checkDraws(r: Registry, draws: DrawReport, prior?: Registry) {
  checkRegistry(r);
  if (prior) checkConfirmation(prior, r);
  const trials = (block: Registry) => block.variants.filter(v => v.pool !== 'selected');
  const variants = trials(r);
  const past = prior ? trials(prior).length * prior.pairs : 0;
  assert.equal(draws.revision, r.revision);
  assert.equal(draws.sourceTeams, 20762);
  assert.equal(draws.sourceRosters, 20501);
  assert.equal(draws.distinctAcrossManifests, past + variants.length * r.pairs);
  assert.equal(draws.results.length, variants.length);
  const seen = new Set<string>();
  for (const v of variants) {
    const entry = draws.results.find(x => x.id === v.id);
    assert(entry, 'Missing team audit for ' + v.id);
    assert.equal(entry.pool, v.pool);
    assert.equal(entry.seed, v.seed);
    assert.equal(entry.pairs, r.pairs);
    assert.equal(entry.teams, r.pairs * (v.pool === 'evolved' ? 1 : 2));
    assert.equal(entry.overlaps, 0, 'Exact training or development team in test');
    assert(sha.test(entry.draws) && !seen.has(entry.draws));
    seen.add(entry.draws);
  }
}

const read = (dir: string, name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));

export function verifyRun(registry: Registry, id: string, directory: string) {
  checkRegistry(registry);
  const v = registry.variants.find(x => x.id === id);
  assert(v, 'Unknown experiment');
  const { identity, start, checkedAt } = v;
  assert.deepEqual(read(directory, 'run.json'), { start, checkedAt, identity });
  const s = read(directory, 'summary.json');
  const evidence = ['audit','native','parity'].map(file => read(directory, file + '.json'));
  const [audit,native,parity] = evidence;
  for (const data of [s,...evidence]) {
    assert.equal(data.format, registry.format);
    assert.equal(data.revision, registry.revision);
    assert.equal(data.seed, v.seed);
  }
  for (const key of ['pairs','budgetMs','workers','cpu','node'] as const) {
    assert.equal(s[key], registry[key], key);
  }
  assert.equal(s.pool,v.pool);
  assert.equal(s.checkedAt,v.checkedAt);
  assert.equal(s.playerA.name, v.a.name);
  assert.equal(s.playerB.name, v.b.name);
  assert.equal(audit.player, v.a.name);
  assert.equal(audit.opponent, v.b.name);
  assert.equal(s.verifiedReplays, 2*registry.pairs);
  assert.equal(native.games, s.verifiedReplays);
  assert(native.requests > 0 && native.typeChecks > 0);
  assert.equal(parity.games, s.verifiedReplays);
  assert.equal(parity.mismatches, 0);
  assert.equal(parity.rejections, s.unavailable);
  const lines = readFileSync(join(directory,'pairs.jsonl'),'utf8').trim().split('\n');
  const rows: Matchup[] = [];
  let turns = 0, corrections = 0;
  assert.equal(lines.length, registry.pairs);
  for (const [i,line] of lines.entries()) {
    const row = JSON.parse(line);
    assert.equal(row.seed, v.seed+i);
    assert.equal(row.games.length, 2);
    for (const game of row.games) {
      assert(integer(game.turns) && Number.isSafeInteger(game.unavailable) && game.unavailable >= 0);
      turns += game.turns;
      corrections += game.unavailable;
    }
    rows.push(row);
  }
  assert.equal(turns, s.turns);
  assert.equal(corrections, s.unavailable);
  const result = pairedStats(rows.map(p => p.games.map(g => g.score)));
  for (const [key, expected] of Object.entries(result)) assert.deepEqual(s[key], expected, key);
  for (const [i,p] of [s.playerA,s.playerB].entries()) {
    assert(integer(p.decisions) && Number.isFinite(p.medianMs) && p.medianMs > 0 &&
      p.medianMs<=p.p95Ms && p.p95Ms<=p.maxMs && Number.isFinite(p.maxMs));
    assert(Number.isSafeInteger(p.fallbacks) && p.fallbacks>=0 && p.fallbacks<=p.decisions);
    assert.equal(p.fallbacks===0,audit.fallbackGames[i]===0);
  }
  const clean = !s.playerA.fallbacks && !s.playerB.fallbacks;
  return { id, rows, summary:s, result, clean, team:v.pool==='selected'||v.pool==='evolved' };
}

export type Run = ReturnType<typeof verifyRun>;
export function verdict(r: Run, other?: Run) {
  let lower: number, upper: number;
  if (r.team) {
    assert(other && other.team && other.summary.pool==='evolved' && r.summary.pool==='selected');
    if (!r.clean || !other.clean) return 'review fallbacks';
    const diff = matchedComparison(r.rows, other.rows);
    if (diff.degenerate) return 'degenerate interval';
    [lower,upper] = diff.delta95;
  } else {
    assert(!other);
    if (!r.clean) return 'review fallbacks';
    if (r.result.degenerate) return 'degenerate interval';
    [lower,upper] = r.result.margin95;
  }
  if (lower>0) return 'positive';
  if (upper<0) return 'negative';
  return 'inconclusive';
}

// Two positive tests are necessary. Regression and code review follow.
// Deliberately does not change any branch, checkpoint or user preference.
export function review(block: Registry, id: string, base: string) {
  const load = (tag:string) => verifyRun(block,tag,join(base,tag));
  if (id==='teams') {
    const a = load('teams-selected'), b = load('teams-evolved');
    return {id, ...matchedComparison(a.rows,b.rows), stability:stability(b.rows,a.rows), verdict:verdict(a,b)};
  }
  const trial = load(id);
  assert(!trial.team, 'Review the two team arms together as teams');
  return { id, ...trial.result, stability:stability(trial.rows), verdict:verdict(trial) };
}

if (require.main === module) {
  const [name, id, path, next, verification] = process.argv.slice(2);
  assert(name && id && path && Boolean(next)===Boolean(verification),
    'Pass registry, experiment ID, results root and optionally a second registry and results root');
  const first: Registry = JSON.parse(readFileSync(name,'utf8'));
  const draws = (manifest: string): DrawReport =>
    JSON.parse(readFileSync(manifest.replace(/\.json$/, '-draws.json'), 'utf8'));
  checkDraws(first,draws(name));
  const initial = review(first,id,path);
  if (next && verification) {
    const second: Registry = JSON.parse(readFileSync(next,'utf8'));
    checkDraws(second,draws(next),first);
    const confirmation = review(second,id,verification);
    const eligibleForReview = initial.verdict==='positive' && confirmation.verdict==='positive';
    console.log(JSON.stringify({initial,confirmation,eligibleForReview},null,2));
  } else console.log(JSON.stringify({initial,eligibleForReview:false},null,2));
}
