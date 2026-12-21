import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { pairedStats } from '../src/statistics';

const root=join(__dirname,'../..');
const {checkedRun,compareTeams,render,rows}=require(join(root,'scripts/results.mjs'));
const template = readFileSync(join(root,'scripts/templates/results.html'),'utf8');

test('the offline report rebuilds scores from the archived pairs and does not request remote scripts',()=>{
  const reports=rows();
  assert(reports.length>=37);
  for (const result of reports) {
    assert.equal(result.verifiedReplays,result.pairs*2);
    assert.equal(result.winsBySeat[0]+result.winsBySeat[1],result.wins);
    assert(!result.player.toLowerCase().includes('pokerus'));
    assert(!result.opponent.toLowerCase().includes('pokerus'));
  }
  const danger='</script><script>throw "bad"</script>';
  const view=render([{label:danger}],template);
  const embedded=view.match(/<script type="application\/json" id="data">([^]*?)<\/script>/);
  assert(embedded);
  assert.equal(JSON.parse(embedded[1])[0].label,danger);
  assert(!view.includes(danger));
  assert(!/<script [^>]*src=/.test(view));
  const code=view.match(/<script>([^]*?)<\/script>/);
  assert(code);
  new Script(code[1]);
  assert.throws(()=>render([], '<!--RESULTS--><!--RESULTS-->'));
});

test('a lineup comparison requires matched seeds and uses both seat pairs per opponent',()=>{
  const dir=mkdtempSync(join(tmpdir(),'results-'));
  const put=(pool:string,seed:number,first:number)=>{
    const path=join(dir,pool);
    mkdirSync(path,{recursive:true});
    const player={decisions:2000,medianMs:1,p95Ms:2,overBudget:0,fallbacks:0};
    const scores=Array.from({length:1000},()=>[first,0.5]);
    const head={seed,format:'gen9ou',pool,revision:'r',cpu:'cpu',workers:1,node:process.version,
      budgetMs:50,playerA:player,playerB:player,pairs:1000,verifiedReplays:2000,turns:2000,unavailable:0,
      ...pairedStats(scores)};
    writeFileSync(join(path,'summary.json'),JSON.stringify(head));
    writeFileSync(join(path,'pairs.jsonl'),scores.map((pair,i)=>JSON.stringify({seed:seed+i,
      games:pair.map(score=>({score,turns:1,unavailable:0}))})).join('\n'));
    return path;
  };
  try {
    const a=put('selected',10,0), b=put('evolved',10,1);
    const result=compareTeams(a,b);
    assert.equal(result.diff.before,.25);
    assert.equal(result.diff.after,.75);
    assert.equal(result.diff.delta,.5);
    assert.equal(result.diff.improved,1000);
    assert.equal(result.diff.degenerate,true);
    put('evolved',1000,1);
    assert.throws(()=>compareTeams(a,b),/seed/);
    const path=join(a,'summary.json');
    writeFileSync(path,JSON.stringify({...JSON.parse(readFileSync(path,'utf8')),score95:[0,0]}));
    assert.throws(()=>checkedRun(a),/score95/);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
