import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const evidence = JSON.parse(readFileSync('docs/ou-history.json', 'utf8'));
const original = JSON.parse(readFileSync('docs/ou-forecast.json', 'utf8'));
const close = (a: number, b: number) => assert(Number.isFinite(a) && Math.abs(a-b) < 1e-10);
const joint = ['Nll','Brier'];
type Diff = { change: number; paired95: [number,number]; seeds: number[] };
function contrast(row: Diff) {
  assert.equal(row.seeds.length, 3);
  close(row.change, row.seeds.reduce((a,b)=>a+b, 0)/3);
  assert(row.paired95[0] <= row.change && row.change <= row.paired95[1]);
}

test('extended forecast experiments preserve development-only inputs and scores', () => {
  assert(evidence.development);
  assert.equal(evidence.credit, 0);
  assert.equal(evidence.bootstrap, 10000);
  assert.deepEqual(evidence.seeds, original.seeds);
  assert.equal(evidence.trainingGames, original.trainingGames);
  assert.equal(evidence.trainingChoices, original.trainingChoices);
  assert.equal(evidence.validationGames, original.evaluationGames);
  assert.equal(evidence.validationChoices, original.evaluationChoices);
  for (const metric of joint) {
    const key = 'all'+metric;
    const prior = original.comparisons['online-raw'][key].trial;
    close(evidence.tera.panels.all[metric.toLowerCase()].control,prior);
    close(evidence.memory.contrasts['recurrent-calibrated'][key].control,prior);
  }
});

test('the Tera test preserves the marginals and reports an empty move stratum', () => {
  const {tera: t} = evidence;
  const p = t.panels;
  assert(t.maxMarginalError < 3e-12);
  assert.equal(t.eligible,38720);
  assert.equal(t.activated,1964);
  assert.equal(t.games,evidence.trainingGames);
  assert.equal(p.all.rows,evidence.validationChoices);
  assert.equal(p.all.games,evidence.validationGames);
  assert.equal(p.before.rows+p.after.rows,p.all.rows);
  assert.equal(p.exceptBlast.rows,p.all.rows);
  assert.equal(p.blastTurn,null);
  assert.equal(p.tera.rows,192);
  for(const metric of ['nll','brier']) {
    for (const sample of Object.keys(p)) if (p[sample]) contrast(p[sample][metric].full);
    for (const arm of ['half','reverse','withoutBlast','onlyBlast']) contrast(p.all[metric][arm]);
    close(p.after[metric].full.change,0);
    assert(p.all[metric].full.paired95[0] < 0 && p.all[metric].full.paired95[1] > 0);
  }
  assert.equal(t.primary,false);
  assert.equal(t.passed,t.primary && t.safe);
});

test('the memory comparison retains last-action and negative controls', () => {
  const m = evidence.memory;
  const c = m.contrasts;
  assert(m.maxChronologicalError < 2e-5);
  for (const name of Object.keys(c)) {
    for(const metric of Object.keys(c[name])) contrast(c[name][metric]);
    for(const metric of joint) assert.equal(c[name]['all'+metric].games,evidence.validationGames);
  }
  for (const metric of joint) {
    const all = 'all'+metric;
    close(c['recurrent-previous'][all].change+c['previous-context'][all].change,c['recurrent-context'][all].change);
    assert(c['recurrent-previous'][all].paired95[0] < 0 && c['recurrent-previous'][all].paired95[1] > 0);
    assert(c['recurrent-swap'][all].paired95[1] < 0);
    assert(c['recurrent-reset'][all].paired95[1] < 0);
    assert(c['recurrent-calibrated']['switch'+metric].paired95[1] < 0);
    assert(c['previous-context']['switch'+metric].paired95[1] < 0);
  }
  assert(c['recurrent-calibrated'].allNll.paired95[1] < 0);
  assert(c['recurrent-calibrated'].allBrier.paired95[1] > 0);
  assert.equal(m.primary,false);
  assert.equal(m.long,false);
});
