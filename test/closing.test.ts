import assert from 'node:assert/strict';
import test from 'node:test';
import { toID } from '#showdown';
import { match } from '../src/battle';
import { closingPlan } from '../src/companion/closing';
import { WebsiteBattle, type Seat } from '../src/companion/website';

function start() {
  const game = match(1678, {p1:'me',p2:'foe'},'gen9ou');
  try {
    const preview = game.next();
    assert(!preview.done);
    assert.equal(closingPlan(preview.value[0].view),undefined);
    const turn = game.next(preview.value.map(x=>x.legal[0]));
    assert(!turn.done);
    return turn.value;
  } finally { game.return(undefined as never); }
}

function fixture() {
  const {view:{request}} = start()[0];
  const [a,b] = request.side.pokemon;
  request.side.pokemon = [
    {...a,ident:'p1: Private A',details:'Cinderace',moves:['pyroball'].map(toID),teraType:'Grass'},
    {...b,ident:'p1: Private B',details:'Corviknight',moves:['roost'].map(toID),teraType:'Dragon'},
  ];
  const events = ['|poke|p2|Amoonguss|','|poke|p2|Scizor|','|poke|p2|Toxapex|',
    '|switch|p2a: Enemy|Toxapex|100/100','|turn|1'];
  return {request,events};
}

test('an immunity or resistance disappears after a public faint or Tera',()=>{
  const v = fixture(), initial=structuredClone(v);
  assert.match(closingPlan(v)!.line!,/Only Toxapex resists Cinderace’s Pyro Ball/);
  assert.deepEqual(v,initial);
  v.events.push('|-terastallize|p2a: Enemy|Grass');
  assert.match(closingPlan(v)!.line!,/super effective against 3/);
  v.events.push('|faint|p2a: Enemy');
  const plan = closingPlan(v)!;
  assert.equal(plan.remaining,2);
  assert.match(plan.line!,/super effective against 2/);
  assert.doesNotMatch(JSON.stringify(plan),/Toxapex|Enemy|Private/);
});

test('only a surviving foe’s revealed attack can identify unique cover and a Tera cost',()=>{
  const v = fixture();
  assert.equal(closingPlan(v)!.cover,undefined);
  v.events[1]='|poke|p2|Great Tusk|';
  v.events.push('|switch|p2a: Foe|Great Tusk|100/100','|move|p2a: Foe|Close Combat|p1a: Private A');
  // A Fire type is neutral and a Steel/Flying type is neutral to Fighting.
  assert.equal(closingPlan(v)!.cover,undefined);
  v.events.push('|move|p2a: Foe|Earthquake|p1a: Private A');
  assert.match(closingPlan(v)!.cover!,/Only Corviknight is immune to Great Tusk’s revealed Earthquake.*Tera Dragon/);
  v.events.push('|-terastallize|p1a: Private A|Dark');
  assert.doesNotMatch(closingPlan(v)!.cover!,/Tera Dragon/);
  v.events.push('|faint|p2a: Foe');
  assert.equal(closingPlan(v)!.cover,undefined);
});

test('drop lost attacks, filter exceptional attacks and account for Freeze-Dry',()=>{
  const v = fixture(), a=v.request.side.pokemon[0];
  a.moves=['terablast','weatherball','flyingpress'].map(toID);
  assert.equal(closingPlan(v),undefined);
  a.moves=['freezedry'].map(toID);
  assert.match(closingPlan(v)!.line!,/Only Scizor resists/);
  a.condition='0 fnt';
  assert.equal(closingPlan(v),undefined);
});

test('omit incomplete and ambiguous information instead of treating a disguise as a knockout',()=>{
  for (const event of ['|poke|p2|Zoroark-Hisui|','|poke|p2|Amoonguss|',
     '|-transform|p2a: Enemy|p1a: Private A','|replace|p2a: Enemy|Zoroark|70/100',
     '|-heal|p2: Enemy|50/100|[from] move: Revival Blessing','|poke|p2|Ogerpon-*|']) {
    const v=fixture();
    v.events.push(event);
    assert.equal(closingPlan(v),undefined,event);
  }
  const v=fixture();
  v.events=v.events.slice(3);
  assert.equal(closingPlan(v),undefined);
});

test('an OU suggestion includes the plan without changing the order or executing again',async()=>{
  const {view,legal,side} = start()[1];
  const seat:Seat={room:'battle-gen9ou-928361',seat:side,gameType:'singles',format:'gen9ou'};
  const snapshot={...seat,events:view.events.filter(e=>e.length>1),request:view.request,rqid:2};
  let n=0;
  const game=new WebsiteBattle(seat,()=>({
    async decide(){ n++;return {action:legal[0],reason:'Test'}; },stop(){}
  }));
  try {
    const first=await game.think(snapshot,'eco',false);
    assert('closing' in first && first.closing?.remaining===6);
    const second=await game.think(snapshot,'eco',true);
    assert(!('closing' in second));
    assert.equal(second.action,first.action);
    assert.equal(n,1);
  } finally {game.close();}
});
