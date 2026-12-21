// Replay local extended OU games to build examples for a small prior calibrator.
// The two predictions are frozen before either simultaneous order is read.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync,existsSync } from 'node:fs';
import { gunzipSync,gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const { match,stream }=require('../dist/src/battle.js');
const { testFixture }=require('../dist/src/formats.js');
const { pipePlayer }=require('../dist/src/competitor.js');
const { REVISION }=require('../dist/src/data.js');
const { toID }=require('#showdown');
const sha=b=>createHash('sha256').update(b).digest('hex');
const [dir,out,binary,skip,number,resume]=process.argv.slice(2);
assert(dir && out && binary && (!resume || resume==='--resume'));
const input=JSON.parse(readFileSync(join(dir,'summary.json')));
const offset=Number(skip), size=Number(number);
assert(Number.isSafeInteger(offset) && offset>=0 && Number.isSafeInteger(size) && size>0);
assert.equal(input.revision,REVISION);
assert.equal(input.format,'gen9ou');
assert.equal(input.pool,'extended');
assert.equal(input.verifiedReplays,input.pairs*2);
assert(!input.unavailable && !input.playerA.fallbacks && !input.playerB.fallbacks);
assert(offset+size<=input.pairs);
const worlds=8, format='gen9ou';
const actor='models/ou/policy.safetensors', critic='models/random/value.safetensors';
const cmd=[binary,'--ou-transfer','--ou-policy',actor,'--value',critic,
  '--stratified','--reply-weight','0.72','--worlds','8','--nodes','8','--inspect'];
const meta={format,revision:REVISION,source:input.seed,offset,pairs:size,
  firstSeed:input.seed+offset,worlds,actor:sha(readFileSync(actor)),critic:sha(readFileSync(critic)),
  worker:sha(readFileSync(binary)),settings:cmd.slice(1),pairedResults:sha(readFileSync(join(dir,'pairs.jsonl')))};
const record=join(out,'meta.json');
if (resume) assert.deepEqual(JSON.parse(readFileSync(record)),meta);
else {
  mkdirSync(out,{recursive:true});
  writeFileSync(record,JSON.stringify(meta,null,2)+'\n',{flag:'wx'});
}

function label(action,move) {
  if (action.startsWith('switch ')) return 'switch';
  assert(action.startsWith('move ') && toID(move));
  return toID(move)+(action.endsWith(' terastallize')?'+':'');
}
function freeze(prediction) {
  assert(prediction && !prediction.fallback);
  if (!prediction.samples?.length) return;
  assert(prediction.samples.length<=worlds);
  const ids=new Map();
  const choices=[];
  for (const sample of prediction.samples) {
    const [mine,other]=sample.sides;
    if (other.actions.some(a=>a.choice==='pass')) continue;
    const actions=other.actions.map(a=>{
      const key=label(a.choice,a.name);
      const part=key==='switch'?2:key.endsWith('+')?1:0;
      if (!ids.has(key)) ids.set(key,ids.size);
      assert(Number.isFinite(a.prior) && a.prior>0);
      return [ids.get(key),part,a.prior];
    });
    assert(actions.length<=14 && Math.abs(actions.reduce((n,v)=>n+v[2],0)-1)<.0001);
    const hp=side=>side.hp[0]/side.hp[1];
    const fraction = side=>Math.max(-6,Math.min(6,Math.max(side.boosts[0],side.boosts[2])+side.boosts[4]))/6;
    choices.push([hp(mine),hp(other),fraction(mine),fraction(other),actions]);
  }
  if (choices.length) return {ids,choices};
}

const seats=['p1','p2'];
const engines=Object.fromEntries(seats.map(side=>[side,pipePlayer(cmd,1000)]));
async function leg(seed,leg) {
  const replay=JSON.parse(gunzipSync(readFileSync(join(dir,seed+'-'+leg+'.json.gz'))));
  assert.equal(replay.seed,seed);
  assert.equal(replay.revision,REVISION);
  assert.equal(replay.format,format);
  assert.deepEqual(replay.fixture,testFixture(seed,'extended'));
  assert.equal(replay.unavailable,0);
  for (const side of seats) await engines[side].start({side,format,seed:stream(seed,side+'-bot')});
  const game=match(seed,replay.players,format,replay.fixture);
  let t=game.next(), index=0;
  const examples=[];
  while (!t.done) {
    const offers=t.value;
    const simultaneous=offers.length===2 && offers.every(o=>o.view.request.active);
    const frozen=await Promise.all(offers.map(async o=>{
      if (o.view.request.teamPreview) return;
      const result=await engines[o.side].decide(o);
      if (simultaneous && o.legal.length>1) return freeze(result);
    }));
    const orders=offers.map(o=>{
      const [side,action]=replay.inputs[index++];
      assert(o.side===side && o.legal.includes(action));
      return action;
    });
    for (const i of [0,1]) if (frozen[i]) {
      const move=orders[1-i];
      const slot=Number(move.split(' ')[1])-1;
      const actual=label(move,offers[1-i].view.request.active[0].moves[slot]?.move);
      examples.push([offers[i].side==='p1'?0:1, frozen[i].ids.get(actual)??-1,
        actual==='switch'?2:actual.endsWith('+')?1:0, frozen[i].choices]);
    }
    t=game.next(orders);
  }
  assert.deepEqual(t.value.events,replay.events);
  assert.equal(t.value.winner,replay.winner);
  assert.equal(index,replay.inputs.length);
  return examples;
}
try {
  let total=0;
  const fingerprint=createHash('sha256');
  for (let i=0;i<size;i++) {
    const seed=meta.firstSeed+i;
    const path=join(out,seed+'.json.gz');
    let data;
    if (resume && existsSync(path)) {
      data=JSON.parse(gunzipSync(readFileSync(path)));
      assert.equal(data.seed,seed);
      assert.equal(data.legs.length,2);
    } else {
      data={seed,legs:[await leg(seed,1),await leg(seed,2)]};
      writeFileSync(path,gzipSync(JSON.stringify(data),{level:2}),{flag:'wx'});
    }
    fingerprint.update(JSON.stringify(data));
    total+=data.legs[0].length+data.legs[1].length;
    if ((i+1)%25===0) console.log(i+1,total);
  }
  const summary={...meta,examples:total,sha256:fingerprint.digest('hex')};
  writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  console.log(summary);
} finally {
  for (const engine of Object.values(engines)) engine.stop();
}
