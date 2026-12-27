// Local replay diagnostics. Only a decision-time view and the controlled
// player's ranking enter selection. Never import these trials into a league.
import assert from 'node:assert/strict';
import { PRNG } from '#showdown';
import { match, play, replay, stream, type Offer, type Replay, type Side } from './battle';
import type { Decision } from './competitor';
import { REVISION } from './data';
import { testFixture, type OUPool } from './formats';
import type { Reading } from './forks';
import { hash, verify, type Diagnostic } from './loss-review';
import { chooseAction } from './players';
import { rank } from './tactics/rank';
import { observe } from './tactics/view';

const kinds = ['move', 'tera', 'switch'] as const;
type Kind = typeof kinds[number];
type Forecast = Record<Kind, number>;
type Action = { action: string; mean: number; visits: number };
type Window = {
  offset: number; turn: number; view: string; original: Action; alternative: Action;
  estimate: number | null; forecast: Forecast | null; priority: number;
};
const family = (order: string): Kind =>
  order.startsWith('switch ') ? 'switch' : order.endsWith(' terastallize') ? 'tera' : 'move';

function probability(x: number) {
  // Weighted sums over hidden worlds can carry floating-point roundoff.
  assert(Number.isFinite(x) && x >= -1e-12 && x <= 1+1e-12, 'Invalid probability');
  return Math.min(1,Math.max(0,x));
}

function freeze(offer: Offer, d: Decision, offset: number, fromTurn: number): Window | undefined {
  if (offer.view.request.teamPreview || offer.view.request.forceSwitch || d.fallback ||
      !d.alternatives || offer.legal.length < 2) return;
  const turn = Number([...offer.view.events].reverse().find(x => x.startsWith('|turn|'))?.split('|')[2]);
  assert(Number.isSafeInteger(turn));
  if (turn < fromTurn) return;
  const actions: Action[] = [];
  for (const {action, mean, visits} of d.alternatives) {
    assert(offer.legal.includes(action) && !actions.some(x => x.action === action), 'Bad shortlist');
    if (visits === undefined || visits === 0) continue;
    assert(Number.isSafeInteger(visits) && visits > 0);
    actions.push({action, mean: probability(mean), visits});
  }
  // The played action may have been sampled from a mixed strategy.
  const original = actions.find(x => x.action === d.action);
  const alternative = actions.filter(x => x.action !== d.action).sort((a,b) => b.mean - a.mean)[0];
  if (!original || !alternative) return;
  const f = (d as Decision & {reasoning?: {forecast?: Forecast}}).reasoning?.forecast;
  let forecast: Forecast | null = null;
  if (f) {
    forecast = {move:probability(f.move), tera:probability(f.tera), switch:probability(f.switch)};
    const mass = forecast.move + forecast.tera + forecast.switch;
    assert(Math.abs(mass - 1) < 1e-5, 'Forecast must sum to one');
  }
  const estimate = d.probability == null ? null : probability(d.probability);
  // Queue score only. Never use the realized outcome or reply to rank a start.
  const priority = 1 - Math.abs(original.mean - alternative.mean) +
    (forecast ? 1 - Math.max(...kinds.map(k => forecast[k])) : 0);
  return {offset, turn, view:hash(offer), original, alternative, estimate, forecast, priority};
}

function recorded(inputs: Replay['inputs'], batch: Offer[], offset: number) {
  return batch.map(({side,legal},i) => {
    const row = inputs[offset+i];
    assert(row && row[0] === side && legal.includes(row[1]), 'Illegal or missing recorded order');
    return row[1];
  });
}

export function firstWindow(log: Replay, side: Side, trace: Reading[], fromTurn: number,
                            pool: OUPool = 'extended') {
  assert(log.format === 'gen9ou' && log.version === 2 && log.revision === REVISION);
  assert.deepEqual(log.fixture, testFixture(log.seed, pool));
  assert(Number.isSafeInteger(fromTurn) && fromTurn > 0);
  const game = match(log.seed, log.players, log.format, log.fixture);
  try {
    let batch = game.next(), offset = 0;
    while (!batch.done) {
      if (batch.value.length === 2) {
        const i = batch.value.findIndex(x => x.side === side);
        const row = trace[offset+i];
        assert(row?.side === side && row.decision.action === log.inputs[offset+i][1], 'Stale trace');
        const point = freeze(batch.value[i], row.decision, offset, fromTurn);
        if (point) return point;
      }
      const orders = recorded(log.inputs, batch.value, offset);
      offset += orders.length;
      batch = game.next(orders);
    }
  } finally { game.return(undefined as never); }
}

