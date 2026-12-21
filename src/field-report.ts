import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVISION } from './data';
import { fieldFixture, fieldTeam, STYLES, type Style, SHA256, FIRST_SEED, PAIRS } from './field';
import { pairedStats, quantile, type Matchup } from './statistics';

interface Draw { styles:[Style,Style]; scores:[number,number] }
const round = (v:number)=>Number(v.toFixed(6));

// A pair provides two observations on the same team: one from each
// player's perspective. If both teams are in a group, they still belong
// to the same bootstrap cluster. Resample its numerator and size together.
export function byStyle(draws: Draw[], style: Style) {
  const sample: {own:number; facing:number; n:number}[] = [];
  for (const {styles,scores} of draws) {
    assert.equal(styles.length,2);
    assert.equal(scores.length,2);
    assert(styles.every(s=>STYLES.includes(s)) && scores.every(v=>[0,.5,1].includes(v)));
    const row = {own:0,facing:0,n:0};
    for (const i of [0,1]) if (styles[i] === style) {
      row.own += scores[i];
      row.facing += scores[1-i];
      row.n++;
    }
    if (row.n) sample.push(row);
  }
  if (!sample.length) return null;
  let own=0, facing=0, teams=0;
  for (const row of sample) {
    own += row.own;
    facing += row.facing;
    teams += row.n;
  }
  let state=0x7fa18251;
  const boot: number[] = [];
  for (let i=0;i<10000;i++) {
    let points=0, n=0;
    for (let k=0;k<sample.length;k++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const row = sample[Math.floor((state>>>0)/4294967296*sample.length)];
      points+=row.own+row.facing-row.n;
      n+=row.n;
    }
    boot.push(points/n);
  }
  boot.sort((a,b)=>a-b);
  return {teams,pairs:sample.length,using:round(own/teams),facing:round(facing/teams),
    referenceUsing:round(1-facing/teams),delta:round((own+facing-teams)/teams),
    delta95:[round(quantile(boot,.025)),round(quantile(boot,.975))],
    degenerate:boot[0]===boot.at(-1)};
}

export function analyze(dir:string) {
  const s = JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  assert.equal(s.format,'gen9ou');
  assert.equal(s.revision,REVISION);
  assert.equal(s.pool,'field');
  assert.equal(s.fieldDigest,SHA256);
  assert.equal(s.pairs,PAIRS);
  assert.equal(s.verifiedReplays,2*PAIRS);
  assert.equal((s.seed-FIRST_SEED)%PAIRS,0,'Expected an entire registered block');
  const rows = readFileSync(join(dir,'pairs.jsonl'),'utf8').trim().split('\n')
    .map(line=>JSON.parse(line) as Matchup);
  assert.equal(rows.length,PAIRS);
  const draws = rows.map(({seed,games},i): Draw=>{
    assert.equal(seed,s.seed+i);
    assert.equal(games.length,2);
    const [a,b]=fieldFixture(seed);
    return {styles:[fieldTeam(a).style,fieldTeam(b).style],scores:[games[0].score,games[1].score]};
  });
  const total = pairedStats(draws.map(x=>x.scores));
  for (const [k,v] of Object.entries(total)) assert.deepEqual(s[k],v,k);
  const groups = STYLES.map(style=>[style,byStyle(draws,style)] as const);
  assert.equal(groups.reduce((n,[,g])=>n+(g?.teams??0),0),2*PAIRS);
  return {format:s.format,revision:s.revision,fieldDigest:SHA256,seed:s.seed,
    fallbacks:[s.playerA.fallbacks,s.playerB.fallbacks],total,groups:Object.fromEntries(groups)};
}

if (require.main===module) {
  assert(process.argv.length===3,'Pass a complete field benchmark directory');
  console.log(JSON.stringify(analyze(process.argv[2]),null,2));
}
