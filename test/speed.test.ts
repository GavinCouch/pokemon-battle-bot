import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REVISION } from '../src/data';

const path = 'benchmarks/stage-6/ou/speed/';
for (const name of ['transfer', 'mixed']) {
  test('recalculate move-order evidence from paired ' + name + ' replays', async () => {
    const { speedStatistics } = await import(pathToFileURL(resolve('scripts/speed-stats.mjs')).href);
    const read = (file: string) => readFileSync(path + file, 'utf8');
    const summary = JSON.parse(read(name + '.json'));
    const run = JSON.parse(read('../' + (name === 'mixed' ? 'coverage' : 'guidance/transfer') + '/summary.json'));
    const rows = read(name + '.jsonl').trim().split('\n').map(row => JSON.parse(row));
    assert.equal(summary.revision, REVISION);
    assert.equal(summary.format, 'gen9ou');
    assert.equal(summary.pairs, run.pairs);
    assert.equal(summary.seed, run.seed);
    assert.equal(summary.decisions, run.playerA.decisions - run.games);
    assert.deepEqual(speedStatistics(rows, summary), summary);
    assert.throws(() => speedStatistics(rows.slice(1), summary));
  });
}
