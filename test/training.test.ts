import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { checkpoint } from '../src/models';

function metadata(kind: 'policy' | 'value') {
  const file = readFileSync(checkpoint(kind));
  return JSON.parse(file.toString('utf8', 8, 8 + Number(file.readBigUInt64LE()))).__metadata__;
}

const dir = join(__dirname, '../../benchmarks/stage-5/training');
function history(file: string) {
  return readFileSync(join(dir, file + '.jsonl'), 'utf8').trim().split('\n').map(row => JSON.parse(row));
}

test('the shipped policy corresponds to the logged PPO training run', () => {
  const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  const policy = metadata('policy');
  assert.equal(Number(policy.seed), config.seed);
  assert.equal(Number(policy.width), config.width);
  const rows = history('training');
  const last = rows.at(-1);
  assert.equal(last.update, config.updates);
  assert.equal(last.games, Number(policy.games));
  assert.equal(last.samples, Number(policy.samples));
  const seats = config.batch * (2 - config.old_fraction);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.samples, row.update * config.horizon * seats);
    assert(row.update > (rows[i - 1]?.update ?? 0));
    assert(row.games >= (rows[i - 1]?.games ?? 0));
    assert(row.cuts >= (rows[i - 1]?.cuts ?? 0) && row.cuts <= row.games);
  }
});

test('the saved evaluator is the best validation epoch by held-out log loss', () => {
  const model = metadata('value');
  const rows = history('value');
  const best = rows.reduce((a, b) => b.log_loss < a.log_loss ? b : a);
  assert.equal(best.epoch, Number(model.epoch));
  const seeds = JSON.parse(model.training_seeds);
  assert.equal(new Set(seeds).size, seeds.length);
  for (const row of rows) {
    assert.equal(row.validation, best.validation);
    assert(row.validation > 0 && row.brier >= 0 && row.brier <= 1);
  }
});
