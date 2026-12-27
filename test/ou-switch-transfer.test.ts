import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const study = JSON.parse(readFileSync('docs/ou-switch-transfer.json','utf8'));
const earlier = JSON.parse(readFileSync('docs/ou-history.json','utf8'));
const close = (x: number,y: number) => assert(Math.abs(x-y)<1e-10);

test('only the disjoint switch panel contributes to the new evaluation', () => {
  const {screen:s,evaluation:e,development:d} = study;
  assert.equal(study.credit,0);
  assert.equal(study.bootstrap,10000);
  assert.deepEqual(study.seeds,earlier.seeds);
  assert.equal(s.ou,466408);
  assert(s.protected >= 1939);
  assert(s.candidates > s.qualified);
  assert.equal(s.qualified-s.previous-s.reused-s.mirror,s.games);
  assert.equal(s.games,21);
  assert.equal(s.bothBelow1800,20);
  assert.equal(s.ambiguous,135);
  assert.equal(s.moves+s.tera+s.switches,e.choices);
  assert.equal(e.choices,1035);
  assert.equal(e.switches,s.switches);
  assert.equal(e.eligible,1010);
  assert.equal(d.choices,earlier.validationChoices);
  assert.equal(d.eligible,8158);
  assert.equal(d.switches,1997);
  assert.equal(study.linear.training,76653);
  assert.equal(study.linear.passed,false);
});

test('the switch signal in development is inconclusive in the independent group', () => {
  const {development:d,evaluation:e} = study;
  const metrics = ['switchNll','switchBrier','allNll','allBrier'];
  for (const item of [d,e]) {
    assert(item.chronology<2e-5);
    let qualifies = true;
    for(const control of ['base','context','swapped','allHeads']){
      for(const metric of metrics){
        const row = item.contrasts[control][metric];
        assert.equal(row.seeds.length,3);
        close(row.change,row.trial-row.control);
        close(row.change,(row.seeds[0]+row.seeds[1]+row.seeds[2])/3);
        assert(row.paired95[0]<=row.change && row.change<=row.paired95[1]);
        assert.equal(row.games,item===e?study.screen.games:earlier.validationGames);
        if(control==='base'||control==='context'){
          qualifies &&= row.games>=20 && row.paired95[1]<0;
          if(item===e) assert(row.paired95[0]<0 && row.paired95[1]>0);
        }
      }
    }
    assert.equal(item.passed,qualifies);
  }
  for(const metric of metrics) {
    close(study.linear.contrasts.previous[metric].control,d.contrasts.base[metric].trial);
    if(metric.startsWith('switch')){
      close(d.contrasts.context[metric].change,earlier.memory.contrasts['previous-context'][metric].change);
    } else {
      close(d.contrasts.base[metric].control,earlier.memory.contrasts['recurrent-calibrated'][metric].control);
    }
  }
  assert.equal(d.passed,true);
  assert.equal(e.passed,false);
});
