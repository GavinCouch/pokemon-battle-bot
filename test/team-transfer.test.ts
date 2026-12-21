import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { matchedComparison, pairedStats } from '../src/statistics';
import { SHA256, PAIRS } from '../src/field';

const root=join(__dirname,'../../benchmarks/research/transfer');
const read=(file:string)=>readFileSync(join(root,file),'utf8');
const json=(file:string)=>JSON.parse(read(file+'.json'));
const report=json('report');

test('the held-out lineup comparison keeps all four games when resampling each opponent',()=>{
  assert.equal(report.fieldDigest,SHA256);
  assert.equal(report.uniqueOpponents,PAIRS);
  assert.equal(report.pilot,false);
  const affected=new Set<number>();
  const [a,b]=['selected','evolved'].map(folder=>{
    const s=json(folder+'/summary'),r=json(folder+'/parity'),native=json(folder+'/native');
    const rows=read(folder+'/pairs.jsonl').trim().split('\n').map(line=>JSON.parse(line));
    const traps=report.traps.filter((row:{pool:string})=>row.pool===s.pool);
    assert.equal(s.playerA.fallbacks+s.playerB.fallbacks,0);
    assert.equal(r.mismatches,0);
    assert.equal(r.rejections,s.unavailable);
    assert.equal(traps.length,s.unavailable);
    assert.equal(native.requests,s.playerA.decisions-s.games);
    assert.equal(rows.length,PAIRS);
    for(const [i,row] of rows.entries()){
      assert.equal(row.seed,report.seed+i);
      assert.equal(row.games.length,2);
      for(const [k,g] of row.games.entries()) {
        const found=traps.filter((x:{seed:number;side:string})=>x.seed===row.seed && x.side==='p'+(k+1));
        assert.equal(found.length,g.unavailable);
        if(found.length)affected.add(row.seed);
      }
    }
    const estimate=pairedStats(rows.map(r=>r.games.map((g:{score:number})=>g.score)));
    assert.deepEqual(estimate.score95,s.score95);
    return rows;
  });
  assert.equal(affected.size,2);
  const keep=(r:{seed:number})=>!affected.has(r.seed);
  assert.deepEqual(matchedComparison(a,b),report.total);
  assert.deepEqual(matchedComparison(a.filter(keep),b.filter(keep)),report.unaffected);
});
