// Re-score frozen player views from the original development study. Do
// not send recorded outcomes, opposing orders, hidden requests or fixtures
// to the native policy. Reconstruct the orders only after choosing.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {gunzipSync} = require('node:zlib');
const lib = x=>require(join(process.cwd(),'dist','src',x));
const {match,stream} = lib('battle');
const {pipePlayer} = lib('competitor');
const {knownTrap} = lib('players');
const {nativeCommand} = lib('models');
const {REVISION} = lib('data');
const dir=process.argv[2];
assert(dir, 'Pass the local root of the eight archived combined development screens');
const styles=['conventional','deceptive','noisy','desperate','adaptive','stall','trap','conservative'];
const read = file => JSON.parse(gunzipSync(readFileSync(file+'.json.gz')));
function free({view,legal}){
  const r=view.request;
  return Boolean(r.active && !r.wait && !r.forceSwitch && !r.teamPreview &&
    (knownTrap(view)?legal.filter(x=>x.startsWith('move ')):legal).length>1);
}
function metrics(){
  let n=0,brier=0;
  const counts=[0,0,0], predicted=[0,0,0];
  return {
    add(obj,choice){
      const total=obj.move+obj.tera+obj.switch;
      assert(total>0);
      const k=choice.startsWith('switch ')?2:choice.endsWith(' terastallize')?1:0;
      n++;counts[k]++;
      [obj.move,obj.tera,obj.switch].forEach((v,i)=>{
        const p=v/total;
        assert(p>=0 && p<=1);
        predicted[i]+=p;
        brier+=(p-Number(i===k))**2;
      });
    },
    get(){return {n,brier:brier/n,predicted:predicted.map(v=>v/n),actual:counts.map(v=>v/n)};}
  };
}
const command=nativeCommand('hybrid','gen9ou');
const players=[[],['--ou-guided','--ou-beliefs']].map(flags=>
  pipePlayer([...command,...flags,'--worlds','4','--threads','1','--nodes','1024'],1000));
(async()=>{
  const results={};
  let games=0,common=0,eligible=0,differ=0,failures=0;
  const all=Array.from({length:4},metrics);
  try{
    for(const style of styles){
      const path=join(dir,'combined-'+style);
      const summary=JSON.parse(readFileSync(join(path,'summary.json')));
      assert(summary.revision===REVISION && summary.unavailable===0 && summary.pairs===6);
      const rows=Array.from({length:4},metrics);
      for(let i=0; i<summary.games; i++){
        const seed=summary.seed+Math.floor(i/2);
        const f=join(path,seed+'-'+(i%2+1));
        const log=read(f), trace=read(f+'.trace');
        const side=i%2?'p2':'p1', format='gen9ou';
        assert.equal(log.players[side],'search');
        assert.equal(log.seed,seed);
        assert.equal(log.revision,REVISION);
        assert.deepEqual(trace.map(r=>[r.side,r.decision.action]),log.inputs);

        for(const player of players) await player.start({side,format,seed:stream(seed,side+'-bot')});
        const game=match(seed,log.players,format,log.fixture);
        let t=game.next(),offset=0;
        while(!t.done){
          const batch=t.value;
          const idx=batch.findIndex(x=>x.side===side);
          if(idx>=0&&!batch[idx].view.request.teamPreview){
            const offer=batch[idx], picks=[];
            for(const player of players){
              const d=await player.decide(offer);
              assert(offer.legal.includes(d.action));
              if(d.fallback) failures++;
              picks.push(d);
            }
            if(batch.length===2&&batch.every(free)){
              eligible++;
              const orig=trace[offset+idx].decision;
              const values=[orig.reasoning?.forecast,picks[0].replyVisits,picks[1].guided?.prior,picks[1].replyVisits];
              if(values.every(Boolean)){
                common++;
                differ+=Number(picks[0].action!==picks[1].action);
                const order=log.inputs[offset+1-idx][1];
                values.forEach((v,j)=>{rows[j].add(v,order);all[j].add(v,order);});
              }
            }
          }
          t=game.next(batch.map(o=>{
            const [s,a]=log.inputs[offset++];
            assert(o.side===s&&o.legal.includes(a));
            return a;
          }));
        }
        assert.deepEqual(t.value,log);
        assert.equal(offset,trace.length);
        games++;
      }
      results[style]=rows.map(m=>m.get());
    }
    console.log(JSON.stringify({games,eligible,common,differ,failures,
      metrics:['archivedForecast','controlAllocation','guidedPrior','guidedAllocation'],
      groups:['move','tera','switch'],totals:all.map(m=>m.get()),results},null,2));
  } finally {for(const p of players)p.stop();}
})().catch(e=>{console.error(e);process.exitCode=1;});
