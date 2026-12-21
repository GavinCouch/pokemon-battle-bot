// Reproduce all five group scores without downloading any player teams.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {FIRST_SEED, PAIRS, SHA256, STYLES, type Style} from '../src/field';
import {byStyle} from '../src/field-report';
import {pairedStats, type Matchup} from '../src/statistics';

test('the field trial uses the registered group counts and keeps both seats in each sample',()=>{
  const file=(name:string)=>readFileSync(join(__dirname,'../../benchmarks/research/field',name),'utf8');
  const manifest=JSON.parse(file('manifest.json'));
  const report=JSON.parse(file('focus/groups.json'));
  assert.equal(manifest.sha256,SHA256);
  assert.equal(report.fieldDigest,SHA256);
  const rows:Matchup[]=file('focus/pairs.jsonl').trim().split('\n').map(line=>JSON.parse(line));
  const labels:[number,Style,Style][]=file('focus/styles.jsonl').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows.length,PAIRS);
  assert.equal(labels.length,PAIRS);
  const counts:Record<string,number>={};
  const draws=rows.map(({seed,games},i)=>{
    const [n,a,b]=labels[i];
    assert.equal(seed,FIRST_SEED+i);
    assert.equal(n,seed);
    const key=[a,b].sort().join('/');
    counts[key]=(counts[key]??0)+1;
    return {styles:[a,b] as [Style,Style],scores:games.map(g=>g.score) as [number,number]};
  });
  assert.equal(manifest.draws[0].start,FIRST_SEED);
  assert.deepEqual(counts,manifest.draws[0].matchups);
  assert.deepEqual(pairedStats(draws.map(g=>g.scores)),report.total);
  for (const style of STYLES) assert.deepEqual(byStyle(draws,style),report.groups[style]);
});
