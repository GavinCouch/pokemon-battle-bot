import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { REVISION } from '../src/data';

const dir = join(__dirname, '../../benchmarks/stage-6/ou/learning');
const read = (name: string) => readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n').trim();
const history = (name: string) => read(name + '.jsonl').split('\n').map(row => JSON.parse(row));

function header(name: string) {
  const file = readFileSync(join(dir, 'checkpoints', name + '.safetensors'));
  const sha = createHash('sha256').update(file).digest('hex');
  assert(read('checkpoints/sha256.txt').split('\n').includes(sha + '  ' + name + '.safetensors'));
  const n = Number(file.readBigUInt64LE());
  assert(n > 0 && n < file.length - 8);
  const meta = JSON.parse(file.toString('utf8', 8, n + 8)).__metadata__;
  assert.equal(meta.revision, REVISION);
  assert.equal(meta.format, 'gen9ou');
  return meta;
}

test('OU training reports match the archived actors and game totals', () => {
  const config = JSON.parse(read('config.json'));
  const rows = history('training');
  const batch = config.horizon * config.batch * (2 - config.old_fraction);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.samples, row.update * batch);
    assert(row.update <= config.updates);
    assert(row.update > (rows[i - 1]?.update ?? 0));
    assert(row.games >= (rows[i - 1]?.games ?? 0));
    assert(row.cuts >= (rows[i - 1]?.cuts ?? 0) && row.cuts <= row.games);
  }
  for (const step of [250, 750]) {
    const row = rows.find(r => r.update === step);
    const model = header('step-' + step);
    assert.equal(model.architecture, 'shared-v2');
    assert.equal(Number(model.seed), config.seed);
    assert.equal(Number(model.width), config.width);
    assert.equal(Number(model.samples), row.samples);
    assert.equal(Number(model.games), row.games);
  }
  const unique = new Set<string>();
  for (const row of history('comparisons')) {
    const id = [row.seed, row.reference, row.candidate].join('/');
    assert(!unique.has(id));
    unique.add(id);
    const n = row.wins + row.losses + row.cuts + row.ties;
    assert.equal(n, row.pairs * 2);
    assert.equal(row.score, (row.wins + .5 * (row.cuts + row.ties)) / n);
    assert(row.score >= row.score95[0] && row.score <= row.score95[1]);
  }
});

test('OU value holdout accounts for every saved position', () => {
  const meta = header('ou-v1');
  assert.equal(meta.architecture, 'value-v1');
  const games = history('value-games').at(-1);
  const steps = history('value-training');
  assert.equal(games.games, 200000);
  const best = steps.reduce((a, b) => b.log_loss < a.log_loss ? b : a);
  assert.equal(best.epoch, Number(meta.epoch));
  for (const row of steps) {
    assert.equal(row.validation + Number(meta.samples), games.states);
    assert(row.brier > 0 && row.brier < 1 && row.accuracy >= 0 && row.accuracy <= 1);
  }
});
