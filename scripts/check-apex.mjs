// Local-only fixed-budget reproducibility, legality and clock diagnostics.
import assert from 'node:assert/strict';
import battle from '../dist/src/battle.js';
import formats from '../dist/src/formats.js';
import players from '../dist/src/competitor.js';
import models from '../dist/src/models.js';
import display from '../dist/src/companion/advice.js';
import {isDeepStrictEqual} from 'node:util';
const format='gen9ou', seed=251220001;
const base=models.nativeCommand('hybrid',format);
assert(!base.includes('--focus-replies'));
const game=battle.match(seed,{p1:'test',p2:'control'},format,formats.testFixture(seed,'extended'));
const preview=game.next().value;
const offers=game.next(preview.map(o=>o.legal[0])).value;
async function decide(o,mode,threads,ms,nodes){
  const worker=players.pipePlayer([...base,mode,'--ou-adaptive','--ou-beliefs','--threads',String(threads),
    '--worlds','4','--nodes',String(nodes)],ms);
  try {
    await worker.start({side:o.side,format,seed:battle.stream(seed,'fixed/'+o.side)});
    const start=performance.now();
    const d=await worker.decide(o);
    const elapsed=performance.now()-start;
    assert(o.legal.includes(d.action) && !d.fallback);
    const {pairedLines:r,reasoning:t}=d;
    assert(r.sweeps>0 && t.cells===t.observedCells && d.simulations===r.sweeps*t.cells);
    assert(t.actions.length===o.legal.length && t.actions.every(x=>o.legal.includes(x)));
    assert.equal(t.calibrated,false);
    assert.equal(t.policy.length,t.actions.length);
    assert(Math.abs(t.policy.reduce((a,b)=>a+b)-1)<1e-7);
    for (const x of r.sampledLeafEnvelope) {
      const p=t.estimates[t.actions.indexOf(x.action)];
      assert(x.low<=p+1e-6 && x.high>=p-1e-6);
      assert(x.finisherAlive.every(v=>v===null || v>=0 && v<=1));
    }
    for(const x of r.tera){
      const i=t.actions.indexOf(x.action);
      assert.equal(t.actions[i+1],x.action+' terastallize');
      assert(Math.abs(t.estimates[i+1]-t.estimates[i]-x.spendMinusSave)<1e-8);
    }
    const output=display.advice(o,d,false);
    assert.match(output.reason,/uncalibrated/);
    assert(!JSON.stringify(output).match(/counterPressure|pairedLines|finisherSupport|conditional|tables/));
    if(!nodes)console.log(JSON.stringify({side:o.side,ms,elapsed,over:elapsed>ms,
      sweeps:r.sweeps,cells:t.cells,depth:d.depth,nodes:d.nodes,early:r.early,target:r.targetMs}));
    return d;
  } finally {worker.stop();}
}
try {
  for(const o of offers){
    for(const mode of ['--ou-lines','--ou-average']){
      const a=await decide(o,mode,1,3000,4096);
      const b=await decide(structuredClone(o),mode,2,3000,4096);
      assert(isDeepStrictEqual(a,b),'Fixed search depends on thread assignment');
    }
    for(const ms of [120,750,3000])await decide(o,'--ou-average',2,ms,0);
  }
} finally {game.return();}
console.log('Both seats passed the fixed-budget checks. Timings are descriptive.');