// Stress distribution over a tactical ranking, not a fitted human policy.
// The responding player receives only its own offer and a private draw.
function freshReply({view,legal}: Offer, draw: number) {
  const options = rank(view, legal, observe(view, 'gen9ou'));
  assert(options.length && options.every(x => Number.isFinite(x.score)));
  const weights = options.map(x => Math.exp(4 * (x.score - options[0].score)));
  const total = weights.reduce((a,b) => a+b);
  for (const [i,w] of weights.entries()) {
    draw -= .95 * w / total + .05 / weights.length;
    if (draw <= 0) return options[i].action;
  }
  return options.at(-1)!.action;
}

function result(log: Replay, side: Side) {
  return log.winner === 'tie' ? .5 : Number(log.winner === side);
}

// Same prefix, suffix policy, player streams and controlled battle randomness
// in both arms. Changed orders can naturally consume different random numbers.
function branch(log: Replay, side: Side, point: Pick<Window,"offset"|"view"> & {original:{action:string}}, action: string,
                draw: number | null, changeReply: boolean,
                verifyOpening?: (events: readonly string[]) => void) {
  const fork = draw === null ? undefined : {offset:point.offset, draw};
  const tag = 'reasoning/' + point.offset + '/' + side;
  const replyDraw = new PRNG(stream(log.seed, tag + '/reply/' + draw)).random();
  const policy = {
    p1: new PRNG(stream(log.seed, tag + '/suffix/p1')),
    p2: new PRNG(stream(log.seed, tag + '/suffix/p2')),
  };
  function run(saved?: Replay): Replay {
    const game = match(log.seed, log.players, log.format, log.fixture, undefined, fork);
    let used = false;
    try {
      let batch = game.next(), offset = 0;
      while (!batch.done) {
        const offers = batch.value;
        let orders: string[];
        if (offset < point.offset) {
          orders = recorded(log.inputs, offers, offset);
        } else if (offset === point.offset) {
          const i = offers.findIndex(x => x.side === side);
          assert(i >= 0 && offers.length === 2 && hash(offers[i]) === point.view);
          orders = recorded(log.inputs, offers, offset);
          assert.equal(orders[i], point.original.action);
          if (changeReply) orders[1-i] = freshReply(offers[1-i], replyDraw);
          orders[i] = action;
          used = true;
        } else {
          orders = saved ? recorded(saved.inputs, offers, offset) : offers.map(o =>
            chooseAction('damage', o.view, policy[o.side], 'gen9ou', o.legal));
        }
        offset += orders.length;
        batch = game.next(orders);
      }
      assert(used && batch.value.inputs.length === offset);
      return batch.value;
    } finally { game.return(undefined as never); }
  }
  const record = run();
  if (fork) assert.deepEqual(run(record), record, 'Re-seeded replay diverged');
  else replay(record);
  verifyOpening?.(record.events);
  const orders = record.inputs.slice(point.offset);
  const reply = orders.slice(0,2).find(([s]) => s !== side)![1];
  return {reply, score:result(record,side), events:hash(record.events),
    inputs:hash(orders), corrections:record.unavailable};
}

// A past loss supplies an adversarial regression, never a validation start.
// Require the stored orders, view digest, legal alternatives, public events
// and recorded outcome to reproduce before changing the chance stream.
export function revisitTera(row: Diagnostic, draws: number) {
  assert(Number.isSafeInteger(draws) && draws > 0 && draws <= 512);
  const proof = verify(row);
  assert(row.branch && proof.branches && proof.scores);
  const {seed,side,tag} = row.source;
  const {players,inputs,fixture} = row.original;
  const {point} = row.branch;
  assert.equal(tag,'ownTera');
  assert.equal(point.control,point.treatment+' terastallize');
  const log = play(seed,players,inputs,'gen9ou',fixture);
  const window = {offset:point.offset,view:point.view,original:{action:point.control}};
  const rows = [];
  for (let draw=0; draw<draws; draw++) {
    const spend=branch(log,side,window,point.control,draw,false);
    const save=branch(log,side,window,point.treatment,draw,false);
    assert.equal(spend.reply,point.reply);
    assert.equal(save.reply,point.reply);
    assert.equal(spend.corrections+save.corrections,0);
    rows.push([spend.score,save.score]);
  }
  return {diagnosticOnly:true,seed,side,turn:point.turn,draws,original:proof.scores,
    spend:mean(rows.map(x=>x[0])),save:mean(rows.map(x=>x[1])),
    saveBetter:rows.filter(x=>x[1]>x[0]).length,spendBetter:rows.filter(x=>x[0]>x[1]).length,
    same:rows.filter(x=>x[0]===x[1]).length};
}

