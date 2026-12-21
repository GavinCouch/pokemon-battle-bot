import test from 'node:test';
import assert from 'node:assert/strict';
import { match, type Offer } from '../src/battle';
import { explain, switchMatch, WinTrend } from '../src/companion/explain';
import { WebsiteBattle, type Seat } from '../src/companion/website';

function opening():Offer {
  const game = match(1678, { p1:'me', p2:'other' }, 'gen9randombattle');
  try {
    const batch = game.next();
    assert(!batch.done);
    return batch.value[0];
  } finally { game.return(undefined as never); }
}

const pick = {action:'move 1',label:'First move',mean:.5,immediate:{visits:100,ownFaints:10,foeFaints:40}};
const next = {action:'move 2',label:'Second move',mean:.4,immediate:{visits:100,ownFaints:30,foeFaints:30}};
const twin = {action:'move 1 terastallize',label:'Tera',mean:.39,immediate:{visits:100,ownFaints:8,foeFaints:48}};

test('compare Tera only for two versions of the same move, even when its twin ranks third',()=>{
  const start = opening();
  assert.match(explain(start,[pick,next,twin])!.detail,/39% with Tera and 50% without/);
  assert.match(explain(start,[{...twin,mean:.6},pick])!.detail,/60% with Tera and 50% without/);
  assert.doesNotMatch(explain(start,[next,twin])!.detail,/with Tera and/);
  assert(!explain(start,[pick]));
  assert(!explain(start,[pick,{...next,immediate:undefined}]));
});

test('compare outcomes per trial and avoid certainty for sparsely explored options',()=>{
  const start = opening();
  assert.match(explain(start,[pick,next])!.detail,/10% of trials versus 30%/);
  const many = {...next,immediate:{visits:200,ownFaints:22,foeFaints:10}};
  assert.match(explain(start,[pick,many])!.detail,/foe fainted in 40% of trials versus 5%/);
  const few = {...next,immediate:{visits:1,ownFaints:0,foeFaints:0}};
  assert.match(explain(start,[pick,few])!.detail,/only 1 time.*uncertain/);
  const near = {...pick,mean:.49,action:'move 3'};
  assert.match(explain(start,[pick,near])!.detail,/within 3/);
  assert.match(explain(start,[near,pick])!.detail,/ranking/);
  for (const mon of start.view.request.side.pokemon.slice(1)) mon.condition = '0 fnt';
  assert.match(explain(start,[pick,next])!.context!,/Only one/);
});

test('changes compare recommendations for distinct turns at the same strength',()=>{
  const trend = new WinTrend();
  const update = (n:number, mean:number) => trend.update(['|turn|'+n], 'eco',mean);
  assert.equal(update(1,.65),undefined);
  assert.equal(update(1,.56),undefined);
  assert.equal(update(2,NaN),undefined);
  assert.deepEqual(update(3,.42),{turn:1,change:-14});
  assert.deepEqual(update(3,.68),{turn:1,change:12});
  assert.deepEqual(update(4,.68),{turn:3,change:0});
  assert.equal(trend.update(['|turn|4'],'maximum',.72),undefined);
  assert.equal(trend.update(['|turn|0'],'maximum',.72),undefined);
  trend.reset();
  assert.equal(trend.update(['|turn|5'],'maximum',.72),undefined);
});

test('browser explanations stay with the recommendation and never authorize a second decision',async()=>{
  const { side,view,legal } = opening();
  const seat:Seat = {format:'gen9randombattle',gameType:'singles',room:'battle-gen9randombattle-2003015',seat:side};
  const events = view.events.filter(e=>e.length>1);
  const snap = {...seat,request:view.request,events,rqid:1};
  let calls = 0;
  const session = new WebsiteBattle(seat,()=>({
    async decide(){
      calls++;
      return {action:legal[0],reason:'Test',simulations:200,alternatives:[pick,next].map((p,i)=>({
        action:legal[i],mean:p.mean - .1*calls,...p.immediate,hidden:'private'
      }))};
    },stop() {}
  }));
  try {
    const a = await session.think(snap,'eco',false);
    assert('explanation' in a && a.explanation?.detail);
    assert(!('change' in a));
    assert(!JSON.stringify(a).includes('private'));
    const sent = await session.think(snap,'eco',true);
    assert(!('explanation' in sent) && !('change' in sent));
    assert.equal(sent.action,a.action);
    assert.equal(calls,1);
    const b = await session.think({...snap,rqid:2,events:[...events,'|turn|2']},'eco',false);
    assert('change' in b);
    assert.deepEqual(b.change,{turn:1,change:-10});
  } finally { session.close(); }
});

test('switch advice distinguishes a simulated move from a confirmed set and respects Tera',()=>{
  const offer = opening();
  const reserve = offer.view.request.side.pokemon[1];
  reserve.details = 'Dragapult, L80';
  reserve.terastallized = undefined;
  const moves = [{name:'Tera Blast'},{name:'Earthquake'},{name:'Volt Switch'}];
  assert.match(switchMatch(offer,'switch 2',moves)!,/typing alone, Dragapult resists Electric if the foe uses Volt Switch/);
  assert.equal(switchMatch(offer,'switch 1',moves),undefined);
  assert.equal(switchMatch(offer,'switch 2',[{name:'Freeze-Dry'}]),undefined);
  assert.equal(switchMatch(offer,'move 1',moves),undefined);
  reserve.terastallized = 'Ground';
  assert.match(switchMatch(offer,'switch 2',moves)!,/immune to Electric/);
  reserve.terastallized = 'Water';
  assert.match(switchMatch(offer,'switch 2',moves)!,/weak to Electric/);
});
