import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregate,examine,peak,runnerUp,verify,type Loss } from '../src/loss-review';
import { play, match, type Side } from '../src/battle';
import type { Competitor } from '../src/competitor';
import type { Reading } from '../src/forks';
import { card, safeData, timeline } from '../src/review-timeline';

test('estimate drops compare one player at a time and retain the earliest tie',()=>{
  const t:Reading[]=[.75,1,.5,0,.25].map((p,i)=>({side:i%2?'p2':'p1',decision:{action:'move 1',probability:p}}));
  assert.equal(peak(t,'p1')?.index,0);
  assert.equal(peak(t,'p2')?.index,1);
  t[4].decision.probability=.625;
  assert.equal(peak(t,'p1')?.index,4);
  t[2].decision.probability=-1;
  assert.throws(()=>peak(t,'p1'));
  assert.equal(peak([],'p1'),undefined);
});

test('a review cannot choose a new runner-up using the recorded response',()=>{
  const legal=['move 1','move 2','move 3'];
  const d={action:'move 1',alternatives:legal.map((action,i)=>({action,mean:.6-.1*i,visits:10}))};
  assert.equal(runnerUp(d,legal)?.action,'move 2');
  assert(!runnerUp(d,['move 1','move 3']));
  assert(!runnerUp({...d,fallback:true},legal));
  d.alternatives[1].visits=0;
  assert(!runnerUp(d,legal));
});

test('the archived loss and both legal continuations are independently replayable',async()=>{
  const log=play(83202048,{p1:'random',p2:'damage'},undefined,'gen9ou');
  assert.notEqual(log.winner,'tie');
  const side:Side=log.winner==='p1'?'p2':'p1';
  const trace:Reading[]=log.inputs.map(([side,action])=>({side,decision:{action}}));
  const g=match(log.seed,log.players,'gen9ou',log.fixture);
  const t=g.next();
  assert(!t.done);
  const u=g.next(log.inputs.slice(0,2).map(x=>x[1]));
  assert(!u.done);
  const i=u.value.findIndex(x=>x.side===side);
  const first=trace[2+i].decision, other=u.value[i].legal.find(a=>a!==first.action)!;
  first.probability=.64;
  first.alternatives=[{action:first.action,mean:.64,visits:36},{action:other,mean:.6,visits:13}];
  const row:Loss={seed:log.seed,side,turn:1,tag:'other',action:first.action,before:.64,after:0,drop:.64};
  g.return(undefined as never);
  const player:Competitor={
    start(){},stop(){},decide(o){return {action:o.legal.find(x=>x.startsWith('move '))??o.legal[0]};},
  };
  const group={p1:player,p2:player};
  const data=await examine(log,row,trace,group);
  const cards:ReturnType<typeof card>[]=[];
  const stats=aggregate([data],row=>cards.push(card(row)));
  assert.equal(cards.length,1);
  assert.equal(cards[0].active.length,2);
  for (const line of cards[0].lines) assert.equal(line.frames.length,line.turns);
  assert(!safeData(cards).includes('request'));
  assert.equal(stats.continuations,2);
  assert.equal(stats.total.n,1);
  assert.throws(()=>aggregate([data,data]));
  assert.equal(data.branch?.point.treatment,other);
  assert(data.branch);
  const review=verify(data);
  assert.equal(review.branches?.length,2);
  for (const [i,b] of review.branches!.entries()) {
    assert(b.action.length && b.turns>=1);
    assert.equal(b.winner,data.branch.trials[i].winner);
    assert(!b.events.some(line=>line.includes('|request|') || line.includes('|split|')));
  }
  const changed=structuredClone(data);
  changed.branch!.resource.ownAlive--;
  assert.throws(()=>verify(changed));
  changed.branch!.resource.ownAlive++;
  changed.branch!.trials[1].events='altered';
  assert.throws(()=>verify(changed,row=>cards.push(card(row))));
  assert.equal(cards.length,1,'Never emit a partial comparison');
  data.branch.point.reply='move 99';
  assert.throws(()=>aggregate([data]));
  await assert.rejects(()=>examine(log,{...row,turn:2},trace,group));
  await assert.rejects(()=>examine(log,{...row,after:.8},trace,group));
  await assert.rejects(()=>examine(log,row,trace.slice(1),group));
});


test('the report uses a frozen public snapshot and separates later turns by seat',()=>{
  const events=[
    '|switch|p1a: Nickname|Glimmora, L100|100/100',
    '|switch|p2a: Dragonite|Dragonite, M|42/100 brn',
    '|turn|1','|-damage|p1a: Nickname|89/100',
    '|turn|2','|move|p2a: Dragonite|Earthquake|p1a: Nickname',
    '|request|private','|-damage|p1a: Nickname|0 fnt','|faint|p1a: Nickname',
    '|switch|p1a: New|Ting-Lu|100/100','|turn|3','|-heal|p2a: Dragonite|75/100',
  ];
  const r=timeline(events,2,'p2');
  assert.deepEqual(r.before,[{name:'Dragonite',hp:'42% BRN'},{name:'Glimmora',hp:'89%'}]);
  assert.equal(r.frames.length,2);
  assert.deepEqual(r.frames[0][0],[1,'Dragonite used Earthquake']);
  assert.deepEqual(r.frames[0].at(-1),[2,'Sent out Ting-Lu']);
  assert.deepEqual(r.frames[1],[[1,'Dragonite recovered to 75%']]);
  assert(!safeData(r).includes('private'));
  assert.throws(()=>timeline(events,4,'p2'),/Missing/);
  assert.throws(()=>timeline([...events,'|turn|5'],2,'p1'),/sequence/);
});

test('replay strings stay data even with script markers or Unicode separators',()=>{
  const x = { name: '</script><img src=x onerror=alert(1)>&\u2028\u2029' };
  assert(!/[<>&\u2028\u2029]/.test(safeData(x)));
  assert.deepEqual(JSON.parse(safeData(x)),x);
});

test('a two-sided HP update and status cure reach the board before the next decision',()=>{
  const events=['|switch|p1a: Great Tusk|Great Tusk|70/100',
    '|switch|p2a: Rotom|Rotom-Wash|15/100 brn','|turn|1',
    '|-sethp|p2a: Rotom|53/100 brn|p1a: Great Tusk|41/100',
    '|-curestatus|p2a: Rotom|brn','|-status|p1a: Great Tusk|par','|turn|2'];
  assert.deepEqual(timeline(events,2,'p1').before,[{name:'Great Tusk',hp:'41% PAR'},{name:'Rotom-Wash',hp:'53%'}]);
});
