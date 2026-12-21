// Compare using and reserving Tera at the first close decision in either seat.
// Selection is a stopping time in the player's information, including only
// that player's earlier choices and estimates. All logs stay in the referee.
import assert from 'node:assert/strict';
import {match, play, replay, type Offer, type Replay, type Side} from './battle';
import {continueAt, eligible, type Point, type Reading} from './forks';
import {hash} from './loss-review';
import type {Competitor, Decision} from './competitor';
import {matchedComparison} from './statistics';
import {REVISION} from './data';
import {testFixture} from './formats';

type Arm='save'|'spend';
const arms:Arm[]=['save','spend'];
const suffix=' terastallize';
type Shortlist=Record<Arm,{mean:number;visits:number}>;
type Trial={orders:Replay['inputs'];events:string;corrections:number;score:number};
type Window={point:Point;chosen:Arm;alive:number;rank:Shortlist;trials:Record<Arm,Trial>};
export type Case={seed:number;side:Side;players:Replay['players'];inputs:Replay['inputs'];events:string;
  trace:string;window?:Window};

export function shortlist(offer:Offer,d:Decision):Shortlist|undefined {
  if(d.fallback || !eligible('tera',offer,d))return;
  const base=d.action.replace(/ terastallize$/,'');
  const rank={} as Shortlist;
  for(const arm of arms){
    const action=arm==='spend'?base+suffix:base;
    const matches=d.alternatives?.filter(x=>x.action===action);
    if(!matches || matches.length!==1)return;
    const {mean,visits}=matches[0];
    if(visits===undefined || !Number.isSafeInteger(visits) || visits<4 || !Number.isFinite(mean) || mean<0 || mean>1)return;
    rank[arm]={mean,visits};
  }
  return rank;
}
function at(offer:Offer,d:Decision,offset:number,reply:()=>string){
  const rank=shortlist(offer,d);
  if(!rank)return;
  const turn=Number([...offer.view.events].reverse().find(x=>x.startsWith('|turn|'))?.split('|')[2]);
  assert(Number.isSafeInteger(turn) && turn>0);
  const alive=offer.view.request.side.pokemon.filter(x=>!x.condition.endsWith(' fnt')).length;
  const control=d.action.replace(/ terastallize$/,'');
  const chosen:Arm=d.action===control?'save':'spend';
  const point:Point={offset,turn,control,treatment:control+suffix,view:hash(offer),reply:reply()};
  return {point,rank,chosen,alive};
}
export function first(log:Replay,side:Side,trace:Reading[]) {
  assert(log.format==='gen9ou' && log.revision===REVISION && log.version===2);
  assert.deepEqual(log.fixture,testFixture(log.seed,'extended'));
  assert(side==='p1' || side==='p2');
  const game=match(log.seed,log.players,log.format,log.fixture);
  let batch=game.next(),offset=0;
  try {
    while(!batch.done) {
      const offers=batch.value;
      if(offers.length===2){
        const i=offers.findIndex(o=>o.side===side);
        const own=trace[offset+i];
        assert(own?.side===side);
        assert.deepEqual(log.inputs[offset+i],[side,own.decision.action]);
        const row=at(offers[i],own.decision,offset,()=>log.inputs[offset+1-i][1]);
        if(row)return row;
      }
      const inputs=log.inputs.slice(offset,offset+offers.length);
      assert.equal(inputs.length,offers.length);
      for (const [index, offer] of offers.entries()) {
        assert.equal(inputs[index][0],offer.side);
        assert(offer.legal.includes(inputs[index][1]));
      }
      offset+=offers.length;
      batch=game.next(inputs.map(x=>x[1]));
    }
  } finally {game.return(undefined as never);}
}
export async function compare(log:Replay,side:Side,trace:Reading[],bots:Record<Side,Competitor>){
  const selected=first(log,side,trace);
  // Outcome and later inputs validate the recording only after selection.
  replay(log);
  assert.deepEqual(trace.map(t=>[t.side,t.decision.action]),log.inputs);
  const row:Case={seed:log.seed,side,players:log.players,inputs:log.inputs,events:hash(log.events),trace:hash(trace)};
  if(!selected)return row;
  const {point}=selected;
  const trials={} as Record<Arm,Trial>;
  for(const arm of arms){
    const choice=arm==='save'?point.control:point.treatment;
    const {record,score}=await continueAt(log,side,point,choice,bots);
    trials[arm]={orders:record.inputs.slice(point.offset),events:hash(record.events),score,corrections:record.unavailable};
  }
  row.window={...selected,trials};
  return row;
}

