// Offline evidence accounting. Authentication and label provenance require
// independent review. A statistical pass alone cannot release a program.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { matchedComparison, pairedStats, quantile } from './statistics';

export const fieldWeights = { search: .40, public: .25, imitation: .20, adversarial: .15 } as const;
type Group = keyof typeof fieldWeights;
type Mode = 'equal' | 'portfolio';
type Pair = [number,number];
type Subject = { binary: string; config: string };
type Fixture = { seed:number; teams:[string,string]; candidate:Pair };
export type Direct = {
  player: Subject; opponent: Subject; mode:Mode; kind:'champion'|'pokerus'|'proxy';
  hardware:string; revision:string; budgetMs:number; pairs:Fixture[];
  evidence:{ verifiedReplays:number; stateChecks:[number,number]; requests:[number,number];
    mismatches:number; illegal:number; corrections:number; fallbacks:number };
};
export type FieldRow = Fixture & {group:Group; opponent:string; control:Pair};
const groups = Object.keys(fieldWeights) as Group[];
function digest(x:string) {
  assert(typeof x==='string' && /^[0-9a-f]{64}$/.test(x),'Expected SHA-256');
}
function scores(x:Pair) {
  assert(Array.isArray(x) && x.length===2 && [0,.5,1].includes(x[0]) && [0,.5,1].includes(x[1]));
}
function fixture(row:Fixture,seeds:Set<number>,teams:Set<string>,mode:Mode) {
  assert(Number.isSafeInteger(row.seed) && row.seed>=0 && !seeds.has(row.seed),'Repeated or invalid seed');
  seeds.add(row.seed);
  assert(Array.isArray(row.teams) && row.teams.length===2 && row.teams[0]!==row.teams[1]);
  row.teams.forEach(digest);
  // A portfolio may reuse its frozen lineup, never its opponent matchup.
  for (const key of mode==='equal' ? row.teams : [row.teams[1]]) {
    assert(!teams.has(key),'Repeated team'); teams.add(key);
  }
  scores(row.candidate);
}

export function direct(blocks:Direct[],kind:'champion'|'pokerus',mode:Mode,opponent:Subject|null) {
  if (!opponent) return {qualified:false,reason:'No reviewed runnable opponent',games:0};
  assert(blocks.length===2 && (mode==='equal'||mode==='portfolio'));
  const first=blocks[0], seeds=new Set<number>(), teams=new Set<string>();
  const summaries=blocks.map(b=>{
    assert(b.kind===kind && b.mode===mode && b.pairs.length===1000,'Unexpected opponent, mode or block size');
    assert.deepEqual(b.opponent,opponent);
    assert.deepEqual(b.player,first.player);
    assert.notDeepEqual(b.player,b.opponent);
    for(const subject of [b.player,b.opponent]) {digest(subject.binary);digest(subject.config);}
    assert(b.hardware && b.hardware===first.hardware && b.revision===first.revision && /^[0-9a-f]{40}$/.test(b.revision));
    assert(Number.isSafeInteger(b.budgetMs) && b.budgetMs>0 && b.budgetMs<=3000 && b.budgetMs===first.budgetMs);
    const e=b.evidence;
    assert.equal(e.verifiedReplays,2000);
    assert.deepEqual(e.stateChecks,e.requests);
    assert(e.requests.length===2 && e.requests.every(n=>Number.isSafeInteger(n)&&n>=2000));
    assert([e.illegal,e.corrections,e.mismatches,e.fallbacks].every(n=>n===0));
    return pairedStats(b.pairs.map(row=>{fixture(row,seeds,teams,mode);return row.candidate;}));
  });
  const qualified=summaries.every(s=>s.score95[0]>.5 && (kind==='champion'||s.score>=.55));
  return {qualified,games:4000,summaries,scope:'Statistical gate only. Requires independent source, isolation, clock, freshness and CI review.'};
}

// Commit the roster, opponents and independent matchups before looking at
// outcomes. The caller retains the signed-off manifest outside the scorer.
export function fieldPlan(rows:Omit<FieldRow,'candidate'|'control'>[]) {
  return createHash('sha256').update(JSON.stringify(rows.map(r=>[r.group,r.seed,r.teams,r.opponent]))).digest('hex');
}
export function field(rows: FieldRow[],manifest:string) {
  assert.equal(fieldPlan(rows),manifest,'Changed field');
  const seeds=new Set<number>(), teams=new Set<string>();
  const membership=new Map<string,Group>();
  for(const row of rows) {
    assert(groups.includes(row.group)); digest(row.opponent);
    assert(!membership.has(row.opponent)||membership.get(row.opponent)===row.group,'Relabeled opponent');
    membership.set(row.opponent,row.group);
    fixture(row,seeds,teams,'equal'); scores(row.control);
  }
  const strata=groups.map(group=>{
    const matches=rows.filter(r=>r.group===group);
    const pairs=(k:'control'|'candidate')=>matches.map(r=>({seed:r.seed,games:r[k].map(score=>({score}))}));
    const delta=matches.map(r=>(r.candidate[0]+r.candidate[1]-r.control[0]-r.control[1])/2);
    return {group,weight:fieldWeights[group],delta,
      report:matches.length?matchedComparison(pairs('control'),pairs('candidate')):null};
  });
  const missing=strata.filter(s=>!s.report).map(s=>s.group);
  const byGroup=strata.map(({group,report})=>({group,report}));
  // Do not silently renormalize a sparse field, or treat missing arms as zero.
  if (missing.length) return {provisional:true,missing,byGroup,weighted:null};
  const point=strata.reduce((s,g)=>s+g.weight*g.delta.reduce((a,b)=>a+b,0)/g.delta.length,0);
  let state=0x2b3ed97;
  const draws=Array.from({length:10000},()=>strata.reduce((s,g)=>{
    let sum=0;
    for(let j=0;j<g.delta.length;j++){
      state^=state<<13;state^=state>>>17;state^=state<<5;
      sum+=g.delta[Math.floor((state>>>0)*g.delta.length/4294967296)];
    }
    return s+g.weight*sum/g.delta.length;
  },0)).sort((a,b)=>a-b);
  return {provisional:false,missing,byGroup,
    weighted:{delta:point,interval:[quantile(draws,.025),quantile(draws,.975)]}};
}
