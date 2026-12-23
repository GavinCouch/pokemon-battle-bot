import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { diagnostic, report, table } from '../src/study-report';
import { stability } from '../src/stability';

const root = join(__dirname, '../../benchmarks/research');

test('published study results and pending tests are reproduced from registered data',()=>{
  const md = report(root);
  assert.equal(md,readFileSync(join(root,'RESULTS.md'),'utf8').replace(/\r\n/g,'\n'));
  assert.match(md,/attention/);
  assert.match(md,/puct/);
  assert.match(md,/mix/);
  assert.match(md,/forecast/);
  assert.match(md,/teams/);
  assert(!md.includes('NaN'));
});

test('the summary detects a score carried by one seat or a single group',()=>{
  const make = (p1:number,p2:number,i:number) => ({
    seed:10+i, games:[p1,p2].map(score=>({score,turns:1,unavailable:0}))});
  const one = Array.from({length:100},(_,i)=>make(1,Number(i<10),i));
  const a = diagnostic({stability:stability(one)});
  assert(!a.seats);
  assert.equal(a.min,0);
  const both = Array.from({length:100},(_,i)=>make(1,1,i));
  const b = diagnostic({stability:stability(both)});
  assert(b.seats);
  assert.equal(b.min,.5);
});

test('incomplete or unregistered result files cannot enter a report',()=>{
  const tmp=mkdtempSync(join(tmpdir(),'study-'));
  try {
    for (const name of ['screen.json','screen-draws.json']) copyFileSync(join(root,name),join(tmp,name));
    assert.match(table(tmp,['screen']),/Awaiting verified results/);
    const dir=join(tmp,'screen');
    mkdirSync(dir);
    const foreign=join(dir,'other.json');
    writeFileSync(foreign,'{}');
    assert.throws(()=>table(tmp,['screen']),/Unregistered/);
    rmSync(foreign);
    mkdirSync(join(dir,'puct'));
    assert.throws(()=>table(tmp,['screen']),/Missing review/);
    assert(!existsSync(join(dir,'puct.json')));
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
