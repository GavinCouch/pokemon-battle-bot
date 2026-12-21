// Recompute every displayed interval from archived seat pairs before publishing.
// This report never reads model parameters or starts a simulator.
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,existsSync,mkdirSync,readdirSync } from 'node:fs';
import { dirname,join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import statistics from '../dist/src/statistics.js';
import stability from '../dist/src/stability.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const stats = (key,dir) => {
  assert(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(key),'Expected a local benchmark path');
  return resolve(dir,'benchmarks',key);
};
// Each log row represents a single game. Keep its teammate in the same
// bootstrap unit even if an adapter needed several fallbacks in one leg.
export function fallbackSensitivity(s, matchups, log) {
  const scores = matchups.map(pair=>pair.games.map(g=>g.score));
  const seen = new Set();
  let playerOrders=0, opponentOrders=0, affected=0;
  for (const {seed, side, player, opponent} of log) {
    const i=seed-s.seed;
    assert(Number.isSafeInteger(seed) && matchups[i]?.seed===seed, 'Unknown fallback seed');
    assert(side==='p1' || side==='p2', 'Unknown fallback seat');
    assert([player,opponent].every(n=>Number.isSafeInteger(n) && n>=0) && player+opponent>0, 'Invalid fallback count');
    const key=seed+'-'+side;
    assert(!seen.has(key), 'Duplicate fallback game');
    seen.add(key);
    playerOrders+=player;
    opponentOrders+=opponent;
    if (opponent>0) {
      scores[i][side==='p1'?0:1]=0;
      affected++;
    }
  }
  assert.equal(playerOrders,s.playerA.fallbacks,'Player fallback count');
  assert.equal(opponentOrders,s.playerB.fallbacks,'Opponent fallback count');
  const {score,score95}=statistics.pairedStats(scores);
  return {affected,score,score95};
}

export function checkedRun(dir) {
  const s = JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  const matchups = readFileSync(join(dir,'pairs.jsonl'),'utf8').trim().split('\n').map(row=>JSON.parse(row));
  assert(Number.isSafeInteger(s.seed) && s.pairs >= 1000 && s.pairs === matchups.length);
  assert.equal(s.verifiedReplays,s.pairs*2,'Missing replays');
  assert(s.cpu && s.revision && s.format && Number.isSafeInteger(s.budgetMs));
  for (const p of [s.playerA,s.playerB]) {
    for (const k of ['decisions','medianMs','p95Ms','overBudget','fallbacks']) assert(Number.isFinite(p[k]) && p[k]>=0,k);
  }
  const summary = statistics.pairedStats(matchups.map(({seed,games},i)=>{
    assert.equal(seed,i+s.seed,'Reordered or duplicated pair');
    return games.map(g=>g.score);
  }));
  for (const [k,v] of Object.entries(summary)) assert.deepEqual(s[k],v,k);
  for(const k of ['turns','unavailable']) {
    const result=matchups.reduce((sum,pair)=>sum+pair.games[0][k]+pair.games[1][k],0);
    assert.equal(result,s[k],k);
  }
  const winsBySeat = [0,1].map(i=>matchups.filter(row=>row.games[i].score===1).length);
  const file=join(dir,'fallbacks.jsonl');
  const checked={...s,winsBySeat};
  if (existsSync(file)) {
    const log=readFileSync(file,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));
    const sensitivity=fallbackSensitivity(s,matchups,log);
    if (sensitivity.affected) checked.sensitivity=sensitivity;
  }
  return {summary:checked,matchups};
}

export function compareTeams(parent,trial) {
  const a=checkedRun(parent), b=checkedRun(trial);
  for (const key of ['format','revision','seed','pairs','budgetMs','cpu','workers','node'])
    assert.equal(a.summary[key],b.summary[key],key);
  assert.equal(a.summary.pool,'selected');
  assert.equal(b.summary.pool,'evolved');
  const diff = statistics.matchedComparison(a.matchups,b.matchups);
  assert.equal(diff.before,a.summary.score);
  assert.equal(diff.after,b.summary.score);
  return {parent:a.summary,trial:b.summary,diff};
}

// Seat scores are sufficient to reproduce the paired interval and
// stability checks. Native and replay checks run locally on full records.
export function checkedSeats(data) {
  const {summary:s,checks,scores}=data;
  assert.equal(s.pairs,1000);
  assert.equal(s.verifiedReplays,2*s.pairs);
  assert.equal(s.format,'gen9ou');
  assert.equal(checks.mismatches,0);
  assert.equal(s.unavailable+s.playerA.fallbacks+s.playerB.fallbacks,0);
  assert.deepEqual(checks.requests,[s.playerA.decisions-s.games,s.playerB.decisions-s.games]);
  assert.equal(scores.length,40);
  const points={W:1,D:.5,L:0};
  const pairs=scores.flatMap(line=>{
    assert(/^[WDL]{2}( [WDL]{2}){24}$/.test(line),'Invalid seat scores');
    return line.split(' ').map(pair=>Array.from(pair,c=>points[c]));
  });
  for (const [k,v] of Object.entries(statistics.pairedStats(pairs))) assert.deepEqual(s[k],v,k);
  const st=stability.stability(pairs.map((pair,i)=>({seed:s.seed+i,games:pair.map(score=>({score}))})));
  assert.deepEqual(checks.seatDeltas,[st.p1Delta,st.p2Delta]);
  assert.equal(checks.minLeaveOut,Math.min(...st.sections.map(row=>row.remainingDelta)));
  return {...s,winsBySeat:[0,1].map(seat=>pairs.filter(row=>row[seat]===1).length)};
}

