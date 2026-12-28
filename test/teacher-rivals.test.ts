import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {matchedComparison, pairedStats, type Matchup} from '../src/statistics';

const payload = (name: string) => JSON.parse(readFileSync('docs/ou-' + name + '.json', 'utf8'));
const direct = payload('teacher-direct');
const longer = payload('combined-field');
const digest = /^[a-f0-9]{64}$/;
const variants = ['shipped', 'trial'] as const;

// Each block uses both players on both seats of each fixed fixture.
const schedule = [
  ['alakazam', 'Alakazam', 292010000, 240, 525, 25, 16, 'mixed', 'mixed'],
  ['foul', 'Foul', 292030000, 64, 2250, 250, 16, 'extended', 'extended'],
  ['kakuna', 'Kakuna', 292050000, 96, 325, 25, 12, 'mixed', 'extended'],
  ['superkazam', 'Superkazam', 292070000, 96, 325, 25, 12, 'extended', 'mixed'],
  ['kadabra', 'Kadabra4', 292090000, 96, 325, 25, 12, 'mixed', 'extended'],
] as const;

function matchups(seed: number, legs: string, affected: Set<number>, charge?: number) {
  const rows: Matchup[] = [];
  for (let i=0; i<legs.length; i+=2) {
    const games = [i, i+1].map(k => {
      if (charge !== undefined && affected.has(k)) return {score: charge};
      return {score: legs[k] === 'D' ? .5 : Number(legs[k] === 'W')};
    });
    rows.push({seed: seed + i/2, games});
  }
  return rows;
}

