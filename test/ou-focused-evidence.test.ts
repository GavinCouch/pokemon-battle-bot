import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Teams, toID } from '#showdown';
import { REVISION } from '../src/data';
import { ouTeam, testFixture } from '../src/formats';
import { nativeCommand, ouCommand } from '../src/models';
import { stability } from '../src/stability';
import { pairedStats } from '../src/statistics';

const root = join(__dirname, '../../benchmarks/research/retest-20261221');
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const read = (id: string) => JSON.parse(readFileSync(join(root, id + '.json'), 'utf8'));

function fingerprint(index: number) {
  const team = Teams.unpack(ouTeam(index));
  assert(team && team.length === 6);
  const stats = (values: Partial<StatsTable> | undefined, fallback: number) =>
    (['hp','atk','def','spa','spd','spe'] as const).map(k => values?.[k] ?? fallback);
  const sets = team.map(p => [toID(p.species), toID(p.ability), toID(p.item), p.level ?? 100,
    toID(p.nature), toID(p.teraType), p.moves.map(toID).sort(), stats(p.evs, 0), stats(p.ivs, 31)]);
  return hash(JSON.stringify(sets.map(s => JSON.stringify(s)).sort()));
}

test('OU focused replies use the tested models, corrected engine comparison and two disjoint draws', () => {
  const used = new Set<string>();
  const command = [...nativeCommand('hybrid', 'gen9ou'), '--focus-replies'];
  assert.deepEqual(command, [...ouCommand(command[0]), '--focus-replies']);
  assert.deepEqual(command.slice(1), ['--ou-transfer', '--ou-policy', command[3],
    '--value', command[5], '--stratified', '--reply-weight', '0.72', '--focus-replies']);
  for (const id of ['isolate-a', 'isolate-b']) {
    const {baseline, comparison, summary, drawDigest} = read(id);
    assert.equal(baseline, 'f7410d75d3703452d7533c0ccd8e4a8d42e43734');
    assert.equal(comparison.candidateFlag, command.at(-1));
    assert.equal(comparison.sha256.playerA, comparison.sha256.playerB);
    assert.equal(comparison.sha256.policy, hash(readFileSync(command[3])));
    assert.equal(comparison.sha256.value, hash(readFileSync(command[5])));
    const rows = Array.from({length: 1000}, (_, i) => {
      const teams = testFixture(summary.seed + i, 'extended').map(fingerprint);
      for (const team of teams) {
        assert(!used.has(team), 'Repeated team in the focused comparison');
        used.add(team);
      }
      return teams.sort().join(':');
    });
    assert.equal(hash(rows.join('\n')), drawDigest);
  }
});

for (const [id, seed, positive] of [
  ['isolate-a', 112010000, true], ['isolate-b', 113010000, true],
  ['reply-adjust', 117010000, false], ['paired-root', 118010000, false],
] as const) {
  test('recompute local seat scores and inspect audited coverage for ' + id, () => {
    const {summary: s, checks: c, scores, comparison} = read(id);
    assert.deepEqual([s.format, s.revision, s.seed, s.pool, s.budgetMs, s.pairs, s.verifiedReplays,
      comparison.threads, comparison.worlds], ['gen9ou', REVISION, seed, 'extended', 50, 1000, 2000, 1, 8]);
    assert.deepEqual([c.repeatedTeams, c.exactOverlap, s.unavailable, c.mismatches, c.rejections,
      s.playerA.fallbacks, s.playerB.fallbacks], [0,0,0,0,0,0,0]);
    assert(c.publicEvents > 0);
    for (const [player, audit] of [[s.playerA, c.candidate], [s.playerB, c.reference]]) {
      assert.equal(audit.games, 2000);
      assert.equal(audit.requests, player.decisions - s.games);
      assert(audit.hiddenChecks > 0 && audit.boostChecks > 0 && audit.typeChecks > 0);
    }
    const pairs: number[][] = scores.flatMap((line: string) => {
      assert(/^[WDL]{2}( [WDL]{2}){24}$/.test(line));
      return line.split(' ').map(pair => [...pair].map(x => x === 'W' ? 1 : x === 'D' ? .5 : 0));
    });
    assert.equal(pairs.length, 1000);
    const result = pairedStats(pairs);
    for (const [key,value] of Object.entries(result)) assert.deepEqual(s[key], value);
    const st = stability(pairs.map((pair,i) => ({seed: seed + i, games: pair.map(score => ({score}))})));
    assert.deepEqual([st.p1Delta, st.p2Delta], c.seatDeltas);
    assert.equal(Math.min(...st.sections.map(x => x.remainingDelta)), c.minLeaveOut);
    const drop = new Set(c.duplicateInputSequences);
    const filtered = pairs.filter((_,i) => !drop.has(seed + i));
    assert.equal(filtered.length + drop.size, pairs.length);
    assert.deepEqual(pairedStats(filtered), c.sensitivity);
    if (positive) {
      assert(result.score95[0] > .5 && c.sensitivity.score95[0] > .5);
      assert(st.p1Delta > 0 && st.p2Delta > 0 && c.minLeaveOut > 0);
    } else {
      assert(result.score95[0] <= .5 && result.score95[1] >= .5);
    }
  });
}