export function review(log: Replay, side: Side, trace: Reading[], fromTurn: number, draws: number,
                       pool: OUPool = 'extended') {
  assert(Number.isSafeInteger(draws) && draws >= 1 && draws <= 64);
  const point = firstWindow(log, side, trace, fromTurn, pool);
  // Only now may the referee consult the result and other player's order.
  replay(log);
  assert.deepEqual(trace.map(x => [x.side,x.decision.action]), log.inputs, 'Stale trace');
  const source = {seed:log.seed, side, fromTurn, result:result(log,side), source:hash(log), trace:hash(trace)};
  if (!point) return {...source, window:null};
  const reply = log.inputs.slice(point.offset,point.offset+2).find(([s]) => s !== side)![1];
  function compare(p: Window, draw: number | null, fresh: boolean) {
    const a = branch(log, side, p, p.original.action, draw, fresh);
    const b = branch(log, side, p, p.alternative.action, draw, fresh);
    assert.equal(a.reply, b.reply);
    if (!fresh) assert.equal(a.reply, reply);
    return {draw, fresh, played:a, alternative:b, delta:b.score - a.score};
  }
  const fixed = compare(point,null,false);
  const chance: typeof fixed[] = [], response: typeof fixed[] = [];
  for (let i=0; i<draws; i++) {
    const held = compare(point,i,false);
    const changed = compare(point,i,true);
    chance.push(held);
    response.push(changed);
  }
  // Flag sensitivities, never label a single unlucky branch as a mistake.
  const chanceSensitive = chance.some(x => x.delta !== fixed.delta);
  const responseSensitive = response.some((x,i) => x.delta !== chance[i].delta);
  return {...source, window:{...point, observed:family(reply), fixed, chance, response,
    chanceSensitive, responseSensitive}};
}

type Report = ReturnType<typeof review>;
type Selected = NonNullable<Report['window']>;
const mean = (x: number[]) => x.length ? x.reduce((a,b) => a+b) / x.length : null;

// Fixed bins. The small local smoke runs are descriptive only. No fitted
// recalibration and no independence assumption for correlated paired starts.
function reliability(predicted: number[], observed: number[]) {
  assert.equal(predicted.length, observed.length);
  const bins = Array.from({length:5}, (_,i) => ({from:i/5, count:0, sum:0, hits:0}));
  for (const [i,p] of predicted.entries()) {
    const bin = bins[Math.min(4,Math.floor(5*probability(p)))];
    bin.count++;
    bin.sum += p;
    bin.hits += observed[i];
  }
  return bins.filter(b=>b.count).map(b=>({from:b.from,count:b.count,
    mean:b.sum/b.count, observed:b.hits/b.count}));
}

// Diagnostics only. A changed opponent reply is evidence of sensitivity,
// not proof of a bad read. Keep view-only teacher selection independent.
export function classify(row: Report) {
  const w=row.window;
  if (!w) return null;
  const same=mean(w.chance.map(x=>x.delta))!;
  const fresh=mean(w.response.map(x=>x.delta))!;
  const save=family(w.original.action)==='tera' && family(w.alternative.action)!=='tera';
  const codes:string[]=[];
  if (w.chanceSensitive) codes.push('chance-sensitive');
  if (w.responseSensitive) codes.push('reply-sensitive');
  if (w.forecast && w.forecast[w.observed]<1/3) codes.push('low forecast on observed reply');
  if (same>0 && fresh>0) {
    if (save) codes.push('review Tera spending');
    if (family(w.alternative.action)==='switch') codes.push('review preservation');
    if (w.original.mean>w.alternative.mean) codes.push('review search ranking');
    if (!codes.length) codes.push('review alternative');
  }
  if (!codes.length) codes.push('inconclusive');
  return {codes, pairedDelta:same, alternativeReplyDelta:fresh, diagnosticOnly:true};
}

