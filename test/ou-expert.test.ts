import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REVISION } from '../src/data';
import { pairedStats, matchedComparison, type Matchup } from '../src/statistics';

const study = JSON.parse(readFileSync('docs/ou-expert.json', 'utf8'));

test('the locked public forecast is selected by validation and never credits the league', () => {
  const { protocol: p, human } = study;
  assert.equal(study.trainingCredit, 0);
  assert.equal(study.development, true);
  assert.equal(study.revision, REVISION);
  assert.equal(study.source, JSON.parse(readFileSync('learning/expert_shards.json','utf8')).revision);
  assert.equal(p.decisions.discarded, 0);
  const folds = ['train', 'validation', 'test'];
  let rows = 0;
  for (const [i, key] of folds.entries()) {
    const group = p.cohorts[key];
    assert.equal(group.games, group.both1800);
    assert(group.fullKO > 0 && group.fullKO <= group.games);
    assert(group.people && group.teams);
    const [move, tera, swap, omitted, missing, count] = p.decisions.counts[i];
    assert.equal(count, group.games);
    assert(omitted > 0);
    assert.equal(missing, 0);
    rows += move + tera + swap;
    if (i===2) {
      assert.equal(human.estimated.n, move+tera+swap);
      assert.equal(human.estimated.games, count);
      assert.equal(human.baseline.n,human.estimated.n);
      assert.equal(human.baseline.games,human.estimated.games);
    }
  }
  assert.equal(rows,p.decisions.rows);
  const minimum = Math.min(...p.training.map((a:{validationNLL:number})=>a.validationNLL));
  const chosen=p.training.filter((a:{sha256:string})=>a.sha256===p.choice);
  assert.equal(chosen.length,1);
  assert.equal(chosen[0].validationNLL,minimum);
  assert.equal(chosen[0].train_games,p.cohorts.train.games);
  assert.equal(chosen[0].train_rows,p.decisions.counts[0][0]+p.decisions.counts[0][1]+p.decisions.counts[0][2]);
  for (const key of ['joint','brier','switch_brier','tera_brier']) {
    const d=human.differences[key];
    assert(Math.abs(human.estimated[key]-human.baseline[key]-d.delta)<1e-5);
    assert(d.interval[0]<=d.delta && d.delta<=d.interval[1]);
    assert(d.interval[1]<0);
  }
  for (const group of ['switch','tera']) {
    assert.equal(human.calibration[group].reduce((s:number,b:{n:number})=>s+b.n,0),human.estimated.n);
  }
  assert(human.parity.max_error<0.0001);
});

test('recompute every OU replay experiment by matchup and compare identical opponents', () => {
  const recorded=new Map<string,Matchup[]>();
  const rivals=new Map<string,string>();
  for(const run of study.trials){
    assert(!recorded.has(run.id));
    const rows:Matchup[]=run.outcomes.split(' ').map((pair:string,i:number)=>{
      assert.match(pair,/^[LDW]{2}$/);
      return {seed:run.seed+i,games:[...pair].map(code=>({score:'LDW'.indexOf(code)/2}))};
    });
    const result=pairedStats(rows.map(m=>m.games.map(g=>g.score)));
    assert.equal(run.verified,result.games);
    assert.equal(run.wins,result.wins);
    assert.equal(run.ties,result.ties);
    assert.equal(run.losses,result.losses);
    assert.equal(run.score,result.score);
    assert.deepEqual(run.score95,result.score95);
    assert.deepEqual(run.fallbackGames,[0,0]);
    assert.equal(run.divergences+run.unavailable+run.rejections,0);
    assert(run.events>run.verified && run.wallSeconds>0);
    for (const seat of [0,1]) {
      assert.equal(run.requests[seat]+run.verified,run.clocks[seat].decisions);
      assert(run.hidden[seat]>0);
    }
    if (!run.id.endsWith('-control') && !run.id.endsWith('-base')) {
      assert(run.inputs.a.files.some((f:{sha256:string})=>f.sha256===study.protocol.choice));
    }
    recorded.set(run.id,rows);
    rivals.set(run.id,JSON.stringify([run.inputs.referee,run.inputs.b,run.pool,run.budget,run.workers,run.player]));
  }
  for(const {a,b,...stats} of study.changes){
    assert.equal(rivals.get(a),rivals.get(b));
    assert.deepEqual(matchedComparison(recorded.get(a)!,recorded.get(b)!),stats);
  }
});

