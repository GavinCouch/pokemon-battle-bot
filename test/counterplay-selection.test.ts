import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Teams } from '#showdown';
import { fitness, resistant } from '../src/counterplay';
import { validateOU } from '../src/formats';
import { REVISION } from '../src/data';

const root = join(__dirname, '../..');
const read = (p:string)=>JSON.parse(readFileSync(join(root,p),'utf8'));
const file = (name:string)=>read('benchmarks/research/counterplay/'+name+'.json');
const hash = (s:string|Buffer)=>createHash('sha256').update(s).digest('hex');

test('the counterplay search used the same OU policy and separate team draws',()=>{
  const config=file('config'), selected=read('models/counterplay.json'), parent=read('models/evolution.json');
  assert.deepEqual(selected.config,config);
  assert.equal(config.revision,REVISION);
  assert.equal(config.reference,parent.sha256);
  assert.equal(hash(parent.text),parent.sha256);
  assert.equal(hash(selected.text),selected.sha256);
  assert.equal(hash(readFileSync(join(root,'models/ou/policy.safetensors'))),config.actorHash);
  const team=Teams.import(selected.text)!;
  assert(resistant(team));
  validateOU(team);
  const draws=file('draws'), plan=file('fixtures');
  for (const [path,sha] of Object.entries(plan.files)) {
    if(path.startsWith('models/')) assert.equal(hash(readFileSync(join(root,path))),sha);
  }
  assert.equal(draws.revision,REVISION);
  assert.equal(draws.distinctAcrossManifests,2*plan.pairs);
  assert.equal(draws.results.length,2);
  for (const [i,draw] of draws.results.entries()) {
    assert.equal(draw.overlaps,0);
    assert.equal(draw.pairs,1000);
    assert.equal(draw.seed,plan.variants[i].seed);
  }
});

test('reconstruct all counterplay scores and the two-group selection',()=>{
  const config=file('config');
  let games=0, cuts=0;
  for(let i=0;i<=config.rounds;i++) {
    const final=i===config.rounds;
    const rows=file(final ? 'validation-scores' : 'generation-'+i+'-scores');
    const pairs=final ? config.validationPairs : config.pairs;
    assert.equal(rows.length,final ? 23 : config.count);
    assert.equal(new Set(rows.map((row:{team:string})=>row.team)).size,rows.length);
    let last=1;
    for(const row of rows){
      assert.equal(row.halfPoints.length,pairs);
      const {challenge,ordinary,objective}=fitness(row.halfPoints);
      assert.equal(challenge,row.challenge);
      assert.equal(ordinary,row.ordinary);
      assert.equal(objective,row.objective);
      assert(objective<=last);
      assert(Math.abs(row.score-(challenge+ordinary)/2)<1e-12);
      assert.equal(Math.round(4*pairs*row.score),2*pairs+row.wins-row.losses);
      assert(row.rejections===0 && row.cuts<=2*pairs-row.wins-row.losses);
      last=objective;
      games+=2*pairs;
      cuts+=row.cuts;
    }
    if (final) {
      const {winner,reference,retained}=file('selection');
      assert.deepEqual(rows[0],winner);
      assert.equal(winner.team,read('models/counterplay.json').sha256);
      assert.deepEqual(rows.find((x:{team:string})=>x.team===config.reference),reference);
      assert(winner.challenge>reference.challenge && winner.ordinary>reference.ordinary);
      assert(!retained && reference.cuts===0 && winner.cuts===0);
    }
  }
  assert.equal(games,76160);
  assert.equal(cuts,4);
});
