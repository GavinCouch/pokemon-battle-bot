// Offline only. Run after npm run build with two complete --trace --keep all
// benchmarks. Reconstruct each simultaneous request, never infer orders from
// public moves (a Pokemon can faint before executing its submitted order).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import formats from '../dist/src/formats.js';
import freshness from '../dist/src/freshness.js';
import players from '../dist/src/players.js';
import stats from '../dist/src/statistics.js';

const kinds = ['move','tera','switch'];
const ratio = (sum,n) => n ? Number((sum/n).toFixed(8)) : null;
const positive = n => Number.isSafeInteger(n) && n > 0;
const finite = n => Number.isFinite(n) && n >= 0;
function probability(x) {
  assert(Number.isFinite(x) && x >= -1e-12 && x <= 1+1e-12, 'Invalid probability');
  return Math.min(1,Math.max(0,x));
}

function distribution(decision) {
  // response.other is undistributed uncertainty. Only forecast assigns the
  // whole unit mass to the three mutually exclusive realized order classes.
  const f = decision.reasoning?.forecast;
  if (f === undefined) return;
  assert(f && same(Object.keys(f).sort(),kinds.slice().sort()), 'Invalid forecast schema');
  const p = kinds.map(k=>probability(f[k]));
  assert(Math.abs(p.reduce((a,b)=>a+b)-1) <= 1e-6, 'Invalid forecast mass');
  return p;
}

function reliability() {
  let n=0, sum=0, actual=0, squared=0;
  const bins = Array.from({length:5},(_,i)=>({from:i/5,n:0,p:0,y:0}));
  return {
    add(p,y) {
      n++;
      sum+=p;
      actual+=y;
      squared+=(p-y)**2;
      const b=bins[Math.min(4,Math.floor(5*p))];
      b.n++;
      b.p+=p;
      b.y+=y;
    },
    summary() {
      return {count:n, predicted:ratio(sum,n), observed:ratio(actual,n), brier:ratio(squared,n),
        bins:bins.filter(b=>b.n).map(b=>({from:b.from,n:b.n,predicted:ratio(b.p,b.n),observed:ratio(b.y,b.n)}))};
    },
  };
}

function measurements() {
  let eligible=0, supported=0, squared=0, mass=0, estimateGames=0, forecastGames=0;
  const strategy=reliability(), standard=reliability();
  let partial=0, sumSupport=0, observed=0, cells=0, levelK=0, worlds=0;
  const responses=kinds.map(reliability), estimates=reliability(), firstEstimate=reliability();
  return {
    game(samples,score) {
      let win=false, reply=false;
      for (const {estimate,p,order,model,draws} of samples) {
        eligible++;
        if (estimate !== undefined) {
          estimates.add(estimate,score);
          if (model?.status === 'estimated') {
            strategy.add(estimate,score);
            assert(positive(draws) && positive(model.observedCells) && model.observedCells<=model.cells);
            sumSupport+=probability(model.support);
            observed+=model.observedCells;
            cells+=model.cells;
            if (model.levelKWorlds!==undefined) {
              assert(Number.isInteger(model.levelKWorlds) && model.levelKWorlds>=0 && model.levelKWorlds<=draws);
              levelK+=model.levelKWorlds;
              worlds+=draws;
            }
          } else {
            if (model) { assert.equal(model.status,'insufficient shared action coverage'); partial++; }
            standard.add(estimate,score);
          }
          if (!win) firstEstimate.add(estimate,score);
          win=true;
        }
        if (!p) continue;
        const y=order.startsWith('switch ') ? 2 : order.endsWith(' terastallize') ? 1 : 0;
        assert(/^(switch [1-6]|move [1-4]( terastallize)?)$/.test(order));
        supported++;
        reply=true;
        mass+=p[y];
        p.forEach((v,i)=>{
          const label=Number(i===y);
          squared+=(v-label)**2;
          responses[i].add(v,label);
        });
      }
      estimateGames+=Number(win);
      forecastGames+=Number(reply);
    },
    summary() {
      const model=estimates.summary();
      const modeled=strategy.summary();
      return {eligible, strategy:{...modeled, weightedSupport:ratio(sumSupport,modeled.count),
          observedCellFraction:ratio(observed,cells), completedLevelKFraction:ratio(levelK,worlds)},
        standardSearch:{...standard.summary(),insufficientCoverage:partial},
        resultEstimate:{...model,coverage:ratio(model.count,eligible),games:estimateGames,
          firstSupportedPerGame:firstEstimate.summary()},
        response:{count:supported,games:forecastGames,coverage:ratio(supported,eligible),
          multiclassBrier:ratio(squared,supported),meanProbabilityOnObserved:ratio(mass,supported),
          byClass:Object.fromEntries(kinds.map((k,i)=>[k,responses[i].summary()]))}};
    },
  };
}

