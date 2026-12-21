import assert from 'node:assert/strict';
import test from 'node:test';
import {signFlip,stability} from '../src/stability';

test('the matched randomization distribution preserves all ties and both seats',()=>{
  assert.equal(signFlip([0,0,0]),1);
  assert.equal(signFlip([.5,-.5]),1);
  assert.equal(signFlip([.5,.5,.5,.5,.5]),1/16);
  for (const x of [[.25,.5,.25,-.5,0],[.5,-1,-.5,-.25],[0,0,-.25,.75]]) {
    const target=Math.abs(x.reduce((a,b)=>a+b,0));
    let count=0;
    for (let i=0;i<2**x.length;i++) {
      const sum=x.reduce((a,v,k)=>a+((i>>k)&1?v:-v),0);
      count+=Number(Math.abs(sum)>=target);
    }
    assert.equal(signFlip(x),count/(2**x.length));
  }
  assert.throws(()=>signFlip([.1]));
});

test('view scores separately by seat and keep the full team comparison paired',()=>{
  const teams=Array.from({length:1000},(_,i)=>({seed:1000+i,games:[{score:i<900?1:0},{score:0}]}));
  const check=stability(teams);
  assert.equal(check.p1Delta,.4);
  assert.equal(check.p2Delta,-.5);
  assert.equal(check.sections[9].remainingDelta,0);
  assert.equal(check.sections[0].delta,0);
  assert.equal(check.sections[9].delta,-.5);
  assert.equal(stability(teams,teams).signFlipP,1);
  const diff=structuredClone(teams);
  diff[7].games[1].score=.5;
  assert.equal(stability(diff,teams).p2Delta,.0005);
  diff[12].seed++;
  assert.throws(()=>stability(teams,diff),/Different/);
});