export function summarize(rows: Report[]) {
  const windows: Selected[] = [], errors: number[] = [], scores: number[] = [];
  const labels: number[] = [], estimates: number[] = [];
  assert(rows.length > 0 && rows.length % 2 === 0);
  for (const [i,row] of rows.entries()) {
    assert(row.side === (i%2 ? 'p2' : 'p1') && row.seed === rows[0].seed + Math.floor(i/2));
    const w = row.window;
    if (!w) continue;
    windows.push(w);
    if (w.estimate !== null) {
      scores.push((w.estimate - row.result) ** 2);
      estimates.push(w.estimate);
      labels.push(row.result);
    }
    if (w.forecast) errors.push(kinds.reduce((n,k) => n + (w.forecast![k] - Number(k === w.observed)) ** 2,0));
  }
  const forecasts = windows.filter(w => w.forecast);
  const calibration = kinds.map(k => ({kind:k, meanForecast:mean(forecasts.map(w => w.forecast![k])),
    observed:mean(forecasts.map(w => Number(w.observed === k))),
    bins:reliability(forecasts.map(w => w.forecast![k]),forecasts.map(w => Number(w.observed === k)))}));
  const comparisons = windows.flatMap(w => [w.fixed,...w.chance,...w.response]);
  const teacherQueue = rows.flatMap(r => r.window ? [{seed:r.seed,side:r.side,offset:r.window.offset,
    view:r.window.view,priority:r.window.priority}] : []).sort((a,b) => b.priority - a.priority).slice(0,20);
  return {
    diagnosticOnly:true, starts:rows.length, selected:windows.length,
    reviewFlags:rows.flatMap(r=>classify(r)?.codes??[]).reduce<Record<string,number>>((m,k)=>{
      m[k]=(m[k]??0)+1;return m;
    },{}),
    selectedWins:rows.filter(r => r.window && r.result === 1).length,
    selectedLosses:rows.filter(r => r.window && r.result === 0).length,
    replayedBranches:2*comparisons.length, corrections:comparisons.reduce((n,x) =>
      n + x.played.corrections + x.alternative.corrections,0),
    // Every selected start receives equal weight, regardless of draw count.
    alternativeMinusPlayed:{
      fixed:mean(windows.map(w => w.fixed.delta)),
      resampledChance:mean(windows.map(w => mean(w.chance.map(x=>x.delta))!)),
      resampledChanceAndReply:mean(windows.map(w => mean(w.response.map(x=>x.delta))!)),
    },
    chanceSensitive:windows.filter(w => w.chanceSensitive).length,
    responseSensitive:windows.filter(w => w.responseSensitive).length,
    changedReplies:windows.reduce((n,w) => n + w.response.filter(x=>x.played.reply!==w.fixed.played.reply).length,0),
    estimate:{count:scores.length, brier:mean(scores), mean:mean(estimates), observed:mean(labels),
      bins:reliability(estimates,labels)},
    response:{count:errors.length, brier:mean(errors), calibration}, teacherQueue,
  };
}

// Optional offline design. The event is a property of the *pair* of openings.
// Never sample arms separately, and never use an eventual winner as a stratum.
export function chanceEvents(events: readonly string[]) {
  const labels = new Set<string>();
  for (const line of events) {
    const [,kind,,reason] = line.split('|');
    if (kind === '-crit') labels.add('critical');
    if (kind === '-miss') labels.add('miss');
    if (kind === 'cant' && reason === 'par') labels.add('paralysis');
  }
  return [...labels].sort();
}

// Stop before choosing a continuation. Capture only the referee's public
// channel, including visible events for a battle that ends on this order.
function opening(log: Replay, side: Side, point: Window, draw: number, action: string) {
  let events: readonly string[] = [];
  const game = match(log.seed,log.players,log.format,log.fixture,
    lines=>{events=lines;},{offset:point.offset,draw});
  try {
    let batch=game.next(), offset=0;
    while (!batch.done && offset<point.offset) {
      const orders=recorded(log.inputs,batch.value,offset);
      offset+=orders.length;
      batch=game.next(orders);
    }
    assert(!batch.done && offset===point.offset && batch.value.length===2);
    const offers=batch.value;
    const i=offers.findIndex(o=>o.side===side);
    assert(i>=0 && hash(offers[i])===point.view);
    const orders=recorded(log.inputs,offers,offset);
    assert.equal(orders[i],point.original.action);
    orders[i]=action;
    const start=events.length;
    const next=game.next(orders);
    if (next.done) events=next.value.events;
    else for (const o of next.value) {
      const prior=offers.find(x=>x.side===o.side)!;
      assert(!o.view.events.slice(prior.view.events.length)
        .some(x=>x.startsWith('|error|[Unavailable choice]')), 'Rejected opening order');
    }
    return {labels:chanceEvents(events.slice(start)),through:events.length,digest:hash(events)};
  } finally { game.return(undefined as never); }
}