// A local study sidecar can establish matched command lines and artifact
// digests. Check them against the benchmark identity, never execute or print.
function studyAt(dir,s,meta) {
  const file=realpathSync(dir)+'.study.json';
  if (!existsSync(file)) return null;
  const t=JSON.parse(readFileSync(file));
  const {format,revision,seed,pairs,pool,budgetMs,node,cpu}=s;
  assert(Number(t.seed)===seed && Number(t.pairs)===pairs && t.pool===pool &&
    Number(t.workers)===s.workers && Number(t.budget)===budgetMs && t.node===node);
  for (const k of ['engine','battle','benchmark']) assert(/^[a-f0-9]{64}$/.test(t[k]));
  assert(t.rival===null || /^[a-f0-9]{64}$/.test(t.rival));
  for (const cmd of [t.a,t.b]) assert(Array.isArray(cmd) && cmd.length && cmd.every(x=>typeof x==='string'));
  assert(same(meta.inputs,s.inputs),'Changed inputs');
  const identity={format,revision,seed,pairs,...(meta.inputs && {inputs:meta.inputs}),pool,
    a:{name:s.playerA.name,command:t.a,budgetMs},b:{name:s.playerB.name,command:t.b,budgetMs},
    trace:true,keep:'all',node,cpu};
  assert(meta.identity===createHash('sha256').update(JSON.stringify(identity)).digest('hex'));
  return t;
}

function header(dir) {
  const read = name=>readFileSync(join(dir,name));
  const s = JSON.parse(read('summary.json'));
  const meta = JSON.parse(read('run.json'));
  assert(positive(meta.start) && /^[\da-f]{64}$/.test(meta.identity), 'Missing benchmark identity');
  assert(s.format==='gen9ou' && s.revision===data.REVISION && same(s.usage,freshness.ouStats));
  for (const [key,v] of Object.entries(formats.rules('gen9ou'))) assert(s[key]===v);
  assert(s.pool==='extended' || s.pool==='mixed');
  assert(Number.isSafeInteger(s.seed) && s.seed>=0 && positive(s.pairs));
  assert(positive(s.budgetMs) && positive(s.workers) && s.workers<=s.pairs);
  assert(typeof s.cpu==='string' && s.cpu && /^v[0-9]+[.][0-9]+[.][0-9]+/.test(s.node));
  assert(s.verifiedReplays===2*s.pairs && s.playerA.name!==s.playerB.name);
  for (const player of [s.playerA,s.playerB]) assert(/^[\w.-]{1,80}$/.test(player.name));
  assert(finite(s.wallSeconds) && s.wallSeconds>0);
  if ('restoredGames' in s) {
    assert(Number.isSafeInteger(s.restoredGames) && s.restoredGames>=0 && s.restoredGames<=s.games);
    assert(finite(s.secondsIncludingInterruptions) && s.secondsIncludingInterruptions>0);
  } else assert(!('secondsIncludingInterruptions' in s));
  const pairs = read('pairs.jsonl').toString().trimEnd().split('\n').map(x=>JSON.parse(x));
  assert(pairs.length===s.pairs && pairs.every((r,i)=>r.seed===s.seed+i && r.games.length===2));
  const expected=stats.pairedStats(pairs.map(r=>r.games.map(g=>g.score)));
  for (const [key,v] of Object.entries(expected)) assert(same(s[key],v),'Inconsistent summary '+key);
  return {s,pairs,meta,read,study:studyAt(dir,s,meta)};
}

function free({view,legal}) {
  const r=view.request;
  if (!r.active || r.wait || r.forceSwitch || r.teamPreview) return false;
  return (players.knownTrap(view) ? legal.filter(x=>x.startsWith('move ')) : legal).length>1;
}

