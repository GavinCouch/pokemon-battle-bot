// Optional offline diagnostic after npm run build. Example:
// node scripts/reasoning-strata.mjs BLOCK 4 NEW_PRIVATE_DIR 24 6
// No release or training counts. Only an aggregate is printed.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import data from '../dist/src/data.js';
import forks from '../dist/src/reasoning-forks.js';
import stats from '../dist/src/statistics.js';

const [source,amount,out,n='24',m='6',...extra]=process.argv.slice(2);
assert(source && amount && out && !extra.length,
  'Use node scripts/reasoning-strata.mjs BLOCK PAIRS NEW_PRIVATE_DIR [CANDIDATES] [TAKE]');
const block=JSON.parse(readFileSync(join(source,'summary.json')));
const pairs=Number(amount), candidates=Number(n), take=Number(m);
assert(block.revision===data.REVISION && block.format==='gen9ou');
assert(block.pool==='extended' || block.pool==='mixed');
assert(block.verifiedReplays===2*block.pairs && Number.isSafeInteger(block.seed));
assert(Number.isSafeInteger(pairs) && pairs>=1 && pairs<=block.pairs);
assert(Number.isSafeInteger(candidates) && candidates<=256 &&
  Number.isSafeInteger(take) && take>=2 && take<=candidates);
const rows=readFileSync(join(source,'pairs.jsonl'),'utf8').trimEnd().split('\n').map(x=>JSON.parse(x));
assert(rows.length===block.pairs && rows.every((r,i)=>r.seed===block.seed+i && r.games.length===2));
const check=stats.pairedStats(rows.map(r=>r.games.map(g=>g.score)));
for (const [key,value] of Object.entries(check)) assert.deepEqual(block[key],value);
data.checkData();
const firstTurns=[1,8,16,24];
const protocol={diagnosticOnly:true,revision:data.REVISION,start:block.seed,pool:block.pool,pairs,
  firstTurns,candidates,take,
  selection:'First eligible simultaneous decision at or after the target turn for player A, both seats.',
  strata:'Visible critical, miss or full paralysis before next request in either arm versus all other paired draws.',
  design:'Fixed recorded reply. Sample without replacement within each stratum. Each pair weighs stratum size / (candidates × stratum sample size).',
  scope:'Finite candidate seeds, original hidden roster and damage-policy continuations. No inference about total chance probabilities, skill or release. No training credit.'};
mkdirSync(out,{mode:0o700});
const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
save('protocol.json',protocol);
let selected=0, marked=0, sampledMarked=0, bothStrata=0, corrections=0, delta=0;
const eventPairs={critical:0,miss:0,paralysis:0};
for (const {seed,games} of rows.slice(0,pairs)) {
  const fromTurn=firstTurns[(seed-block.seed)%firstTurns.length];
  for (const [leg,side] of ['p1','p2'].entries()) {
    const get=suffix=>JSON.parse(gunzipSync(readFileSync(join(source,seed+'-'+(leg+1)+suffix+'.json.gz'))));
    const log=get('');
    assert(log.seed===seed && log.players[side]===block.playerA.name &&
      log.players[side==='p1'?'p2':'p1']===block.playerB.name);
    const row=forks.stratifiedReview(log,side,get('.trace'),fromTurn,candidates,take,block.pool);
    assert(games[leg].score===(log.winner==='tie' ? .5 : Number(log.winner===side)));
    appendFileSync(join(out,'cases.jsonl'),JSON.stringify(row)+'\n',{mode:0o600});
    const w=row.window;
    if (!w) continue;
    selected++;
    marked+=w.marked;
    bothStrata+=Number(w.marked>0 && w.marked<candidates);
    delta+=w.weightedDelta;
    for (const pair of w.screens) for (const k of Object.keys(eventPairs)) {
      eventPairs[k]+=Number(pair.played.labels.includes(k) || pair.alternative.labels.includes(k));
    }
    for (const trial of w.trials) {
      sampledMarked+=Number(trial.flag);
      corrections+=trial.played.corrections+trial.alternative.corrections;
    }
  }
}
const report={...protocol,starts:2*pairs,selected,bothStrata,
  screenedPairs:selected*candidates,marked,eventPairs,sampledPairs:selected*take,sampledMarked,
  replayedContinuations:selected*take*2,corrections,
  weightedAlternativeMinusPlayed:selected ? delta/selected : null};
save('summary.json',report);
console.log(JSON.stringify(report,null,2));
