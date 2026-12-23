import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stability } from '../src/stability';
import { hybridCommand } from '../src/models';
import { REVISION } from '../src/data';
import { pairedStats } from '../src/statistics';

type Game={score:number;unavailable:number};
type Pair={seed:number;games:[Game,Game]};
const path=join(__dirname,'../../benchmarks/stage-5/replies');

// Each seat pair stays together, including when excluding any matchup
// where the referee revealed a hidden restriction after a move was sent.
test('review both independent Random Battle confirmations of the default search',()=>{
  const used = new Set<number>();
  for (const name of ['focused-fresh','focused-confirm']) {
    const read = (f:string)=>readFileSync(join(path,name,f),'utf8');
    const s=JSON.parse(read('summary.json'));
    const stamp=JSON.parse(read('run.json'));
    const audit=JSON.parse(read('corrections.json'));
    const rows:Pair[]=read('pairs.jsonl').trim().split('\n').map(row=>JSON.parse(row));
    assert.equal(rows.length,1000);
    assert.equal(s.verifiedReplays,2000);
    assert.equal(s.format,'gen9randombattle');
    assert.equal(s.revision,REVISION);
    assert.equal(s.budgetMs,100);
    assert.equal(s.workers,2);
    assert.equal(s.playerA.fallbacks+s.playerB.fallbacks,0);
    const candidate=hybridCommand('../tmp/bin/main16').map(x=>x.replace(/\\/g,'/').replace(/^.*\/models\//,'models/'));
    assert.equal(candidate.pop(),'--focus-replies');
    const control=[candidate[0],'--worlds','8',...candidate.slice(1)];
    const a={name:s.playerA.name,command:[...control,'--focus-replies'],budgetMs:s.budgetMs};
    const b={name:s.playerB.name,command:control,budgetMs:s.budgetMs};
    const {format,revision,seed,pairs,node,cpu}=s;
    const hash = createHash('sha256').update(JSON.stringify({
      format,revision,seed,pairs,a,b,trace:true,keep:'all',node,cpu,
    })).digest('hex');
    assert.equal(stamp.identity,hash,'Default model arguments changed since this evaluation');
    const effects=stability(rows);
    assert.deepEqual(audit.stability,effects);
    assert(effects.p1Delta>0 && effects.p2Delta>0);
    assert(effects.sections.every(row=>row.remainingDelta>0));
    const clean:Pair[]=[];
    const expected=new Map<string,number>();
    for (const [i,row] of rows.entries()) {
      assert.equal(row.seed,s.seed+i);
      assert(!used.has(row.seed));
      used.add(row.seed);
      if (row.games.every(g=>!g.unavailable)) clean.push(row);
      row.games.forEach((g,j)=>{if(g.unavailable) expected.set(row.seed+'-p'+(j+1),g.unavailable);});
    }
    assert.equal(expected.size,audit.games);
    const counts=[0,0];
    for (const game of audit.details) {
      const key=game.seed+'-'+game.seat;
      assert.equal(game.corrections.length,expected.get(key));
      expected.delete(key);
      for(const change of game.corrections) {
        assert(['candidate','reference'].includes(change.player));
        counts[Number(change.player==='reference')]++;
      }
    }
    assert.equal(expected.size,0);
    assert.deepEqual(audit.totals,counts);
    assert.equal(s.unavailable,counts[0]+counts[1]);
    assert.equal(audit.uncorrectedPairs,clean.length);
    const estimate=(pairs:Pair[])=>pairedStats(pairs.map(m=>m.games.map(g=>g.score)));
    const unrounded=clean.reduce((sum,{games})=>sum+games[0].score+games[1].score,0)/(2*clean.length);
    assert.equal(unrounded,audit.uncorrectedScore);
    assert(estimate(clean).score95[0]>.5);
    assert(estimate(rows).score95[0]>.5);
  }
});
