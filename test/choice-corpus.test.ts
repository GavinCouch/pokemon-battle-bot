import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { play } from '../src/battle';
import { checkHeader, compact, rebuild, verifyReports, type Choices } from '../src/choice-corpus';
import { REVISION } from '../src/data';
import { testFixture } from '../src/formats';

const meta: Choices = {format:'gen9ou',revision:REVISION,seed:83202048,pairs:1,a:'random',b:'damage'};
function draw(swap=false) {
  const {seed,a,b} = meta;
  return compact(play(seed,swap?{p1:b,p2:a}:{p1:a,p2:b},undefined,'gen9ou',testFixture(seed,'extended')));
}

test('the compact OU command archive binds seats, both teams, orders and public events',()=>{
  checkHeader(meta,2);
  assert.throws(()=>checkHeader(meta,1),/Incomplete/);
  assert.throws(()=>checkHeader({...meta,revision:'another engine'},2));
  const row = draw();
  assert.throws(()=>rebuild(meta,row,1),/seat/);
  assert.throws(()=>rebuild(meta,{...row,fixture:[7,8]},0),/teams/);
  const bad = structuredClone(row);
  bad.inputs[0][1]='move 12';
  assert.throws(()=>rebuild(meta,bad,0),/Invalid recorded/);
  assert.throws(()=>rebuild(meta,{...row,publicHash:'0'.repeat(64)},0),/Divergent/);
  assert.deepEqual(compact(rebuild(meta,row,0)),row);
});

test('choice comparisons require identical histories, reference orders and legal examples',()=>{
  const games = [draw(),draw(true)];
  const hash = createHash('sha256');
  let decisions = 0, meaningful = 0;
  games.forEach((row,i)=>rebuild(meta,row,i,({side,legal,view})=>{
    hash.update(JSON.stringify([side,legal,view]));
    decisions++;
    meaningful += Number(legal.length>1);
  }));
  const histories = hash.digest('hex'), orders = '8'.repeat(64);
  const same = {...meta,games:2,decisions,meaningful,histories,nodes:512,worlds:8,choices:[orders,orders],
    changed:0,teraOnly:0,toTera:0,fromTera:0,toSwitch:0,fromSwitch:0,changedSwitch:0,changedMove:0,
    teraProbes:0,cfr:0,endgame:0,examples:[]};
  assert.equal(verifyReports(meta,games,same,[same]).decisions,decisions);
  assert.throws(()=>verifyReports(meta,games,same,[{...same,histories:'1'.repeat(64)}]),/histories/);
  assert.throws(()=>verifyReports(meta,games,same,[{...same,choices:[orders,'2'.repeat(64)]}]),/reference/);
  assert.throws(()=>verifyReports(meta,games,same,[{...same,changed:1}]),/Categories/);
  assert.throws(()=>verifyReports(meta,games,same,[{...same,changed:1,toSwitch:1,choices:['1'.repeat(64),orders],
    examples:[{seed:meta.seed,side:'p1',input:0,candidate:'switch 2',baseline:'move 1'}]}]),/position/);
});