test('integrated control, disjoint fixtures and paired scores keep the failed second gate visible',()=>{
  const study=JSON.parse(readFileSync('docs/ou-apex-focus.json','utf8'));
  assert.equal(study.revision,REVISION);
  assert.equal(study.trainingCredit,0);
  assert.equal(study.a.engine,study.b.engine);
  assert.deepEqual(study.a.args.filter((v:string)=>v!=='--focus-replies'),study.b.args);
  assert.equal(study.budgetMs,50);
  const command=nativeCommand('hybrid','gen9ou');
  assert(!command.includes('--focus-replies'));
  assert.deepEqual(study.b.args,[...command.slice(1).map(v=>v.endsWith('.safetensors')?'sha256:'+hash(readFileSync(v)):v),
    '--worlds','8','--threads','1']);
  assert.equal(study.blocks.length,2);
  const used=new Set<string>();
  for(const [i,b] of study.blocks.entries()){
    assert.equal(b.seed,[251010000,251020000][i]);
    assert.equal(b.pool,['extended','mixed'][i]);
    const trials=Array.from({length:1000},(_,j)=>testFixture(b.seed+j,b.pool).map(id=>{
      const key=fingerprint(id);
      assert(!used.has(key));used.add(key);return key;
    }));
    assert.equal(hash(JSON.stringify(trials)),b.sha256);
    assert.equal(b.duplicatePairs+b.duplicateTeams+b.unavailable+b.parityMismatches+b.playerA.fallbacks+b.playerB.fallbacks,0);
    assert.equal(b.verifiedReplays,2000);
    assert(b.parityMessages>0);
    assert.deepEqual(b.requests,[b.playerA.decisions-2000,b.playerB.decisions-2000]);
    const pairs=b.pairs.split(' ').map((row:string)=>{
      assert(/^[LTW]{2}$/.test(row));return [...row].map(x=>'LTW'.indexOf(x)/2);
    }) as number[][];
    assert.equal(pairs.length,1000);
    const result=pairedStats(pairs);
    for(const k of ['wins','ties','losses','score','score95'] as const)assert.deepEqual(result[k],b[k]);
    assert.equal(result.score95[0]>.5,i===0);
    const s=stability(pairs.map((pair,j)=>({seed:b.seed+j,games:pair.map(score=>({score}))})));
    assert.deepEqual([s.p1Delta,s.p2Delta],[b.stability.p1,b.stability.p2]);
    const cleaned=pairs.filter((_,j)=>!b.stability.identicalOrders.includes(b.seed+j));
    assert.deepEqual(pairedStats(cleaned).score95,b.stability.sensitivity);
    for(const group of b.stability.subgroups){
      const rows=pairs.filter((_,j)=>['UU','UU','RU','RU','NU','PU'][Math.floor(testFixture(b.seed+j,'mixed')[0]/2)%6]===group.tier);
      assert.equal(rows.length,group.pairs);
      assert.deepEqual(pairedStats(rows).score95,group.score95);
    }
  }
});

test('stress screens retain failed trials and count no training games',()=>{
  const report=JSON.parse(readFileSync('docs/ou-apex-screen.json','utf8'));
  assert(report.diagnosticOnly && report.revision===REVISION && report.trainingCredit===0);
  assert.equal(report.matrix.length,8);
  for(const [arm,wins,failures] of [['base',55,0],['focus',53,0],['combined',22,9]] as const){
    let total=0, fallback=0;
    for(const block of report.matrix){
      const r=block[arm];
      const pairs=r.seats.split(' ').map((s:string)=>[...s].map(x=>'LTW'.indexOf(x)/2));
      const scores=pairedStats(pairs);
      assert.equal(scores.games,r.verifiedReplays);
      assert.equal(scores.score,r.score);
      total+=scores.wins;fallback+=r.fallbacks;
    }
    assert.equal(total,wins);
    assert.equal(fallback,failures);
  }
});