test('every announced imitation rematch keeps the same rival and the same candidate', () => {
  const { protocol, trials, changes } = study;
  assert.equal(trials.length, 9);
  assert.equal(changes.length, 3);
  const hashes = new Set();
  const shifted = protocol.training.find((row: {cohort: string}) => row.cohort === '1900');
  assert(shifted && shifted.sha256 !== protocol.choice);
  for (const [id, seed, rival] of [
    ['same', 271060000, protocol.choice],
    ['shift', 271061000, shifted.sha256],
  ] as const) {
    for (const arm of ['control', 'forecast']) {
      const run = trials.find((row: {id: string}) => row.id === 'repeat/' + id + '-' + arm);
      assert(run);
      assert.equal(run.verified, 1024);
      assert.equal(run.budget, 80);
      assert.equal(run.workers, 16);
      assert.equal(run.seed, seed);
      assert.equal(run.inputs.b.files[1].sha256, rival);
      assert.equal(run.inputs.a.files.some((p: {sha256: string}) => p.sha256 === protocol.choice),
        arm === 'forecast');
      if (arm === 'forecast') hashes.add(run.inputs.a.commandSHA256);
    }
  }
  assert.equal(hashes.size, 1);
});

test('replay training controls match the corrected folds and keep all three seeds', () => {
  const report = JSON.parse(readFileSync('docs/ou-replay-controls.json', 'utf8'));
  const { protocol: p, fits, comparisons } = report;
  assert.equal(report.leagueCredit, 0);
  assert.equal(report.split, 'validation');
  assert.equal(report.testUsed, false);
  assert.equal(report.source, 'ou-public-rows-v2');
  assert.deepEqual(report.checkpoints, [100, 200, 400, 800, 1200, 1600]);
  assert.equal(report.checkpoints.at(-1), p.steps);
  assert.equal(p.batch, 768);
  assert.equal(p.training, 78769);
  assert.equal(p.development, 8448);
  assert.equal(p.games, study.protocol.cohorts.train.games);
  assert.equal(p.both1900, 255);
  assert.equal(p.both2000, 13);
  assert.equal(p.missing, 0);
  assert.equal(p.arms.length, 7);
  assert.equal(new Set(p.seeds).size, 3);
  assert.deepEqual(Object.keys(fits), p.arms);
  for (const arm of p.arms) {
    const fit = fits[arm];
    assert.equal(fit.games.length, 3);
    assert.equal(fit.decisions.length, 3);
    for (const key of ['probePerDecision', 'validationPerDecision']) {
      assert.equal(fit[key].length, report.checkpoints.length);
      assert(fit[key].every((n: number) => n > 0 && Number.isFinite(n)));
    }
  }
  assert(fits.broad.decisions.every((n: number) => n === p.training));
  assert(fits.both.games.every((n: number) => n === p.both1900));
  assert.deepEqual(fits.random.games, fits.both.games);
  assert.equal(comparisons.both_broad.both1900.games, 12);
  assert.equal(comparisons.both_broad.actor2000.games, 8);
  const equal = (x: number, y: number) => assert(Math.abs(x - y) < 2e-7);
  const keys = [...p.arms.slice(1).map((s: string) => s + '_broad'), 'both_random'];
  assert.deepEqual(Object.keys(comparisons), keys);
  for (const key of keys) {
    assert.equal(comparisons[key].joint.games, study.protocol.cohorts.validation.games);
    for (const name of ['joint', 'jointBrier', 'both1900', 'actor2000']) {
      const q = comparisons[key][name];
      assert.equal(q.seeds.length, 3);
      equal(q.current - q.prior, q.change);
      equal(q.seeds.reduce((a: number, b: number) => a + b, 0) / 3, q.change);
      assert(q.paired95[0] <= q.change && q.change <= q.paired95[1]);
      if (key === 'both_random') {
        equal(q.prior, comparisons.random_broad[name].current);
        equal(q.current, comparisons.both_broad[name].current);
      } else {
        equal(q.prior, comparisons.both_broad[name].prior);
      }
    }
  }
});

