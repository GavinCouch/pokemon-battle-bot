import assert from 'node:assert/strict';

export function quantile(sorted: number[], p: number) {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

export function timing(values: number[], budgetMs: number) {
  const ordered = values.slice().sort((a, b) => a - b);
  const ms = (p: number) => Number(quantile(ordered, p).toFixed(3));
  return {
    decisions: values.length, medianMs: ms(.5), p95Ms: ms(.95), maxMs: ms(1),
    overBudget: ordered.filter(t => t > budgetMs).length,
  };
}

// A row is the two results for player A on the same matchup. Resample
// entire rows, since those results need not be independent. A tie scores ½.
export function pairedStats(pairs: number[][]) {
  assert(pairs.length && pairs.every(p => p.length === 2 && p.every(n => [0, .5, 1].includes(n))));
  const scores = pairs.map(([a, b]) => (a + b) / 2);
  const games = pairs.flat();
  const score = scores.reduce((a, b) => a + b, 0) / scores.length;
  const wins = games.filter(x => x === 1).length;
  const losses = games.filter(x => x === 0).length;
  const ties = games.length - wins - losses;
  const { score95, replicates, degenerate } = bootstrap(scores);
  return {
    games: games.length, wins, ties, losses, score: round(score),
    margin: round(2 * score - 1), score95: score95.map(round),
    margin95: score95.map(s => round(2 * s - 1)), replicates,
    degenerate,
    aheadPairs: scores.filter(s => s > .5).length, evenPairs: scores.filter(s => s === .5).length,
    behindPairs: scores.filter(s => s < .5).length,
  };
}

const round = (n: number) => Number(n.toFixed(6));
function bootstrap(scores: number[]) {
  const replicates = 10_000;
  const samples: number[] = [];
  // Fixed bootstrap stream independent of battle seeds and policies.
  let state = 0x27db597a;
  function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  }
  for (let i = 0; i < replicates; i++) {
    let sum = 0;
    for (let j = 0; j < scores.length; j++) sum += scores[Math.floor(next() * scores.length)];
    samples.push(sum / scores.length);
  }
  samples.sort((a, b) => a - b);
  const score95 = [quantile(samples, .025), quantile(samples, .975)];
  return {score95, replicates, degenerate: samples[0] === samples.at(-1)};
}

export interface Matchup {
  seed: number;
  games: {score: number}[];
}

// Compare two editions against the same opponent on the very same teams.
// One independent observation includes four games (both editions in both
// seats). A rerun can improve one seat and regress the other.
export function matchedComparison(base: Matchup[], trial: Matchup[]) {
  assert(base.length > 0 && base.length === trial.length);
  const seeds = new Set<number>();
  let before = 0, after = 0, improved = 0, worsened = 0;
  const changes = base.map((row, i) => {
    const other = trial[i];
    assert(Number.isSafeInteger(row.seed) && !seeds.has(row.seed) && row.seed === other.seed);
    seeds.add(row.seed);
    assert(row.games.length === 2 && other.games.length === 2);
    let sum = 0;
    for (const seat of [0,1]) {
      const a = row.games[seat].score, b = other.games[seat].score;
      assert([0, .5, 1].includes(a) && [0, .5, 1].includes(b));
      before += a;
      after += b;
      improved += Number(b > a);
      worsened += Number(b < a);
      sum += b - a;
    }
    return sum / 2;
  });
  const games = 2 * base.length;
  const { score95, replicates, degenerate } = bootstrap(changes);
  return {
    pairs: base.length, gamesPerVersion: games, before: round(before/games), after: round(after/games),
    delta: round((after-before)/games), delta95: score95.map(round), replicates, degenerate,
    improved, worsened, same: games - improved - worsened,
    improvedPairs: changes.filter(x => x > 0).length,
    worsenedPairs: changes.filter(x => x < 0).length,
    evenPairs: changes.filter(x => x === 0).length,
  };
}
