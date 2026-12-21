import assert from 'node:assert/strict';
import type { Matchup } from './statistics';

// Two-sided matched randomization diagnostic. Conditional on the size of
// the effect on each matchup, exchange the two policies (or complete team
// arms) as a unit. A change in sign does not split up the two seats.
export function signFlip(effects: number[]) {
  assert(effects.length && effects.length<=10000);
  const votes = effects.map(x=>{
    assert(Number.isInteger(x*4) && Math.abs(x)<=1,'Expected quarter-point effects');
    return x*4;
  });
  const observed=Math.abs(votes.reduce((a,b)=>a+b,0));
  if (!observed) return 1;
  // dp[j] is the probability of assigning j units of absolute effect
  // to positive signs. Negative units account for the remainder.
  const dp = new Float64Array(4*effects.length+1);
  dp[0]=1;
  let total=0;
  for (const raw of votes) {
    const amount=Math.abs(raw);
    if (!amount) continue;
    total+=amount;
    for (let i=total;i>=0;i--) dp[i]=(dp[i]+(i>=amount?dp[i-amount]:0))/2;
  }
  let tail=0;
  for (let j=0;j<=total;j++) if (Math.abs(2*j-total)>=observed) tail+=dp[j];
  return Math.min(1,tail);
}

const mean = (xs: number[]) => xs.reduce((a,b)=>a+b,0)/xs.length;
const round = (x:number)=>Number(x.toFixed(6));

export function stability(trial: Matchup[], reference?: Matchup[]) {
  assert(trial.length>=10 && (!reference || reference.length===trial.length));
  const scores = (match: Matchup) => {
    assert(match.games.length===2 && match.games.every(g=>[0,.5,1].includes(g.score)));
    return match.games.map(g=>g.score);
  };
  const rows = trial.map((m,i)=>{
    assert.equal(m.seed,trial[0].seed+i);
    const pair=scores(m);
    if (!reference) return pair.map(s=>s-.5);
    assert.equal(m.seed,reference[i].seed,'Different team trials');
    const base=scores(reference[i]);
    return pair.map((s,j)=>s-base[j]);
  });
  const effects=rows.map(mean);
  const total=effects.reduce((a,b)=>a+b,0);
  const sections = Array.from({length:10},(_,j)=>{
    const start=Math.floor(j*trial.length/10),end=Math.floor((j+1)*trial.length/10);
    const section=effects.slice(start,end);
    return {seed:trial[start].seed,pairs:end-start,delta:round(mean(section)),
      remainingDelta:round((total-section.reduce((a,b)=>a+b,0))/(trial.length-section.length))};
  });
  return {against:reference?'matched team control':'even score',
    p1Delta:round(mean(rows.map(p=>p[0]))),p2Delta:round(mean(rows.map(p=>p[1]))),
    signFlipP:signFlip(effects),sections};
}