export function verify(row:Case,source:{log:Replay;trace:Reading[]}) {
  const {seed,side,players,inputs,window}=row;
  const fixture=testFixture(seed,'extended');
  const original=play(seed,players,inputs,'gen9ou',fixture);
  assert.equal(hash(original.events),row.events);
  assert.deepEqual(original,source.log);
  assert.deepEqual(source.trace.map(t=>[t.side,t.decision.action]),inputs);
  assert.equal(hash(source.trace),row.trace);
  const selected=first(original,side,source.trace);
  assert.deepEqual(selected,window?{point:window.point,rank:window.rank,chosen:window.chosen,alive:window.alive}:undefined);
  let events=original.events.length;
  if(!window)return events;
  const {point,trials,chosen,rank}=window;
  const game=match(seed,players,'gen9ou',fixture);
  let batch=game.next(),offset=0;
  try {
    while(!batch.done && offset<point.offset) {
      const n=batch.value.length;
      batch=game.next(inputs.slice(offset,offset+n).map(x=>x[1]));
      offset+=n;
    }
    assert(!batch.done && offset===point.offset && batch.value.length===2);
    const i=batch.value.findIndex(x=>x.side===side);
    assert(i>=0);
    const offer=batch.value[i];
    const action=inputs[offset+i][1];
    const alternatives=arms.map(key=>({action:key==='save'?point.control:point.treatment,...rank[key]}));
    if(chosen==='spend')alternatives.reverse();
    const restored=at(offer,{action,alternatives},offset,()=>inputs[offset+1-i][1]);
    assert.deepEqual(restored,{point,rank,chosen,alive:window.alive});
    for(const key of arms) {
      const trial=trials[key];
      const order=key==='save'?point.control:point.treatment;
      assert.deepEqual(trial.orders[i],[side,order]);
      assert.deepEqual(trial.orders[1-i],inputs[offset+1-i]);
      const log=play(seed,players,[...inputs.slice(0,offset),...trial.orders],'gen9ou',fixture);
      assert.equal(hash(log.events),trial.events);
      assert.equal(log.unavailable,trial.corrections);
      assert.equal(trial.score,log.winner==='tie'?.5:Number(log.winner===side));
      events+=log.events.length;
    }
  } finally {game.return(undefined as never);}
  return events;
}

export function summarize(rows:Case[],start:number) {
  assert(Number.isSafeInteger(start) && start>=0 && rows.length>0 && rows.length%2===0);
  const player=rows[0].players.p1, opponent=rows[0].players.p2;
  assert(player!==opponent);
  for(const [i,row] of rows.entries()) {
    assert.deepEqual(row.players,i%2 ? {p1:opponent,p2:player} : {p1:player,p2:opponent});
    assert.equal(row.side,i%2 ? 'p2' : 'p1');
    assert.equal(row.seed,start+Math.floor(i/2));
  }
  const tally=(include:(w:Window)=>boolean,reverse=false)=>{
    let comparisons=0;
    const scores=[0,0], pairs=[[],[]] as [{seed:number;games:{score:number}[]}[],{seed:number;games:{score:number}[]}[]];
    for(let i=0;i<rows.length;i+=2){
      const seed=start+i/2;
      const legs=rows.slice(i,i+2);

      const data=legs.map(({window:w})=>{
        if(!w || !include(w))return [0,0];
        comparisons++;
        const choice=[w.trials.save.score,w.trials.spend.score];
        if(reverse && w.chosen==='spend')choice.reverse();
        scores[0]+=choice[0];
        scores[1]+=choice[1];
        return choice;
      });
      for(const k of [0,1])pairs[k].push({seed,games:data.map(x=>({score:x[k]}))});
    }
    // All excluded starts contribute exactly zero to the difference. Their
    // zero placeholders must never be reported as wins or losses.
    const {delta,delta95,replicates,improved,worsened,degenerate}=matchedComparison(...pairs);
    return {comparisons,scores,improved,worsened,same:comparisons-improved-worsened,delta,delta95,replicates,degenerate};
  };
  return {
    starts:rows.length, pairs:rows.length/2,
    spendInsteadOfSave:tally(()=>true),
    flipOriginal:tally(()=>true,true),
    chosenSave:tally(w=>w.chosen==='save'),
    chosenSpend:tally(w=>w.chosen==='spend'),
    early:tally(w=>w.point.turn<=5),
    middle:tally(w=>w.point.turn>5 && w.alive>2),
    late:tally(w=>w.point.turn>5 && w.alive<=2),
    correctedOrders:rows.reduce((n,r)=>n+(r.window?arms.reduce((v,k)=>v+r.window!.trials[k].corrections,0):0),0)
  };
}