test('the amended rival blocks remain separate from qualification', () => {
  const occupied = new Set<number>();
  function reserve(id: number) {
    assert(Number.isSafeInteger(id) && !occupied.has(id), 'duplicate fixture or seed ' + id);
    occupied.add(id);
  }
  for (const panel of [...direct.arms, ...Object.values<any>(longer.blocks)]) {
    panel.fixtures.forEach((f: number, k: number) => {
      reserve(f);
      reserve(panel.seed+k);
    });
  }
  const files = new Map<string,string[]>();
  for (const [id,name,seed,n,limit,buffer,workers,a,b] of schedule) {
    const report = payload('rival-'+id);
    const keys = [id+'-a',id+'-b'];
    assert.equal(report.rival,name);
    assert.deepEqual(Object.keys(report.blocks),keys);
    assert.equal(report.qualification,longer.qualification);
    assert.equal(report.main,longer.main);
    assert.equal(report.simulator,longer.revision);
    assert.equal(report.upstream,longer.upstream);
    assert.equal(report.model,longer.model);
    assert.equal(report.reservation,'8601eef7a83be7c2ed7d27ec4975cc2908fb9480cfb76d48c3d142bd99a9297f');
    for (const value of [report.review,report.replay,report.instrumentation,report.stalled]) assert.match(value,digest);
    assert.deepEqual([report.credit,report.release,report.supplemental,report.defaultChanged],[0,false,true,false]);
    const samples: Matchup[][] = Array.from({length: 12}, () => []);
    let orders = 0, events = 0, changed = 0;
    for (const [j,key] of keys.entries()) {
      const block = report.blocks[key];
      assert.deepEqual([block.seed, block.pairs, block.limit, block.buffer, block.workers, block.pool],
        [seed + j*10000,n,limit,buffer,workers,j===0?a:b]);
      assert.equal(block.fixtures.length,n);
      block.fixtures.forEach((f: number,i: number) => {
        reserve(f);
        reserve(block.seed+i);
      });
      assert.deepEqual(Object.keys(block.arms),variants);
      assert.equal(block.changedPairs.length,block.changedOpenings);
      assert.deepEqual(block.changedPairs,[...new Set<number>(block.changedPairs)].sort((i,k) => i-k));
      assert(block.changedPairs.every((p: number) => Number.isInteger(p) && p>=0 && p<n));
      changed+=block.changedOpenings;
      const rows: Matchup[][] = Array.from({length: 12}, () => []);
      for (const [i,version] of variants.entries()) {
        const arm = block.arms[version];
        for (const [k,values] of [[version,arm.files.a],[name,arm.files.b]] as const) {
          assert(values.length > 0);
          for (const v of values) assert.match(v, digest);
          if (!files.has(k)) files.set(k,values);
          assert.deepEqual(values,files.get(k));
        }
        assert.equal(arm.files.a.at(-1),i ? report.model :
          '422c81a3539be1cde65283dbaaf550e9e4cabd582f55c3be74ed18c0662a0dfd');
        assert.equal(arm.orderedLegs.length,2*n);
        assert.match(arm.orderedLegs,/^[WLD]+$/);
        assert.equal(arm.verified,2*n);
        assert.deepEqual([arm.unavailable,arm.parity.mismatches,arm.parity.rejections],[0,0,0]);
        assert(arm.parity.messages>0);
        events+=arm.parity.messages;
        const affected = new Set<number>();
        const inner = [new Set<number>(), new Set<number>()];
        assert.equal(arm.measures.length,2);
        for (const [side,log] of arm.measures.entries()) {
          let late = 0;
          let previous = -1;
          for (const entry of log.innerCounts) {
            assert(Array.isArray(entry) && entry.length === 2);
            const [index, count] = entry;
            assert(Number.isSafeInteger(index) && previous < index && index < 2*n);
            assert(Number.isSafeInteger(count) && count > 0);
            previous = index;
            inner[side].add(index);
            late += count;
          }
          assert.equal(late, log.innerLate);
          assert(late <= log.clock.decisions);
          assert(log.lateOrders.every((leg: number) => inner[side].has(leg)));
          assert.equal(log.clock.overBudget,log.lateOrders.length);
          assert.equal(log.fallbacks,log.fallbackOrders.length);
          for (const leg of [...log.lateOrders,...log.fallbackOrders]) {
            assert(Number.isInteger(leg) && leg>=0 && leg<2*n);
            affected.add(leg);
          }
          orders+=log.clock.decisions;
          assert.equal(log.clock.decisions,log.state.requests+2*n);
          assert(log.state.typeChecks>0 && log.state.hiddenChecks>0);
          if (!side) assert(log.state.actualPlayerHiddenChecks>0);
          else assert.equal(arm.adapter.requests,log.clock.decisions);
        }
        assert.equal(arm.adapter.games,2*n);
        assert.equal(affected.size,arm.affectedGames);
        rows[i]=matchups(block.seed,arm.orderedLegs,affected);
        rows[i+2]=matchups(block.seed,arm.orderedLegs,affected,1-i);
        const pace = arm.pace;
        for (const positions of [pace.caps,pace.beyond,pace.eight,pace.visible]) {
          assert.deepEqual(positions,[...new Set<number>(positions)].sort((x,y)=>x-y));
          assert(positions.every((v: number)=>Number.isSafeInteger(v) && v>=0 && v<2*n));
        }
        assert.equal(pace.caps.length>0,pace.maxTurns>1000);
        assert.equal(pace.beyond.length>0,pace.maxTurns>200);
        assert.equal(pace.eight.length>0,pace.maxDouble>=8);
        assert.equal(pace.visible.length>0,pace.maxVisible>=8);
        assert(pace.maxDouble<=pace.maxTurns && pace.both<=pace.regular && pace.regular<=pace.turns);
        assert(pace.caps.every((k: number)=>arm.orderedLegs[k]==='D' && pace.beyond.includes(k)));
        const adverse = new Set<number>([...affected,...pace.beyond,...pace.eight]);
        for (let k=0; k<2*n; k++) if (arm.orderedLegs[k]==='D') adverse.add(k);
        rows[i+4]=matchups(block.seed,arm.orderedLegs,new Set<number>(pace.caps),1-i);
        rows[i+6]=matchups(block.seed,arm.orderedLegs,adverse,1-i);
        rows[i+8]=matchups(block.seed,arm.orderedLegs,inner[0],1-i);
        rows[i+10]=matchups(block.seed,arm.orderedLegs,new Set([...inner[0],...inner[1]]),1-i);
        assert.deepEqual(arm.score,pairedStats(rows[i].map(r=>r.games.map(g=>g.score))));
      }
      assert.deepEqual(block.effects.full,matchedComparison(rows[0],rows[1]));
      assert.deepEqual(block.effects.boundary,matchedComparison(rows[2],rows[3]));
      assert.deepEqual(block.sensitivity.cap,matchedComparison(rows[4],rows[5]));
      assert.deepEqual(block.sensitivity.adverse,matchedComparison(rows[6],rows[7]));
      assert.deepEqual(block.sensitivity.innerPlayer,matchedComparison(rows[8],rows[9]));
      assert.deepEqual(block.sensitivity.innerAny,matchedComparison(rows[10],rows[11]));
      rows.forEach((group,k) => samples[k].push(...group));
    }
    assert.equal(report.combined.changedOpenings,changed);
    assert.deepEqual(report.combined.full,matchedComparison(samples[0],samples[1]));
    assert.deepEqual(report.combined.boundary,matchedComparison(samples[2],samples[3]));
    assert.deepEqual(report.sensitivity.cap,matchedComparison(samples[4],samples[5]));
    assert.deepEqual(report.sensitivity.adverse,matchedComparison(samples[6],samples[7]));
    assert.deepEqual(report.sensitivity.innerPlayer,matchedComparison(samples[8],samples[9]));
    assert.deepEqual(report.sensitivity.innerAny,matchedComparison(samples[10],samples[11]));
    assert.deepEqual(report.parity,{games:n*8,orders,events,rejections:0,credit:0});
    if (id === 'foul') {
      assert.equal(report.sensitivity.innerAny.delta,-1);
      for (const key of keys) for (const version of variants) {
        assert.equal(report.blocks[key].arms[version].measures[1].innerCounts.length,2*n);
      }
    }
  }
});
