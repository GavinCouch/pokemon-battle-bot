import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pairedStats } from '../src/statistics';

type Game = { score: number; turns: number; unavailable: number };
type Pair = { seed: number; games: [Game, Game] };
type Fallback = { seed: number; side: 'p1' | 'p2'; player: number; opponent: number };
type Drop = { seed: number; side: 'p1' | 'p2'; turn: number; tag: string };

const root = join(__dirname, '../../benchmarks');
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const lines = <T>(path: string): T[] => {
  const data = readFileSync(path, 'utf8').trim();
  return data ? data.split('\n').map(line => JSON.parse(line)) : [];
};

function check(dir: string) {
  const summary = read(join(dir, 'summary.json'));
  const rows = lines<Pair>(join(dir, 'pairs.jsonl'));
  assert.equal(rows.length, summary.pairs);
  const losses = new Map<string, number>();
  let turns = 0, unavailable = 0;
  const scores = rows.map((pair, i) => {
    assert.equal(pair.seed, summary.seed + i);
    return pair.games.map((g, j) => {
      turns += g.turns;
      unavailable += g.unavailable;
      if (g.score === 0) losses.set(pair.seed + '-p' + (j + 1), g.turns);
      return g.score;
    });
  });
  const stats = pairedStats(scores);
  for (const [name, value] of Object.entries(stats)) assert.deepEqual(summary[name], value, name);
  assert.equal(turns, summary.turns);
  assert.equal(summary.verifiedReplays, stats.games);
  for (const name of ['parity', 'native']) {
    const file = join(dir, name + '.json');
    if (!existsSync(file)) continue;
    const checks = read(file);
    for (const key of ['format', 'revision', 'seed', 'games']) assert.equal(checks[key], summary[key]);
    if (name === 'parity') {
      assert.equal(checks.rejections, unavailable);
      assert.equal(checks.mismatches, 0);
      assert(Number.isSafeInteger(checks.messages) && checks.messages >= turns);
    } else {
      assert.equal(checks.requests, summary.playerA.decisions - (summary.format === 'gen9ou' ? stats.games : 0));
      for (const key of ['typeChecks', 'boostChecks', 'hiddenChecks']) {
        assert(Number.isSafeInteger(checks[key]) && checks[key] >= 0);
      }
      assert(checks.typeChecks > 0 && checks.hiddenChecks > 0 && checks.hiddenChecks <= checks.requests);
    }
  }
  assert.equal(unavailable, summary.unavailable);
  if (existsSync(join(dir, 'fallbacks.json'))) {
    const fallback = read(join(dir, 'fallbacks.json'));
    assert.equal(fallback.seed, summary.seed);
    assert.equal(fallback.revision, summary.revision);
    assert.equal(fallback.results.length, 2);
    const total = (counts: Record<string, number>) => Object.values(counts).reduce((n, x) => n + x, 0);
    for (const [i, player] of [summary.playerA, summary.playerB].entries()) {
      const result = fallback.results[i];
      assert.equal(result.player, player.name);
      assert.equal(result.choices, player.fallbacks);
      assert.equal(result.choices, total(result.options));
      assert.equal(result.choices, total(result.requests));
      assert.equal(result.onlyLegal, result.options['1'] ?? 0);
      assert(result.games <= Math.min(result.choices, summary.games));
      assert(result.scoreForA >= 0 && result.scoreForA <= result.games);
      assert(result.forcedSwitch <= result.choices);
    }
  }
  if (!existsSync(join(dir, 'audit.json'))) return;
  const audit = read(join(dir, 'audit.json'));
  assert.equal(audit.seed, summary.seed);
  assert.equal(audit.revision, summary.revision);
  assert.equal(audit.player, summary.playerA.name);
  assert.equal(audit.opponent, summary.playerB.name);
  assert.equal(audit.bins.reduce((s: number, x: { n: number }) => s + x.n, 0), audit.predictions);
  if (existsSync(join(dir, 'calibration.json'))) {
    const cal = read(join(dir, 'calibration.json'));
    assert.equal(cal.seed, audit.seed);
    assert.equal(cal.player, audit.player);
    assert.equal(cal.opponent, audit.opponent);
    assert.equal(cal.revision, audit.revision);
    assert.equal(cal.fitPairs + cal.testPairs, summary.pairs);
    assert.equal(cal.fitPositions + cal.testPositions, audit.predictions);
    assert(cal.slope >= .1 && cal.slope <= 4);
    assert(Math.abs(cal.adjustedBrier - cal.rawBrier - cal.difference) < 1e-12);
    assert(cal.difference95[0] <= cal.difference && cal.difference <= cal.difference95[1]);
  }
  const counts: Record<string, number> = {};
  for (const loss of lines<Drop>(join(dir, 'losses.jsonl'))) {
    const key = loss.seed + '-' + loss.side;
    assert(losses.has(key), 'Wrong or repeated loss ' + key);
    assert(loss.turn >= 0 && loss.turn <= losses.get(key)!);
    counts[loss.tag] = (counts[loss.tag] ?? 0) + 1;
    losses.delete(key);
  }
  assert.equal(losses.size, 0);
  assert.deepEqual(counts, audit.largestDeclineByEvent);
  const file = join(dir, 'fallbacks.jsonl');
  if (!existsSync(file)) return;
  const adjusted = scores.map(row => row.slice());
  const byGame = new Set<string>();
  const used = [0, 0], affected = [0, 0];
  for (const row of lines<Fallback>(file)) {
    const i = row.seed - summary.seed;
    assert.equal(rows[i].seed, row.seed);
    assert(row.side === 'p1' || row.side === 'p2');
    const key = row.seed + '-' + row.side;
    assert(!byGame.has(key));
    byGame.add(key);
    assert(row.player || row.opponent);
    for (const [j, count] of [row.player, row.opponent].entries()) {
      assert(Number.isSafeInteger(count) && count >= 0);
      used[j] += count;
      affected[j] += Number(count > 0);
    }
    if (row.opponent) adjusted[i][Number(row.side === 'p2')] = 0;
  }
  assert.deepEqual(used, [summary.playerA.fallbacks, summary.playerB.fallbacks]);
  assert.deepEqual(affected, audit.fallbackGames);
  assert.deepEqual(pairedStats(adjusted), audit.countingOpponentFallbacksAsLosses);
}

const reports = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('pairs.jsonl'));
test('published paired benchmarks have game-level records', () => assert(reports.length > 0));
for (const file of reports) {
  test('recompute the score, paired interval and counts in ' + file, () => {
    check(join(root, file, '..'));
  });
}