export function sampleStrata(flags: readonly boolean[], take: number, seed: number,
                             side: Side, offset: number) {
  const n=flags.length;
  assert(Number.isSafeInteger(take) && take>=2 && take<=n && n<=256);
  const marked=flags.filter(Boolean).length, ordinary=n-marked;
  // Target at least half marked unless exhausted. Keep every nonempty
  // stratum represented even when the classified event is actually common.
  const k=marked===0 ? 0 : ordinary===0 ? take : Math.min(marked,take-1,
    Math.max(Math.ceil(take/2),Math.ceil(take*marked/n)));
  const selected=[];
  for (const flag of [true,false]) {
    const ids=flags.flatMap((v,i)=>v===flag ? [i] : []);
    if (!ids.length) continue;
    const count=flag ? k : take-k;
    assert(count>0 && count<=ids.length);
    const rng=new PRNG(stream(seed,'ou-strata/'+side+'/'+offset+'/'+flag));
    for (let i=0; i<count; i++) {
      // Fisher-Yates with rejection to avoid rounding the uniform index.
      const left=ids.length-i, range=2**32, limit=range-range%left;
      let u;
      do { u=rng.random()*range; } while (u>=limit);
      const j=i+u%left;
      [ids[i],ids[j]]=[ids[j],ids[i]];
      selected.push({draw:ids[i],flag,inclusion:count/ids.length,weight:ids.length/(n*count)});
    }
  }
  assert.equal(new Set(selected.map(x=>x.draw)).size,take);
  for (const flag of [true,false]) {
    const mass=selected.reduce((s,x)=>s+(x.flag===flag ? x.weight : 0),0);
    assert(Math.abs(mass-(flag ? marked : ordinary)/n)<1e-12);
  }
  return selected;
}

export function stratifiedReview(log: Replay, side: Side, trace: Reading[], fromTurn: number,
                                 candidates: number, take: number, pool: OUPool='extended') {
  assert(Number.isSafeInteger(candidates) && candidates<=256 &&
    Number.isSafeInteger(take) && take>=2 && take<=candidates);
  const point=firstWindow(log,side,trace,fromTurn,pool);
  replay(log);
  assert.deepEqual(trace.map(x=>[x.side,x.decision.action]),log.inputs,'Stale trace');
  const source={seed:log.seed,side,fromTurn,source:hash(log),trace:hash(trace)};
  if (!point) return {...source,window:null};
  const reply=log.inputs.slice(point.offset,point.offset+2).find(([s])=>s!==side)![1];
  const screens=Array.from({length:candidates},(_,draw)=>{
    const scan=()=>({
      played:opening(log,side,point,draw,point.original.action),
      alternative:opening(log,side,point,draw,point.alternative.action),
    });
    const pair=scan();
    assert.deepEqual(scan(),pair,'Opening replay diverged');
    return pair;
  });
  const flags=screens.map(x=>x.played.labels.length+x.alternative.labels.length>0);
  const design=sampleStrata(flags,take,log.seed,side,point.offset);
  const trials=design.map(item=>{
    const {draw}=item;
    function complete(arm: 'played'|'alternative', action: string, p: Window) {
      const {through,digest}=screens[draw][arm];
      const result=branch(log,side,p,action,draw,false,events=>{
        assert.equal(hash(events.slice(0,through)),digest,'Continuation changed the screened events');
      });
      assert.equal(result.reply,reply);
      return result;
    }
    const played=complete('played',point.original.action,point);
    const alternative=complete('alternative',point.alternative.action,point);
    return {...item,played,alternative,delta:alternative.score-played.score};
  });
  const weightedDelta=trials.reduce((sum,x)=>sum+x.weight*x.delta,0);
  // Verify against an independent aggregation of stratum means. This
  // estimates the finite candidate mean, not all possible battle randomness.
  const marked=flags.filter(Boolean).length;
  const check=[true,false].reduce((s,f)=>s+(f ? marked : candidates-marked)*
    (mean(trials.filter(x=>x.flag===f).map(x=>x.delta)) ?? 0)/candidates,0);
  assert(Math.abs(weightedDelta-check)<1e-12);
  return {...source,window:{...point,marked,screens,trials,weightedDelta}};
}
