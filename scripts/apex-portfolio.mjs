// Small local two-generation tournament. Recipes only. Never read the
// benchmark pool or condition the selected portfolio on an opponent.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import pilots from '../dist/src/models.js';
import teams from '../dist/src/formats.js';
import builder from '../dist/src/lineup-evolution.js';
import inputs from '../dist/src/benchmark-inputs.js';
import tournament from '../learning/team_tournament.cjs';
import stats from '../dist/src/statistics.js';
import data from '../dist/src/data.js';
const [out,flag]=process.argv.slice(2);
assert(out && (!flag||flag==='--resume'));
const cmd=[...pilots.nativeCommand('hybrid','gen9ou'),'--nodes','128','--worlds','4','--threads','1'];
const budgetMs=50;
const parents=[0,1], donors=[2,3,4,5], rounds=2;
const identify=()=>inputs.benchmarkInputs('gen9ou',{name:'search',command:cmd},{name:'search',command:cmd});
const sha=x=>createHash('sha256').update(x).digest('hex');
const pilot=identify();
const spec={revision:data.REVISION,pilot,budgetMs,parents,donors,rounds,
  runner:sha(readFileSync(new URL(import.meta.url))),
  generator:sha(readFileSync(new URL('../dist/src/lineup-evolution.js',import.meta.url))),
  referee:sha(readFileSync(new URL('../learning/team_tournament.cjs',import.meta.url))),
  development:[6,7,8,9,10,11,12,13], confirmation:[14,15,16,17,18,19,20,21],
  seed:251190000, trainingCredit:0,diagnosticOnly:true};
const policy=sha(JSON.stringify(spec));
const save=(file,obj)=>writeFileSync(join(out,file),JSON.stringify(obj,null,2)+'\n',{mode:0o600,flag:'wx'});
const read=file=>JSON.parse(readFileSync(join(out,file),'utf8'));
if (flag) assert.deepEqual(read('plan.json'),spec);
else {mkdirSync(out,{mode:0o700});save('plan.json',spec);}
const done=new Set();
let games=0;
async function run(recipe,opponents,seed){
  const cand=builder.assemble(recipe);
  const gauntlet=opponents.map(id=>teams.ouTeam(id));
  assert(!gauntlet.includes(cand) && new Set(gauntlet).size===opponents.length);
  assert.deepEqual(identify(),pilot);
  const file=sha(JSON.stringify({policy,seed,cand,gauntlet}))+'.json';
  if (!existsSync(join(out,file))) {
    const result=await tournament.scoreCandidate({cand,gauntlet,seed,budgetMs,cmd});
    assert.deepEqual(identify(),pilot);
    save(file,{policy,seed,result,checksum:sha(JSON.stringify(result))});
  }
  const saved=read(file);
  const r=saved.result;
  assert(saved.policy===policy && saved.seed===seed && saved.checksum===sha(JSON.stringify(r)));
  assert(r.revision===data.REVISION && r.verifiedReplays===2*opponents.length &&
    r.games===r.verifiedReplays && r.unavailable===0 && r.scores.length===opponents.length);
  assert(r.scores.every(x=>x.length===2 && x.every(y=>[0,.5,1].includes(y))));
  if (!done.has(file)) {done.add(file);games+=r.games;}
  return r.scores;
}
let carry=[];
const selections=[];
for(let round=0;round<rounds;round++){
  const field=builder.lineupCandidates(parents,donors,spec.seed+round,carry);
  const opponents=spec.development.slice(round*4,round*4+4), seed=spec.seed+round*100;
  const rows=[];
  for(const {key} of [...field.parents,...field.children]){
    const pairs=await run(builder.lineage(field,key),opponents,seed);
    pairs.forEach((scores,i)=>rows.push({split:'development',verified:true,policy,budgetMs,
      opponent:opponents[i],seed:seed+i,lineup:key,scores}));
  }
  const selected=builder.survivors(field,rows);
  carry=selected.map(x=>x.recipe);
  selections.push({round,candidates:field.parents.length+field.children.length,selected});
}
if (!existsSync(join(out,'frozen.json'))) save('frozen.json',selections);
assert.deepEqual(read('frozen.json'),selections);
const comparison=[[],[]];
for(let j=0;j<carry.length;j++){
  const opponents=spec.confirmation.filter((_,i)=>i%carry.length===j);
  const seed=spec.seed+1000+100*j;
  for(const [k,r] of [{parent:parents[j],edits:[]},carry[j]].entries()){
    const scores=await run(r,opponents,seed);
    comparison[k].push(...scores.map((pair,i)=>({seed:seed+i,games:pair.map(score=>({score}))})));
  }
}
const summary={diagnosticOnly:true,trainingCredit:0,verifiedUniqueGames:games,
  fixedPilot:policy, confirmation:stats.matchedComparison(...comparison)};
if (!existsSync(join(out,'summary.json'))) save('summary.json',summary);
assert.deepEqual(read('summary.json'),summary);
console.log(JSON.stringify(summary));
