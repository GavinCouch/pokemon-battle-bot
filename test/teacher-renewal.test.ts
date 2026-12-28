import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

// Public aggregates contain one value per fit and assessment panel.
// Pairwise intervals require the private per-game data to regenerate.
const report = JSON.parse(readFileSync('docs/ou-renewal-results.json', 'utf8'));
const arms = ['anchor', 'baseline', 'renewed', 'broad', 'emphasis', 'permuted'];
const comparisons = ['broad-anchor', 'renewed-baseline', 'baseline-anchor', 'broad-renewed',
  'emphasis-broad', 'emphasis-permuted', 'permuted-broad'];
const panels = ['oldcheck', 'newcheck'];

const mean = (a: number[]) => a.reduce((sum, x) => sum + x, 0) / a.length;
function near(a: number, b: number) {
  assert(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) < 1e-9);
}
function bounded(n: number, upper = 1) {
  assert(typeof n === 'number' && n >= 0 && n <= upper);
}
function interval(values: number[]) {
  assert.equal(values.length, 2);
  assert(values.every(Number.isFinite) && values[0] >= -1 && values[1] <= 1 && values[0] <= values[1]);
}

test('the renewed teacher study counts the shared starts once in each paired training arm', () => {
  assert.equal(report.leagueCredit, 0);
  assert.equal(report.release, false);
  const {counts, common} = report;
  const n = [4096,4096,8192,1024,1024];
  assert.deepEqual(Object.keys(counts), ['baseline','renewed','extra', ...panels]);
  Object.keys(counts).forEach((k,i) => {
    const row = counts[k];
    assert.equal(row.attempts, n[i]);
    const r = row.rejected;
    const excluded = Object.keys(r).reduce((sum, why) => {
      assert(['cut','tie','length','nonstandardFinish','switchCycle'].includes(why));
      assert(Number.isSafeInteger(r[why]) && r[why] >= 0);
      return sum+r[why];
    }, 0);
    assert.equal(row.completed, row.attempts-(r.cut ?? 0));
    assert.equal(row.eligible, row.attempts-excluded);
    assert(row.eligible >= .95*row.attempts);
    assert(Number.isSafeInteger(row.searches) && row.searches > 0);
    assert(Number.isSafeInteger(row.states) && row.states >= row.eligible);
    const v = report.replay[k];
    assert.equal(v.cuts,r.cut ?? 0);
    assert.equal(v.replayed+v.failed,row.completed);
    assert(v.rosterChecks <= 2*row.attempts && v.rosterChecks >= 2*(row.attempts-v.failed));
    for (const n of Object.values(v)) assert(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
    assert(v.regenerationChanged <= v.rosterChecks);
    if (!v.failed) assert(v.orders >= row.searches+2*v.replayed && v.events > v.replayed);
  });
  assert.deepEqual(Object.keys(report.replay),Object.keys(counts));
  assert.equal(common.intersection, 4089);
  assert(common.intersection <= Math.min(counts.baseline.eligible, counts.renewed.eligible));
  assert(common.intersection >= counts.baseline.eligible+counts.renewed.eligible-4096);
  assert(common.sameWinner <= common.intersection && common.simultaneousCommon >= common.intersection);
  for (const key of ['averaged','individual','disagreement','oldTarget','newTarget']) {
    const v = common[key];
    bounded(v.old);
    bounded(v.new);
    near(v.new-v.old, v.delta);
    interval(v.paired95);
  }
  for (const time of ['old','new']) {
    near(common.averaged[time], (common.oldTarget[time]+common.newTarget[time])/2);
    assert(common.individual[time] >= common.averaged[time]);
  }
  assert(common.averaged.paired95[1] < 0 && common.disagreement.paired95[0] > 0);
});

test('all seeds use the same update budget and the shuffled control preserves the training sample', () => {
  const {counts,common,fits} = report;
  assert.deepEqual(report.fittingSeeds, [271227,271228,271229]);
  assert.deepEqual(Object.keys(fits), arms.slice(1));
  const matched = 8188+common.intersection;
  for (const name of arms.slice(1)) {
    const rows = fits[name];
    const extra = !['baseline','renewed'].includes(name);
    assert.equal(rows.length,3);
    for (const r of rows) {
      assert.equal(r.games, matched+(extra ? counts.extra.eligible : 0));
      assert.equal(r.states, rows[0].states);
      if (extra) assert.equal(r.states, fits.renewed[0].states+counts.extra.states);
      assert.equal(r.updates, 4800);
      assert(Number.isInteger(r.epoch) && r.epoch > 0 && r.epoch <= 24);
      bounded(r.training);
      bounded(r.selection);
      bounded(r.lateChange);
      near(r.selection-r.training, r.gap);
    }
  }
});

type Score = {game_brier: number, game_log_loss: number, game_accuracy: number, ece: number, exportError: number};
function screen(rows: Record<string,Score[]>, name: string, ci: number[]) {
  interval(ci);
  const [a,b] = name.split('-').map(key => rows[key]);
  const changes = a.map((v,i) => v.game_brier-b[i].game_brier);
  const passed = ci[1] < 0 && Math.max(...changes) < 0 &&
    mean(a.map((v,i) => v.game_log_loss-b[i].game_log_loss)) <= 0 &&
    mean(a.map(v => v.ece)) <= mean(b.map(v => v.ece))+.001;
  return {passed, change: mean(changes)};
}

test('each forecast gate uses both intervals, every fit seed, log loss and calibration', () => {
  assert.deepEqual(Object.keys(report.panels),panels);
  for (const name of panels) {
    const {scores, comparisons: effects} = report.panels[name];
    assert.deepEqual(Object.keys(scores),arms);
    assert.deepEqual(Object.keys(effects),comparisons);
    for (const arm of arms) {
      assert.equal(scores[arm].length,3);
      for (const s of scores[arm]) {
        bounded(s.game_brier);
        bounded(s.ece);
        bounded(s.game_accuracy);
        assert(Number.isFinite(s.game_log_loss) && s.game_log_loss >= 0);
        bounded(s.exportError);
        assert(s.exportError < 5e-6);
      }
    }
    for (const label of comparisons) {
      const diff = effects[label];
      const checked = screen(scores,label,diff.interval);
      near(diff.change,checked.change);
      assert.equal(diff.passed,checked.passed);
    }
  }
  const both = (key: string) => panels.every(k => report.panels[k].comparisons[key].passed);
  assert.deepEqual(report.screening,{
    broad: both('broad-anchor'), teacher: both('renewed-baseline'),
    emphasis: both('emphasis-broad') && both('emphasis-permuted'),
  });
});

test('a single regressing seed, interval touching zero or excess calibration error closes the gate', () => {
  const prior = {game_brier:.2,game_log_loss:.6,game_accuracy:.55,ece:.035,exportError:0};
  const better = {...prior,game_brier:.18};
  const pass = (one: Partial<Score>, hi = -.01) => screen({
    prior:[prior,prior,prior], trial:[better,better,{...better,...one}],
  },'trial-prior',[-.03,hi]).passed;
  assert(pass({}));
  assert(!pass({},0));
  assert(!pass({game_brier:.201}));
  assert(!pass({game_log_loss:.601}));
  assert(!pass({ece:.039}));
});
