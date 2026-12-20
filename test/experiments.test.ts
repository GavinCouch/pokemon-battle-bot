import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { matchedComparison, pairedStats } from '../src/statistics';

const root = join(__dirname, '../../benchmarks/stage-5');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const lines = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));

for (const dir of readdirSync(root, {recursive: true, encoding: 'utf8'})) {
  if (dir.startsWith('habits/observations/') && dir.endsWith('.json')) {
    test('check public behavior analysis in ' + dir, () => {
      const row = read(join(root, dir));
      const source = row.opponent === 'search' ? 'guided-vs-search'
        : row.opponent === 'foul' ? 'foul' : 'fixed/' + row.opponent;
      const raw = read(join(root, source, 'summary.json'));
      assert.equal(row.games, raw.games);
      assert.equal(row.seed, raw.seed);
      assert.equal(row.revision, raw.revision);
      assert.equal(row.opponent, raw.playerB.name);
      assert.equal(row.bins.length, 8);
      let total = 0, flagged = 0;
      for (const [index, bin] of row.bins.entries()) {
        assert.equal(bin.attackSamples, index);
        assert(bin.attacked + bin.switched + bin.tera <= bin.decisions);
        assert(bin.previousAttack <= bin.predicted && bin.predicted <= bin.decisions);
        assert(bin.repeated <= Math.min(bin.attacked, bin.previousAttack));
        assert(bin.topPower <= Math.min(bin.predicted, bin.attacked));
        if (index) flagged += bin.decisions;
        total += bin.decisions;
      }
      assert(total <= Math.min(raw.playerA.decisions, raw.playerB.decisions));
      assert(row.gamesFlagged <= Math.min(flagged, row.games));
    });
  }
  if (dir.endsWith('/change.json')) {
    test('recalculate matched changes in ' + dir, () => {
      const path = join(root, dir, '..');
      const get = (version: string) => lines(join(path, version, 'pairs.jsonl'));
      const before = read(join(path, 'base/summary.json'));
      const after = read(join(path, 'trial/summary.json'));
      const {format, revision, seed, budgetMs} = before;
      assert.equal(before.playerB.name, after.playerB.name);
      for (const key of ['format', 'revision', 'seed', 'budgetMs', 'pairs']) {
        assert.equal(before[key], after[key]);
      }
      assert.deepEqual(read(join(root, dir)), {format, revision, seed, budgetMs, opponent: before.playerB.name,
        ...matchedComparison(get('base'), get('trial'))});
    });
  }
  if (!dir.endsWith('/outcomes.jsonl')) continue;
  test('recalculate paired disguise effects in ' + dir, () => {
    const path = join(root, dir, '..');
    const rows = lines(join(root, dir));
    const report = read(join(path, 'summary.json'));
    const n = rows.length;
    assert.equal(n, report.pairs);
    assert.equal(report.verifiedReplays, 2 * n);
    let previous = report.first - 1;
    for (const [index, row] of rows.entries()) {
      assert.equal(row.seat, index % 2 ? 'p2' : 'p1');
      assert(Number.isSafeInteger(row.seed) && row.seed > previous);
      assert(row.checked <= row.alerts && row.checked >= 0);
      if (!row.changed) assert.equal(row.control, row.trial);
      previous = row.seed;
    }
    assert.equal(previous - report.first + 1, report.examined);
    const sum = (key: string) => rows.reduce((s, r) => s + Number(r[key]), 0);
    assert.equal(sum('alerts'), report.inferred);
    assert.equal(sum('checked'), report.checked);
    assert.equal(sum('changed'), report.changedGames);
    assert.equal(sum('control') / n, report.control);
    assert.equal(sum('trial') / n, report.trial);
    const paired = pairedStats(rows.map(r => [r.trial, 1 - r.control]));
    assert.equal(report.delta, paired.margin);
    assert.deepEqual(report.delta95, paired.margin95);
    assert.equal(report.improved, paired.aheadPairs);
    assert.equal(report.worsened, paired.behindPairs);
    assert.equal(report.unchangedScore, paired.evenPairs);
    const identity = join(path, 'identity.json');
    assert(existsSync(identity));
    const audit = read(identity);
    assert.equal(audit.first, report.first);
    assert.equal(audit.games, report.pairs);
    assert.equal(audit.revision, report.revision);
    assert.equal(audit.wrong, 0);
    assert.equal(report.stratified, dir.includes('/stratified/'));
    assert.equal(audit.identified + audit.wrong, report.inferred);
    assert.equal(audit.identified + audit.ignored, audit.disguised);
    assert.equal(audit.identified, Object.values<number>(audit.forms).reduce((a,b) => a+b, 0));
    assert(audit.evaluated >= audit.disguised);
  });
}
