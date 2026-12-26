import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {direct,field,fieldPlan,type Direct,type FieldRow} from '../src/ou-qualification';
const hash=(x:number)=>createHash('sha256').update(String(x)).digest('hex');
const opponent={binary:hash(-1),config:hash(-2)};
function synthetic(start:number,wins:number):Direct {
  return {kind:'pokerus',mode:'equal',player:{binary:hash(-3),config:hash(-4)},opponent,
    hardware:'fixture',budgetMs:50,revision:'a'.repeat(40),evidence:{verifiedReplays:2000,
      requests:[5000,5300],stateChecks:[5000,5300],mismatches:0,corrections:0,illegal:0,fallbacks:0},
    pairs:Array.from({length:1000},(_,i)=>({seed:start+i,teams:[hash(2*(start+i)),hash(2*(start+i)+1)],
      candidate:i<wins?[1,1]:[0,0]}))};
}
test('no proxy, missing player, overlaps, unfair clocks or failed checks can qualify',()=>{
  assert(!direct([],'pokerus','equal',null).qualified);
  const a=synthetic(0,590), b=synthetic(1000,550);
  const run=(x:Direct)=>direct([a,x],'pokerus','equal',opponent);
  assert(run(b).qualified);
  assert(!run(synthetic(1000,549)).qualified);
  for(const bad of [a,{...b,budgetMs:51},{...b,evidence:{...b.evidence,fallbacks:1}},
      {...b,kind:'proxy' as const},{...b,mode:'portfolio' as const}]) assert.throws(()=>run(bad));
  b.pairs[0].teams[0]=a.pairs[0].teams[1];
  assert.throws(()=>run(b));
});
test('frozen field uses four-game units and never redistributes missing groups',()=>{
  const rows:FieldRow[]=(['search','public','imitation','adversarial'] as const).map((group,i)=>({
    group,seed:i,teams:[hash(i*2),hash(i*2+1)],opponent:hash(-10-i),
    candidate:i?[0,1]:[1,1],control:[0,1]}));
  assert.equal(field([],fieldPlan([])).weighted,null);
  const freeze=fieldPlan(rows);
  assert.equal(field(rows,freeze).weighted?.delta,.2);
  assert.throws(()=>field(rows.slice(1),freeze));
  const lost=rows.slice(1);
  assert.deepEqual(field(lost,fieldPlan(lost)).missing,['search']);
  rows[0].candidate=[0,0];
  assert.equal(field(rows,freeze).weighted?.delta,-.2);
});