test('replay frequency comparisons keep paired seeds, validation folds and frozen controls', () => {
  const r = JSON.parse(readFileSync('docs/ou-replay-priors.json', 'utf8'));
  const controls = JSON.parse(readFileSync('docs/ou-replay-controls.json', 'utf8')).protocol;
  assert.equal(r.trainingCredit, 0);
  assert.equal(r.development, true);
  assert.equal(r.revision, REVISION);
  assert.equal(r.source, study.source);
  assert.equal(r.trainingGames, controls.games);
  assert.equal(r.trainingChoices, controls.training);
  assert.equal(r.validationGames, study.protocol.cohorts.validation.games);
  assert.equal(r.validationChoices, controls.development);
  assert.deepEqual(r.seeds, controls.seeds);
  assert.equal(r.updates, controls.steps);
  assert.equal(r.steps.at(-1), r.updates);
  assert.equal(r.batch, controls.batch);
  assert.equal(r.resamples, 10_000);
  assert(r.retainedPositions < r.trainingChoices && r.retainedPositions >= r.trainingGames * 2);
  assert(r.incidence <= r.moves && r.moves <= r.trainingChoices);
  assert.equal(r.unrepresented, 0);
  assert(r.validationMoves > 0 && r.validationMoves < r.validationChoices);
  assert.match(r.poolDigest, /^[a-f0-9]{64}$/);
  assert(r.penaltyFactor > 0 && r.penaltyFactor < 1);
  for (const group of ['positions', 'pools', 'positionsFrozen', 'poolsFrozen']) {
    const items = r.comparisons[group];
    for (const key of Object.keys(items)) {
      for (const metric of ['joint', 'jointBrier', 'moveTop']) {
        const item = items[key][metric];
        assert.equal(item.bySeed.length, r.seeds.length);
        const average = item.bySeed.reduce((a: number, b: number) => a + b, 0) / item.bySeed.length;
        assert(Math.abs(average - item.delta) < 1e-7);
        assert(Math.abs(item.mean - item.control - item.delta) < 1e-7);
        assert(item.paired95[0] <= item.delta && item.delta <= item.paired95[1]);
      }
    }
    if (group.endsWith('Frozen')) {
      const fitted = r.comparisons[group.slice(0, -6)];
      assert.equal(items.pool_broad.joint.control, fitted.joint_broad.joint.control);
    } else {
      const fits = r.curves[group];
      assert.equal(Object.keys(fits).length, group === 'positions' ? 6 : 4);
      for (const key of Object.keys(fits)) {
        for (const fold of ['probe', 'validation']) {
          const values = fits[key][fold];
          assert.equal(values.length, r.steps.length);
          assert(values.every((v: number) => Number.isFinite(v) && v > 0));
        }
      }
    }
    if (group !== 'positions') {
      assert.equal(r.parity[group].models, 4 * r.seeds.length);
      assert.equal(r.parity[group].rowsEach, 1024);
      assert(r.parity[group].maxError < 0.0001);
    }
  }
});

test('the adjacent replay cohort is evaluation only and frozen forecasts match the native player', () => {
  const study = JSON.parse(readFileSync('docs/ou-pairs.json', 'utf8'));
  assert.equal(study.trainingCredit, 0);
  assert.equal(study.revision, REVISION);
  assert.deepEqual(study.seeds, [279005, 279006, 279007]);
  assert.equal(study.trainingGames, 1415);
  assert.equal(study.architecture, 'ou-public-v4');
  const { development: dev, transfer: cross } = study;
  assert.deepEqual([dev.games, dev.targets, dev.informed], [144, 8448, 1646]);
  assert.deepEqual([cross.games, cross.targets, cross.informed], [54, 2255, 533]);
  const c = cross.screening;
  assert.equal(c.qualified, cross.games + c.previous + c.reused);
  assert.equal(c.candidates, c.qualified + c.shortOrInterrupted + c.insufficientPlay +
    c.unrecognizedHealth + c.ambiguousIdentity + c.unsupportedPreviewOrForm + c.tooLong);
  assert.equal(c.ou, 466408);
  for (const fold of [dev, cross]) {
    const { reports, parity } = fold;
    assert.equal(parity.combinations, Object.keys(reports).length * study.seeds.length);
    assert.equal(parity.rowsEach, fold.targets);
    assert(parity.maxError >= 0 && parity.maxError < 0.00001);
    for (const model of Object.keys(reports)) {
      assert.equal(reports[model].joint.games, fold.games);
      for (const k of Object.keys(reports[model])) {
        const v = reports[model][k];
        assert(v.games > 0 && v.games <= fold.games);
        assert.equal(v.bySeed.length, 3);
        const mean = v.bySeed.reduce((a: number, b: number) => a + b, 0) / 3;
        assert(Math.abs(mean - v.delta) < 1e-9);
        assert(Math.abs(v.mean - reports.pool[k].mean - v.delta) < 1e-9);
        assert(v.paired95[0] <= v.delta && v.delta <= v.paired95[1]);
      }
    }
    for (const k of ['switch', 'revealed']) assert(Math.abs(reports.full[k].delta) < 1e-9);
    assert(reports.full.joint.paired95[1] < 0 && reports.full.brier.paired95[1] < 0);
    assert(reports.full.firstTop.paired95[0] > 0);
  }
  assert(dev.reports.partial.joint.paired95[1] < 0);
  assert(dev.reports.inverted.joint.paired95[0] > 0);
  assert(!cross.reports.partial && !cross.reports.inverted);
  assert(cross.reports.broad);
  assert(cross.reports.full.early.paired95[0] <= 0 && cross.reports.full.early.paired95[1] >= 0);
});
