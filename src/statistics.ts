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
  const round = (n: number) => Number(n.toFixed(6));
  return {
    games: games.length, wins, ties, losses, score: round(score),
    margin: round(2 * score - 1), score95: score95.map(round),
    margin95: score95.map(s => round(2 * s - 1)), replicates,
    degenerate: samples[0] === samples.at(-1),
    aheadPairs: scores.filter(s => s > .5).length, evenPairs: scores.filter(s => s === .5).length,
    behindPairs: scores.filter(s => s < .5).length,
  };
}