function audit({s,pairs,read}) {
  const totals=()=>({times:[],fallbacks:0,nodes:0});
  const a=totals(), b=totals(), metrics=measurements();
  let turns=0, unavailable=0;
  for (const {seed,games} of pairs) for (const [leg,g] of games.entries()) {
    const get = suffix=>JSON.parse(gunzipSync(read(seed+'-'+(leg+1)+suffix+'.json.gz')));
    const log=get(''), trace=get('.trace');
    const us=leg ? 'p2':'p1', them=leg ? 'p1':'p2';
    const labels={[us]:s.playerA.name,[them]:s.playerB.name};
    const fixture=formats.testFixture(seed,s.pool);
    assert(log.seed===seed && same(log.players,labels) && same(log.fixture,fixture),'Wrong matchup');
    assert(Array.isArray(trace) && trace.length===log.inputs.length,'Incomplete trace');
    const game=battle.match(seed,labels,s.format,fixture);
    const samples=[];
    let offset=0, corrections=0;
    try {
      let batch=game.next();
      while (!batch.done) {
        const offers=batch.value;
        const actions=offers.map(({side,legal},i)=>{
          const {side:seat,decision:d,ms}=trace[offset+i];
          assert(side===seat && same([side,d.action],log.inputs[offset+i]) && legal.includes(d.action),
            'Illegal or stale trace order');
          assert(finite(ms) && Number.isSafeInteger(d.nodes ?? 0) && (d.nodes ?? 0)>=0);
          assert(d.fallback===undefined || typeof d.fallback==='boolean');
          const t=side===us ? a:b;
          t.times.push(ms);
          t.fallbacks+=Number(!!d.fallback);
          t.nodes+=d.nodes ?? 0;
          return d.action;
        });
        const i=offers.findIndex(o=>o.side===us);
        const d=i<0 ? undefined : trace[offset+i].decision;
        const p=d && distribution(d);
        const estimate=d?.probability===undefined ? undefined : probability(d.probability);
        batch=game.next(actions);
        offset+=actions.length;
        // A newly revealed restriction can return an updated private request.
        // Discard the rejected batch, not the game, and verify every correction.
        let rejected=0;
        if (log.unavailable && !batch.done) for (const o of batch.value) {
          const prev=offers.find(x=>x.side===o.side);
          if (prev) rejected+=o.view.events.slice(prev.view.events.length)
            .filter(line=>line.startsWith('|error|[Unavailable choice]')).length;
        }
        corrections+=rejected;
        if (rejected || offers.length!==2 || !offers.every(free)) continue;
        samples.push(d.fallback ? {} : {p,estimate,order:actions[1-i],model:d.reasoning,draws:d.worlds});
      }
      assert(offset===trace.length && same(log,batch.value),'Replay parity failed');
    } finally { game.return(); }
    const score=log.winner==='tie' ? .5 : Number(log.winner===us);
    assert(g.score===score && g.turns===log.turns && g.unavailable===log.unavailable &&
      corrections===log.unavailable,'Invalid game result');
    turns+=log.turns;
    unavailable+=corrections;
    metrics.game(samples,score);
  }
  assert(turns===s.turns && unavailable===s.unavailable);
  function timing(t,reported) {
    const result={...stats.timing(t.times,s.budgetMs),fallbacks:t.fallbacks,nodes:t.nodes};
    for (const [k,v] of Object.entries(result)) assert(v===reported[k],'Inconsistent timing '+k);
    return {...result,overBudgetFraction:ratio(result.overBudget,result.decisions)};
  }
  const seconds=s.secondsIncludingInterruptions ?? s.wallSeconds;
  return {games:s.games,wins:s.wins,ties:s.ties,losses:s.losses,score:s.score,score95:s.score95,
    degenerate:s.degenerate,turns,unavailable,restoredGames:s.restoredGames ?? 0,
    elapsedSeconds:seconds,gamesPerSecond:ratio(s.games,seconds),
    playerA:timing(a,s.playerA),playerB:timing(b,s.playerB),...metrics.summary()};
}

function compare(control,trial) {
  for (const k of ['seed','pairs','pool','workers','budgetMs','cpu','node']) {
    assert(control.s[k]===trial.s[k],'Unmatched '+k);
  }
  assert(control.s.playerB.name===trial.s.playerB.name,'Different opponent labels');
  assert(!!control.study===!!trial.study,'Missing study manifest');
  if (control.study) for (const k of ['style','b','rival','engine','node','benchmark','battle']) {
    assert(same(control.study[k],trial.study[k]),'Unmatched study field '+k);
  }
  assert(control.meta.start!==trial.meta.start || control.meta.identity!==trial.meta.identity,
    'Duplicate benchmark');
  const {format,revision,usage,pool,budgetMs,workers,cpu,node}=control.s;
  return {diagnosticOnly:true,format,revision,usage,pool,budgetMs,workers,cpu,node,
    matchedStudyManifests:!!control.study,
    protocol:'Player A. Both seats have a simultaneous choice. Fallback counts as unsupported. Ties score 0.5.',
    interpretation:'Decision-weighted descriptive calibration on each policy’s own paths. Verify binary provenance separately.',
    throughput:'Benchmark games per second, including replay checks and interruptions on resumed blocks.',
    base:audit(control),trial:audit(trial),paired:stats.matchedComparison(control.pairs,trial.pairs)};
}

const args=process.argv.slice(2);
if (args.length!==2) {
  console.error('Usage: node scripts/reasoning-score.mjs BASE_DIR TRIAL_DIR');
  process.exitCode=1;
} else {
  // Do not leak local paths, recordings, private arguments or assertion diffs.
  let stage='inputs';
  try {
    assert(realpathSync(args[0])!==realpathSync(args[1]));
    data.checkData();
    stage='control manifest';
    const base=header(args[0]);
    stage='trial manifest';
    const trial=header(args[1]);
    stage='matched replay, trace and metrics audit';
    console.log(JSON.stringify(compare(base,trial),null,2));
  } catch {
    console.error('No score. Failed validation of '+stage+'.');
    process.exitCode=1;
  }
}
