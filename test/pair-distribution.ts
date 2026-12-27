import assert from 'node:assert/strict';

// Conditional percentile bootstrap for scores from two seats per matchup.
// Count all ordered draws by score total. This check is independent of the
// sampled referee intervals and never changes the predeclared qualification.
export function pairDistribution(pairs: number[][]) {
  const n = pairs.length;
  assert(n > 0 && n <= 2000 && pairs.every(p => p.length === 2 && p.every(x => [0, .5, 1].includes(x))));
  // An individual pair earns 0 through 4 half-points. Shift by the minimum
  // observed total so that the constant coefficient is always positive.
  const totals = pairs.map(([a, b]) => 2 * (a + b));
  const shift = Math.min(...totals);
  const h = Array<bigint>(Math.max(...totals) - shift + 1).fill(0n);
  for (const t of totals) h[t - shift]++;
  // If H is the observed histogram, Q = H^n. Equating coefficients in
  // H Q' = n H' Q gives the next count using at most four earlier counts.
  const counts = [h[0] ** BigInt(n)];
  for (let k = 1; k <= n * (h.length - 1); k++) {
    let numerator = 0n;
    for (let i = 1; i < h.length && i <= k; i++) {
      numerator += BigInt((n + 1) * i - k) * h[i] * counts[k - i];
    }
    const denominator = BigInt(k) * h[0];
    assert(numerator >= 0n && numerator % denominator === 0n);
    counts.push(numerator / denominator);
  }
  const total = BigInt(n) ** BigInt(n);
  assert.equal(counts.reduce((a, b) => a + b), total);
  function quantile(fortieths: bigint) {
    let sum = 0n;
    for (let i = 0; i < counts.length; i++) {
      sum += counts[i];
      if (40n * sum >= fortieths * total) return (i + shift * n) / (4 * n);
    }
    throw new Error('Incomplete resampling distribution');
  }
  return {counts, offset: shift * n, interval: [quantile(1n), quantile(39n)]};
}
