// Each input row contains a pair count followed by sums for each metric
// before and after observing Speed. Bootstrap whole paired games.
import assert from 'node:assert/strict';

const metrics = ['speedBrier', 'speedAccuracy', 'itemBrier', 'moveBrier'];

export function speedStatistics(rows, { revision, format, seed, pairs, decisions, uncertain, changed, excluded }) {
  assert(pairs === rows.length && pairs >= 1 && decisions >= uncertain &&
    uncertain >= changed && changed > excluded && excluded >= 0);
  for (const row of rows) {
    assert(row.length === 1 + metrics.length * 2 && row.every(Number.isFinite));
    assert(Number.isSafeInteger(row[0]) && row[0] >= 0);
    for (let j = 0; j < 2; j++) {
      const [speed, correct, item, moves] = row.slice(1 + j * metrics.length);
      const bound = row[0] * 2 + 1e-5;
      assert(speed >= -1e-5 && item >= -1e-5 && speed <= bound && item <= bound);
      assert(Number.isInteger(correct) && correct >= 0 && correct <= row[0]);
      assert(moves >= 0 && moves <= bound * 4);
    }
  }
  const count = changed - excluded;
  assert(count > 0 && count === rows.reduce((s, row) => s + row[0], 0));
  const deltas = metrics.map(() => []);
  let bits = 0x57c0fbea;
  for (let i = 0; i < 10000; i++) {
    const totals = metrics.map(() => 0);
    let n = 0;
    for (let j = 0; j < pairs; j++) {
      bits ^= bits << 13;
      bits ^= bits >>> 17;
      bits ^= bits << 5;
      const row = rows[Math.floor((bits >>> 0) / 2 ** 32 * pairs)];
      n += row[0];
      for (let k = 0; k < metrics.length; k++) totals[k] += row[k + 1 + metrics.length] - row[k + 1];
    }
    if (n) totals.forEach((s, k) => deltas[k].push(s / n));
  }
  const mean = column => rows.reduce((s, row) => s + row[column], 0) / count;
  const report = { revision, format, seed, pairs, decisions, uncertain, changed, excluded, count };
  metrics.forEach((name, j) => {
    const sorted = deltas[j].sort((a, b) => a - b);
    report[name] = { before: mean(j + 1), after: mean(j + 1 + metrics.length),
      delta95: [.025, .975].map(q => sorted[Math.ceil(q * sorted.length) - 1]) };
  });
  return report;
}
