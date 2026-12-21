// Diagnostics run after a game. The source outcome locates difficult
// decisions. A policy never receives the source trace, score or later reply.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { match, play, type Replay, type Side } from './battle';
import { REVISION } from './data';
import { continueAt, type Point, type Reading } from './forks';
import type { Competitor, Decision } from './competitor';

export type Loss = {seed:number;side:Side;tag:string;turn:number;action?:string;
  name?:string;before?:number;after?:number;drop?:number};

export const hash = (x:unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const round = (x:number) => Number(x.toFixed(5));
type Inputs = Replay['inputs'];

function validProbability(p:number) {
  assert(Number.isFinite(p) && p >= 0 && p <= 1,'Bad estimate');
  return p;
}

export function peak(trace: readonly Reading[], side: Side) {
  let pending: {index:number; p:number} | undefined;
  let selected: {index:number; before:number; after:number; drop:number} | undefined;
  function next(after:number) {
    if (!pending) return;
    const {index,p:before} = pending;
    const drop = before-after;
    if (!selected || drop>selected.drop) selected = {index,before,after,drop};
  }
  trace.forEach(({side:seat,decision},index)=>{
    if (seat!==side || decision.probability==null) return;
    const p=validProbability(decision.probability);
    next(p);
    pending={index,p};
  });
  next(0);
  return selected;
}

export function runnerUp(d:Decision, legal:readonly string[]) {
  const rows=d.alternatives;
  if (!rows || rows.length<2 || rows[0].action!==d.action || d.fallback) return;
  const [first,other] = rows;
  if (first.action===other.action || !legal.includes(other.action) || !legal.includes(first.action)) return;
  if (!Number.isSafeInteger(other.visits) || !other.visits || other.visits<0) return;
  validProbability(first.mean);
  validProbability(other.mean);
  return {action:other.action,mean:other.mean,visits:other.visits};
}

type Trial = {orders:Inputs;winner:Replay['winner'];events:string;corrections:number};
type Branch = {point:Point; alternative:{action:string;mean:number;visits:number};
  resource:{ownAlive:number;teraAvailable:boolean};trials:[Trial,Trial]};
export type Diagnostic = {source:Loss; original:Pick<Replay,'players'|'fixture'|'inputs'>;
  events:string; skip?:'forced'|'no-ranking'|'no-estimate'; branch?: Branch};

function lossGame(log:Replay,loss:Loss) {
  assert(log.version===2 && log.revision===REVISION && log.format==='gen9ou');
  assert(log.winner===(loss.side==='p1'?'p2':'p1') && log.seed===loss.seed,'Expected recorded loss');
}
export async function examine(log:Replay,loss:Loss,trace:Reading[],players:Record<Side,Competitor>):Promise<Diagnostic>{
  lossGame(log,loss);
  const side=loss.side;
  assert.deepEqual(trace.map(x=>[x.side,x.decision.action]),log.inputs,'Stale trace');
  const {players:labels,fixture,inputs}=log;
  const result:Diagnostic={source:loss,original:{players:labels,fixture,inputs},events:hash(log.events)};
  const selected=peak(trace,side);
  if (!selected) {
    assert.equal(loss.tag,'noEstimate');
    return {...result,skip:'no-estimate'};
  }
  assert.deepEqual([round(selected.before),round(selected.after),round(selected.drop)],
    [loss.before,loss.after,loss.drop],'Different loss audit');
  assert.equal(log.inputs[selected.index][1],loss.action);
  const game=match(log.seed,labels,'gen9ou',fixture);
  try {
    let t=game.next(),offset=0;
    while (!t.done) {
      if (offset+t.value.length<=selected.index) {
        const actions=inputs.slice(offset,offset+t.value.length).map(x=>x[1]);
        offset+=actions.length;
        t=game.next(actions);
        continue;
      }
      const i=selected.index-offset;
      const offer=t.value[i];
      assert.equal(offer.side,side);
      const turn=Number([...offer.view.events].reverse().find(e=>e.startsWith('|turn|'))?.split('|')[2]??0);
      assert.equal(turn,loss.turn);
      if (t.value.length!==2 || offer.legal.length<2) return {...result,skip:'forced'};
      const alternative=runnerUp(trace[selected.index].decision,offer.legal);
      if (!alternative) return {...result,skip:'no-ranking'};
      const point:Point={offset,turn,view:hash(offer),control:inputs[selected.index][1],
        treatment:alternative.action,reply:inputs[offset+1-i][1]};
      const run=async(action:string):Promise<Trial>=>{
        const {record}=await continueAt(log,side,point,action,players);
        return {orders:record.inputs.slice(offset),winner:record.winner,events:hash(record.events),
          corrections:record.unavailable};
      };
      const resource={ownAlive:offer.view.request.side.pokemon.filter(x=>!x.condition.endsWith(' fnt')).length,
        teraAvailable:offer.legal.some(a=>a.endsWith(' terastallize'))};
      result.branch={point,alternative,resource,trials:[await run(point.control),await run(point.treatment)]};
      return result;
    }
    throw new Error('Missing loss position');
  } finally {game.return(undefined as never);}
}

function category(control:string, treatment:string) {
  const end=' terastallize';
  if (control+end===treatment) return 'spendTera';
  if (treatment+end===control) return 'saveTera';
  if (treatment.startsWith('switch ')) return control.startsWith('switch ')?'differentSwitch':'switchInstead';
  if (control.startsWith('switch ')) return 'stayIn';
  return 'differentMove';
}

// Optional observer sees only replay-verified public event logs. The analysis
// receives the source loss details and both timelines after their hashes match.
type PublicBranch = { action:string; turns:number; score:number; events:readonly string[] };
export type VerifiedComparison = { source:Loss; change:string; ownAlive:number;
  teraAvailable:boolean; lines:[PublicBranch,PublicBranch] };
type Observe = (item:VerifiedComparison)=>void;
export function verify(row:Diagnostic, observe?:Observe) {
  const {source:loss,original,branch}=row;
  const {players,fixture,inputs}=original;
  const replay=(orders:Inputs)=>play(loss.seed,players,orders,'gen9ou',fixture);
  const first=replay(inputs);
  lossGame(first,loss);
  assert.equal(hash(first.events),row.events);
  if (!branch) {
    assert(['no-estimate','no-ranking','forced'].includes(row.skip??''));
    return {events:first.events.length};
  }
  assert(!row.skip && branch.trials.length===2);
  const {point,alternative,resource}=branch;
  assert(point.turn===loss.turn && point.control===loss.action && point.control!==point.treatment);
  assert.equal(point.treatment,alternative.action);
  assert(Number.isSafeInteger(alternative.visits) && alternative.visits>0);
  validProbability(alternative.mean);
  const g=match(loss.seed,players,'gen9ou',fixture);
  let labels:string[]=[];
  try {
    let t=g.next(),n=0;
    while(!t.done && n<point.offset) {
      const actions=inputs.slice(n,n+t.value.length).map(x=>x[1]);
      n+=t.value.length;
      t=g.next(actions);
    }
    assert(!t.done && n===point.offset && t.value.length===2);
    const i=t.value.findIndex(x=>x.side===loss.side);
    const o=t.value[i];
    assert.equal(hash(o),point.view);
    assert(o.legal.includes(point.treatment));
    const request = o.view.request;
    labels=[point.control,point.treatment].map(command=>{
      const [kind,slot,extra]=command.split(' ');
      if (kind==='switch') return 'Switch to '+request.side.pokemon[Number(slot)-1].details.split(',')[0];
      if (kind==='move' && 'active' in request) {
        const active=request.active[0];
        const move=active.moves[Number(slot)-1]?.move;
        if (move) return (extra==='terastallize'?'Tera '+active.canTerastallize+' and ':'')+move;
      }
      return command;
    });
    assert.deepEqual(inputs.slice(n,n+2).map(x=>x[1]),i===0?[point.control,point.reply]:[point.reply,point.control]);
    assert.equal(Number([...o.view.events].reverse().find(e=>e.startsWith('|turn|'))?.split('|')[2]??0),point.turn);
    assert.equal(o.view.request.side.pokemon.filter(p=>!p.condition.endsWith(' fnt')).length,resource.ownAlive);
    assert.equal(o.legal.some(x=>x.endsWith(' terastallize')),resource.teraAvailable);
  } finally {g.return(undefined as never);}
  let events=first.events.length;
  const branches:{action:string;events:string[];turns:number;winner:string}[]=[];
  const lines:PublicBranch[]=[];
  const scores=branch.trials.map((trial,i)=>{
    const actions=Object.fromEntries(trial.orders.slice(0,2));
    assert.equal(actions[loss.side],i===0?point.control:point.treatment);
    assert.equal(actions[loss.side==='p1'?'p2':'p1'],point.reply);
    const played=replay([...inputs.slice(0,point.offset),...trial.orders]);
    assert.equal(played.winner,trial.winner);
    assert.equal(played.unavailable,trial.corrections);
    assert.equal(hash(played.events),trial.events);
    events+=played.events.length;
    // Public and private channels can differ in line count after a rejected
    // order. Locate the first new public event by the shared turn boundary.
    const turnIndex=played.events.indexOf('|turn|'+point.turn);
    const end=played.events.indexOf('|turn|'+(point.turn+1));
    const start=turnIndex<0?0:turnIndex+1;
    const timeline=played.events.slice(start,end<0?undefined:end)
      .filter(s=>/^\|(?:move|switch|drag|replace|faint|cant|-miss|-terastallize|-supereffective|-resisted|-immune|-damage|-heal|-crit|-boost|-unboost|win|tie)\|/.test(s));
    branches.push({action:labels[i],events:timeline,turns:played.turns,winner:played.winner});
    const score=played.winner==='tie'?.5:Number(played.winner===loss.side);
    if (observe) lines.push({action:labels[i],turns:played.turns,score,events:played.events});
    return score;
  });
  const change=category(point.control,point.treatment);
  if (observe) observe({source:{...loss},change,ownAlive:resource.ownAlive,
    teraAvailable:resource.teraAvailable,lines:[lines[0],lines[1]]});
  return {events,scores,category:change,branches};
}

export function aggregate(rows: Diagnostic[], observe?:Observe) {
  const seen=new Set<string>();
  type Counts={n:number;better:number;worse:number;same:number;controlPoints:number;alternativePoints:number};
  const empty=():Counts=>({n:0,better:0,worse:0,same:0,controlPoints:0,alternativePoints:0});
  const total=empty();
  const byAction:Record<string,Counts>=Object.create(null),byEvent:Record<string,Counts>=Object.create(null);
  const omitted={'no-estimate':0,'no-ranking':0,forced:0};
  let events=0;
  for (const row of rows) {
    const id=row.source.seed+'-'+row.source.side;
    assert(!seen.has(id),'Duplicate loss');
    seen.add(id);
    const result=verify(row,observe);
    events+=result.events;
    if (!result.scores) { omitted[row.skip!]++; continue; }
    const [a,b]=result.scores;
    assert(result.category);
    for (const group of [total,byAction[result.category]??=empty(),byEvent[row.source.tag]??=empty()]) {
      group.n++;
      group.controlPoints+=a;
      group.alternativePoints+=b;
      if (a===b) group.same++; else if (b>a) group.better++; else group.worse++;
    }
  }
  return {losses:rows.length,omitted,continuations:2*total.n,events,total,byAction:{...byAction},byEvent:{...byEvent}};
}
