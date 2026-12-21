import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkDraws, checkConfirmation, checkRegistry, identity, review, verifyRun, type Registry } from '../src/research';
import { pairedStats } from '../src/statistics';

const file = join(__dirname, '../../benchmarks/research/screen.json');
const registry = (): Registry => JSON.parse(readFileSync(file,'utf8'));

test('screening used disjoint player matchups and identical team pilots', () => {
  checkRegistry(registry());
  const r = registry();
  const selected = r.variants.find(v => v.pool==='selected')!;
  const evolved = r.variants.find(v => v.pool==='evolved')!;
  assert.equal(selected.seed,evolved.seed);
  assert.equal(r.variants.length,15);
});

test('every matchup has an audit for the right opponents and no full team overlaps', () => {
  const report = JSON.parse(readFileSync(file.replace('screen.json', 'screen-draws.json'), 'utf8'));
  const r = registry();
  checkDraws(r,report);
  report.results[0].overlaps = 1;
  assert.throws(() => checkDraws(r,report), /Exact training/);
  report.results[0].overlaps = 0;
  report.results[0].seed++;
  assert.throws(() => checkDraws(r,report));
});

test('the additional comparisons preserve clocks, baseline and held-out teams', () => {
  const screen=registry();
  const load=(name:string)=>JSON.parse(readFileSync(file.replace('screen.json',name),'utf8'));
  const extra=load('extra.json');
  assert.deepEqual(extra.variants.map((x:{id:string})=>x.id).sort(),['continuation','response','rosters','spend']);
  checkDraws(extra,load('extra-draws.json'));
  checkRegistry({...screen,variants:[...screen.variants,...extra.variants]});
  extra.variants[0].seed=screen.variants[0].seed;
  assert.throws(()=>checkRegistry({...screen,variants:[...screen.variants,...extra.variants]}), /Overlapping/);
});

test('a second block must retain all players, flags, model digests and clocks', () => {
  const a = registry(), fresh = registry();
  function update() {
    for (const v of fresh.variants) v.identity = identity(fresh, v);
  }
  assert.throws(() => checkConfirmation(a,fresh), /Reuse/);
  for (const v of fresh.variants) v.seed += 1000000;
  update();
  checkConfirmation(a, fresh);
  const v = fresh.variants[0];
  v.a.budgetMs++;
  update();
  assert.throws(() => checkConfirmation(a, fresh), /Unequal clocks/);
  v.a.budgetMs--;
  v.a.command.push('--nodes','400');
  update();
  assert.throws(() => checkConfirmation(a,fresh), /Fixed work/);
  v.a.command.length -= 2;
  update();
  v.files[v.a.command[0]] = '0'.repeat(64);
  assert.throws(() => checkConfirmation(a,fresh), /Different trial files/);
});

test('reject a reused matchup, missing team arm, altered baseline or edited command', () => {
  const r = registry();
  const v = r.variants[2];
  v.seed = r.variants[1].seed + r.pairs - 1;
  v.identity = identity(r,v);
  assert.throws(() => checkRegistry(r), /Overlapping/);
  const broken = registry();
  broken.variants = broken.variants.filter(v=>v.pool!=='selected');
  assert.throws(() => checkRegistry(broken), /both arms/);
  const changed = registry();
  changed.variants[1].b.command.push('--focus-replies');
  assert.throws(() => checkRegistry(changed), /Baseline changed/);
  const edited = registry();
  edited.variants[0].a.command.push('--focus-replies');
  assert.throws(() => checkRegistry(edited),/Settings differ/);
});

test('result review recalculates all paired outcomes and requires independent replay evidence', () => {
  // Synthetic local records exercise the checker. No generated records are published.
  const r = registry();
  const v = r.variants[0];
  const root = mkdtempSync(join(tmpdir(),'review-'));
  try {
    const write = (name:string,data:object) => writeFileSync(join(root,name+'.json'),JSON.stringify(data));
    const rows = Array.from({length:r.pairs},(_, i) => ({seed:v.seed+i,
      games:[i%3 ? 1:0, i%4 ? 1:0].map(score=>({score,turns:3,unavailable:0}))}));
    const stats = pairedStats(rows.map(p => p.games.map(g=>g.score)));
    const {start,identity,checkedAt} = v;
    const base = {format:r.format, revision:r.revision,seed:v.seed,games:stats.games};
    const player = {decisions:12000,medianMs:48,p95Ms:58,maxMs:82,fallbacks:0};
    const summary = {...base, ...stats, pairs:r.pairs, verifiedReplays:stats.games, turns:stats.games*3,
      workers:r.workers,cpu:r.cpu,node:r.node,pool:v.pool,checkedAt,budgetMs:r.budgetMs,unavailable:0,
      playerA:{...player,name:v.a.name},playerB:{...player,name:v.b.name}};
    write('run',{start,identity,checkedAt});
    write('summary',summary);
    write('audit',{...base,player:v.a.name,opponent:v.b.name,fallbackGames:[0,0]});
    write('native',{...base,requests:10000,typeChecks:10000});
    write('parity',{...base,mismatches:0,rejections:0});
    writeFileSync(join(root,'pairs.jsonl'),rows.map(x=>JSON.stringify(x)).join('\n'));
    assert.equal(verifyRun(r,v.id,root).result.score,stats.score);
    write('summary',{...summary,score:0});
    assert.throws(() => verifyRun(r,v.id,root), /score/);
    write('summary',summary);
    write('parity',{...base,mismatches:1,rejections:0});
    assert.throws(() => verifyRun(r,v.id,root));
    assert.throws(() => review(r,'unlisted',root), /Unknown experiment/);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});
