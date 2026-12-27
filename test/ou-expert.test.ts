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