export function rows(dir=root) {
  const records=[];
  const add = (path,type,player,opponent,limit='clock',note='')=>{
    const {summary} = checkedRun(stats(path,dir));
    records.push({path,type,player,opponent,limit,note,...summary});
  };
  const ou = (k,p,q,limit='fixed',note='') => add('stage-6/ou/'+k,'engine',p,q,limit,note);
  const rb = (k,t,p,q,l,n) => add('stage-5/'+k,t,p,q,l,n);
  const optional = (path,...args)=>{
    if(existsSync(stats(path,dir))) add(path,...args);
  };
  for (const [id,title] of [['foul','Foul Play'],['fouler','Fouler Play'],['kakuna','Kakuna'],['alakazam','Alakazam'],['alakazam-strict','Alakazam · strict mask']])
    optional('stage-6/ou/public/'+id,'public','OU search',title,'clock',
      id==='alakazam' ? 'Alakazam needed 226 fallback orders in 207 games. Scoring each as our loss gives 55.00%. See the same teams with a strict mask. Both runs use random Alakazam leads.' :
      id.startsWith('alakazam') ? 'Eight sampled teams with the earlier search engine. CPU adaptation with random leads. The two Alakazam settings use the same seeds.' : '');
  optional('stage-6/ou/public/foul-1s','public','OU search · 16 samples','Foul Play','clock',
    'Earlier search build. Both players exceeded the one-second target on most decisions.');
  for (const [id,title] of [['foul','Foul Play'],['laplace11','Laplace 1.1'],['showdownrl','ShowdownRL'],['chrono','Chronoquazicalar'],['japlace','JaPlace']])
    optional('stage-5/timed/'+id,'public','Guided search',title,'clock',id==='foul' ? 'Three opponent Revival Blessing fallbacks. Counting all three games as our losses gives 64.35%.' : '');
  rb('foul','public','Guided search','Foul Play');
  rb('replies/foul-clock','public','Reply prediction','Foul Play');
  rb('timed/futuresight','public','Guided search','Future Sight');
  add('stage-4/foul','public','Stage 4 search','Foul Play');
  add('stage-4/laplace','public','Stage 4 search','Laplace 1.1');
  for (const [id,name] of [['autobattler','ps-autobattler'],['brain','Showdown Brain'],['taksehi','taksehi / pokemon-ai'],['simple','poke-env Simple'],['power','poke-env MaxBasePower']])
    rb('fixed/'+id,'public','Guided search',name,'fixed','The simulation target is for the search player. The opponent uses its own decision procedure.');
  for (const [id,name] of [['brain-pass','Showdown Brain'],['simple','poke-env Simple']])
    add('stage-6/doubles/'+id,'public','Tactical',name,'direct',id==='brain-pass'?'The adapter corrected the opponent’s empty-slot handling.':'');
  for (const [id,a,b] of [['actor-clock','OU policy and search','Plain search'],['focus-clock','Focused replies','Regular replies'],['transfer-clock','Transferred policy','Plain search']])
    optional('stage-6/ou/guidance/'+id,'engine',a,b);
  for (const [id,a,b] of [
    ['focus','Focused replies','Regular replies'],['speed','Speed inference','Prior sampler'],
    ['actor2000','OU actor 2,000','OU actor 1,000'],['transfer','Transferred policy','Plain search'],
    ['policy250','OU actor 250','Random Battle actor'],['policy750','OU actor 750','Random Battle actor'],
    ['value750','OU evaluator','Random Battle evaluator']])
    optional('stage-6/ou/guidance/'+id,'engine',a,b,'fixed');
  ou('coverage','Expanded set prior','Original set prior','fixed','Two slots on each team come from less common species pools.');
  ou('search','Search','Tactical','clock');
  rb('guided-vs-policy','engine','Guided search','Policy alone');
  rb('guided-vs-search','engine','Guided search','Plain search');
  rb('policy-vs-search','engine','Policy alone','Plain search');
  rb('replies/clock','engine','Reply prediction','Original policy');
  rb('replies/focused','engine','Focused replies','Regular replies','fixed');
  for (const [id,note] of [
    ['focused-clock','Initial test of the opponent exploration schedule.'],
    ['focused-fresh','First matched comparison with the release build.'],
    ['focused-confirm','Independent confirmation with the release build.'],
  ]) optional('stage-5/replies/'+id,'engine','Focused replies','Regular replies','clock',note);
  for (const [id,q] of [['damage','Damage'],['random','Random choices']])
    rb('fixed/'+id,'baseline','Guided search',q,'fixed');
  for (const format of ['gen9ou','gen9randomdoublesbattle','gen9championsrandomdoublesbattle','gen9championsrandombattle',
    ...Array.from({length:8},(_,i)=>'gen'+(8-i)+'randombattle')])
    add('stage-6/formats/'+format,'baseline','Tactical','Damage','direct');
  const variants={
    focus:'Focused replies',attention:'Transformer',puct:'Neural PUCT',mix:'Regret matching',
    information:'Shared information sets',behavior:'Opponent behavior',population:'Population training',
    cfr:'Counterfactual regret',ending:'Endgame solver',dynamics:'Learned dynamics',
    diverse:'Diverse teams',tera:'Paired Tera search',spreads:'EV inference',continuation:'Continuation policy',
    spend:'Learned Tera timing',rosters:'Diverse teams · 1,500',response:'Reply adjustment',
    paired:'Paired root rollouts',evaluator:'OU position evaluator',league:'Policy league',forecast:'Calibrated replies',rotation:'Population · 4,000 updates',
    adaptive:'Adaptive budget',risk:'Position risk',binding:'Trapping source',league4096:'Policy league · 4,096 updates',
    ladder:'Public replay imitation',committee:'OU policy ensemble'
  };
  for (const [block,seed] of [['main-a',110010000],['main-b',111010000]]) {
    const path='research/retest-20261221/'+block+'.json';
    const file=join(dir,'benchmarks',path);
    const record=JSON.parse(readFileSync(file,'utf8'));
    const summary=checkedSeats(record);
    assert.equal(summary.seed,seed);
    assert.equal(record.baseline,'58d10e4df1c7742ffba2408a24ca012309c6eb87');
    const warning=block==='main-a'?' Main missed legal switches on turn 14 of seed 110010596.':'';
    records.push({path,type:'experiment',player:'Focused replies and trap fix',opponent:'Main at 58d10e4',
      limit:'clock',note:'Experimental. This comparison includes a state fix. Both sides passed reconstruction with the corrected checker.'+warning,...summary});
  }
  const contests = readdirSync(stats('research',dir))
    .filter(path=>/^cross-[a-z0-9]+-[a-z0-9]+\.json$/.test(path))
    .map(path=>path.slice(0,-5)).sort();
  for(const block of ['screen','extra','follow-on','league-trial','forecast-trial','budget-trial','lab-trial','ladder-trial','committee-trial','confirmation','extra-confirmation','follow-on-confirmation','league-trial-confirmation','forecast-trial-confirmation','budget-trial-confirmation','lab-trial-confirmation','ladder-trial-confirmation','committee-trial-confirmation',...contests]) {
    const prefix='research/'+block+'/';
    const name=block.endsWith('confirmation')?'Confirmation':'First test';
    const registry=stats('research/'+block,dir)+'.json';
    if (!existsSync(registry)) continue;
    const {variants:trials}=JSON.parse(readFileSync(registry,'utf8'));
    for (const t of trials) {
      const id=t.id;
      if (id.startsWith('teams-') || !existsSync(stats(prefix+id,dir))) continue;
      if (block.startsWith('cross-')) {
        const [a,b] = id.split('-vs-');
        assert(variants[a] && variants[b]);
        add(prefix+id,'experiment',variants[a],variants[b],'clock','Direct comparison between experimental search methods. These are separate from the tests against main.');
        assert.equal(records.at(-1).seed,t.seed);
        continue;
      }
      const opponent='Main at '+t.baseline.slice(0,7);
      add(prefix+id,'experiment',variants[id]??id,opponent,'clock',name+' on new OU teams. Candidate '+t.candidate.slice(0,7)+'. The results describe the registered builds.'+(id==='spreads'?' The initial trap check failed. The native audit used a corrected checker.':''));
      assert.equal(records.at(-1).seed,t.seed);
    }
    if (existsSync(stats(prefix+'teams-evolved',dir)) && existsSync(stats(prefix+'teams-selected',dir))) {
      const {parent,trial,diff}=compareTeams(stats(prefix+'teams-selected',dir),stats(prefix+'teams-evolved',dir));
      records.push({path:prefix.slice(0,-1),type:'teams',player:'Evolved team',opponent:'Selected team',
        limit:'clock',note:name, ...trial,parent,diff});
    }
  }
  assert.equal(new Set(records.map(row=>row.path)).size,records.length);
  return records;
}

export function render(data,template) {
  const slot='<!--RESULTS-->';
  assert.equal(template.split(slot).length,2);
  return template.replace(slot,()=>JSON.stringify(data).replaceAll('<','\\u003c'));
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const data=rows();
  const template=readFileSync(join(root,'scripts/templates/results.html'),'utf8');
  const dest=process.argv[2] || 'runs/results.html';
  mkdirSync(dirname(dest),{recursive:true});
  writeFileSync(dest,render(data,template),{flag:'wx'});
  console.log(data.length,'comparisons verified',dest);
}
