import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { allocate, FIRST_SEED, FIRST_TEAM, loadField, PAIRS, portions, TEAMS } from '../src/field';
import { byStyle } from '../src/field-report';
import { testFixture } from '../src/formats';

test('a field seed has two unique team slots and never wraps',()=>{
  const ids = new Set<number>();
  for (let i=0;i<TEAMS/2;i++) {
    const pair = testFixture(FIRST_SEED+i,'field');
    assert.deepEqual(pair,[FIRST_TEAM+2*i,FIRST_TEAM+2*i+1]);
    for (const id of pair) ids.add(id);
  }
  assert.equal(ids.size,TEAMS);
  assert.throws(()=>testFixture(FIRST_SEED-1,'field'));
  assert.throws(()=>testFixture(FIRST_SEED+TEAMS/2,'field'));
  assert.throws(()=>testFixture(FIRST_SEED+.5,'field'));
  assert.throws(()=>loadField(gzipSync(JSON.stringify({teams:[]}))),/registered/);
});

test('limited archetypes have the same quota in each independent block',()=>{
  assert.deepEqual(portions([1000,1000,100,500,400],2*PAIRS),[500,500,100,500,400]);
  assert.throws(()=>portions([2,1],4),/Insufficient/);
  const make = (n:number,key:string)=>Array.from({length:n},(_,i)=>key+i);
  const groups = {balance:make(9,'b'),offense:make(7,'o'),weather:make(4,'w'),
    terrain:make(2,'t'),stall:make(2,'s')};
  const result=allocate(groups,2,5);
  assert.deepEqual(result,allocate(groups,2,5));
  assert.equal(new Set(result.teams.map(x=>x.text)).size,20);
  for (const start of [0,10]) {
    const part=result.teams.slice(start,start+10);
    for (const [style,count] of Object.entries(result.quotas)) {
      assert.equal(part.filter(x=>x.style===style).length,count);
    }
  }
  groups.stall[1]=groups.balance[0];
  assert.throws(()=>allocate(groups,2,5),/Duplicate/);
});

test('a mirrored style counts two teams in one cluster and opponent results change seats',()=>{
  const r=byStyle([{styles:['stall','stall'],scores:[1,1]},
    {styles:['offense','stall'],scores:[0,.5]},
    {styles:['balance','terrain'],scores:[0,0]}],'stall')!;
  assert.equal(r.teams,3);
  assert.equal(r.pairs,2);
  assert.equal(r.using,.833333);
  assert.equal(r.facing,.666667);
  assert.equal(r.referenceUsing,.333333);
  assert.equal(r.delta,.5);
  assert.deepEqual(r.delta95,[-.5,1]);
  assert.equal(byStyle([],'stall'),null);
  const sweep = byStyle([{styles:['stall','balance'],scores:[1,0]}],'stall')!;
  assert(sweep.degenerate && sweep.delta===0 && sweep.using===1);
  assert.throws(()=>byStyle([{styles:['offense','offense'],scores:[.4,.5]}],'offense'));
});
