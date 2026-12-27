// Development pilot only. Never send these inputs, orders or hypotheses
// outside the local machine. Run prepare, propose, map, play, audit in order.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Worker, isMainThread, workerData, threadId } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const {InterruptedOpening, anchor, sampleOpening, digest, propose, transfer, crosses, fork, verify} = require('../dist/src/expert-openings.js');
const { guidedOUCommand } = require('../dist/src/models.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { REVISION, checkData } = require('../dist/src/data.js');
const [stage, dir, tokens, checker, player, jobsText] = isMainThread ? process.argv.slice(2) : workerData.argv;
const count = Number(jobsText);
assert(['prepare', 'propose', 'map', 'play', 'audit'].includes(stage));
assert(Number.isSafeInteger(count) && count > 0 && count <= 32);
const get = f => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const hash = b => createHash('sha256').update(b).digest('hex');
const from = f => hash(readFileSync(f));
const match = (file, expected) => {
  const raw = readFileSync(join(dir, file));
  assert.equal(hash(raw), expected, 'Changed file ' + file);
  return JSON.parse(raw);
};
const receipt = get('receipt.json');
assert(receipt.schema === 'expert-openings-v1' && receipt.revision === REVISION);
const views = match('views.json', receipt.hashes['views.json']);
const vocab = JSON.parse(readFileSync(tokens));
assert.equal(vocab.revision, REVISION);
const worlds = 4, draws = 2, seedStart = 284071000;
const proposalEffort = 4096, continuationEffort = 1536;
const policy = nodes => [...guidedOUCommand(player), '--worlds','8','--threads','1','--nodes',String(nodes)];
const code = [
  player, checker, tokens, 'models/ou-usage.json.gz','models/ou/policy.safetensors','models/random/value.safetensors',
  'dist/src/expert-openings.js','dist/src/battle.js','dist/src/pending-switch.js','dist/src/players.js','dist/src/data.js',
  'dist/src/competitor.js','dist/src/formats.js','dist/src/models.js','scripts/expert-openings.mjs',
];
const recipe = {
  revision: REVISION, receipt: digest(receipt), hashes:code.map(from),
  n:views.length, worlds, draws, seedStart, policy:policy(proposalEffort), continuationEffort, credit:0,
};
const key = digest(recipe);
if (isMainThread) {
  process.umask(0o077);
  checkData();
}

function atomic(file, payload) {
  if (existsSync(file)) {
    assert(readFileSync(file).equals(payload), 'Conflict ' + file);
    return;
  }
  const tmp = file + '.' + process.pid + '-' + threadId + '.partial';
  writeFileSync(tmp, payload, {flag:'wx',mode:0o600});
  linkSync(tmp, file);
  unlinkSync(tmp);
}

function seal(name, data) {
  atomic(join(dir,name + '.json'), Buffer.from(JSON.stringify(data) + '\n'));
}

function readStage(name) {
  const value = get(name + '.json');
  assert.equal(value.key, key);
  return value;
}

function checkChannels(batch) {
  const input = batch.map(({channels}) => JSON.stringify(channels) + '\n').join('');
  if (!input) return [];
  const res = spawnSync(checker, [], {input,encoding:'utf8',maxBuffer:4*1024*1024});
  if (res.error) throw res.error;
  assert.equal(res.status, 0, res.stderr);
  const lines = res.stdout.split('\n');
  assert.equal(lines.pop(), '');
  assert.equal(lines.length, batch.length);
  return lines.map(line => {
    if (!line) return null;
    assert(line.length === 2 * 1104 * 4 * 2 && /^[a-f0-9]+$/.test(line));
    return hash(Buffer.from(line, 'hex'));
  });
}

function accepted(row) {
  const v = views[row.index];
  assert.equal(row.state, v.state);
  assert.equal(row.seed, seedStart + worlds * row.index + row.world);
  const {offers, channels} = anchor(row.seed, row.packed);
  assert.deepEqual(offers.map(digest), row.offers);
  return {offers, channels};
}

function prepare() {
  const usage = JSON.parse(gunzipSync(readFileSync('models/ou-usage.json.gz')));
  assert(usage.month === '2026-11' && usage.cutoff === 1695);
  const excluded = {}, rows = [];
  const drop = key => {excluded[key] = (excluded[key] || 0) + 1;};
  let batch = [];
  function flush() {
    const hashes = checkChannels(batch);
    for (const [i, {row}] of batch.entries()) {
      if (hashes[i] === row.state) rows.push(row);
      else drop(hashes[i] ? 'different' : 'unsupported');
    }
    batch = [];
  }
  for (const [index, v] of views.entries()) {
    assert.deepEqual(Object.keys(v).sort(), ['slots','state']);
    for (let world = 0; world < worlds; world++) {
      const seed = seedStart + worlds*index + world;
      const attempt = sampleOpening(v.slots, vocab, usage, seed);
      if (attempt.skip) {
        drop(attempt.skip);
        continue;
      }
      const {packed} = attempt;
      let active;
      try {
        active = anchor(seed, packed);
      } catch (error) {
        if (!(error instanceof InterruptedOpening)) throw error;
        drop('forcedBeforeTurnOne');
        continue;
      }
      const {offers,channels} = active;
      const row = {index,world,seed,packed,state:v.state,offers:offers.map(digest)};
      batch.push({row, channels});
      if (batch.length === 64) flush();
    }
  }
  flush();
  assert.equal(rows.length + Object.values(excluded).reduce((s,n) => s+n,0), worlds*views.length);
  assert(rows.length > 0 && new Set(rows.map(r => r.seed)).size === rows.length);
  const stats = {tried:worlds*views.length, accepted:rows.length, sources:new Set(rows.map(r=>r.index)).size, excluded};
  seal('practice', {key,recipe,stats,rows});
  console.log('Hypotheses', stats);
}

function plans() {
  const practice = readStage('practice');
  const frozen = readStage('decisions');
  assert.equal(frozen.practice, digest(practice));
  assert.equal(frozen.decisions.length, practice.rows.length);
  const labels = match('labels.json', receipt.hashes['labels.json']);
  assert.equal(labels.length, views.length);
  const stats = {fallback:0, skip:{}, supported:0, same:0, selected:0, branches:0};
  const rows = practice.rows.map((r,i) => {
    const proposals = frozen.decisions[i];
    assert.deepEqual(proposals.map(p => p.state), r.offers);
    const {offers} = accepted(r);
    const v = views[r.index];
    const {orders, fold, knockout, high} = labels[r.index];
    assert.equal(orders.length, 2);
    const observed = orders.map((o,k) => {
      const moved = transfer(o, offers[k], v.slots[k], vocab);
      if (!moved.action) {
        stats.skip[moved.why] = (stats.skip[moved.why] || 0) + 1;
        return null;
      }
      stats.supported++;
      if (moved.action === proposals[k].action) stats.same++;
      return moved.action;
    });
    if (proposals.some(p=>p.fallback)) stats.fallback++;
    const orderPairs = crosses(proposals, observed);
    if (orderPairs.length) stats.selected++;
    stats.branches += orderPairs.length * draws;
    return {...r,proposals,observed,fold,knockout,high,orderPairs};
  });
  seal('mapped', {key, frozen:digest(frozen), stats, rows});
  console.log('Mapping', stats);
}

function location(stage, row) {
  return join(dir, stage, row.seed + '.json.gz');
}

function saved(stage,row) {
  const data = JSON.parse(gunzipSync(readFileSync(location(stage,row))));
  assert.equal(data.key, key);
  assert.equal(data.row, digest(row));
  assert.equal(data.stage, stage);
  return data.payload;
}

function save(stage,row,payload) {
  const bytes = gzipSync(JSON.stringify({key,stage,row:digest(row),payload}), {level:1});
  atomic(location(stage,row), bytes);
}

function branchPlan(row) {
  return Array.from({length:draws}, (_,draw) => row.orderPairs.map(actions => ({
    seed:row.seed,packed:row.packed,proposals:row.proposals,actions,draw,
  }))).flat();
}

function audit(row, logs) {
  const branches = branchPlan(row);
  assert.equal(logs.length, branches.length);
  const outcomes = branches.map((b,i) => {
    const f = logs[i];
    verify(b, f);
    const {log,views,searched,forced,later,fallbacks} = f;
    const {winner,unavailable,turns} = log;
    return {draw:b.draw, actions:b.actions, winner, unavailable, turns, searched, forced, later, fallbacks,
      orders:log.inputs.length, events:log.events.length, views, replay:digest(log)};
  });
  return {log:from(location('play',row)),outcomes};
}

async function job(rows, offset) {
  const bots = stage === 'propose' ? [pipePlayer(policy(proposalEffort), 1000)] :
    stage === 'play' ? [pipePlayer(policy(continuationEffort), 1000),pipePlayer(policy(continuationEffort), 1000)] : [];
  try {
    for (let i=offset; i<rows.length; i+=count) {
      const row = rows[i];
      if (stage !== 'propose' && !row.orderPairs.length) continue;
      if (existsSync(location(stage,row))) {
        const found = saved(stage,row);
        if (stage === 'audit') assert.equal(found.log, from(location('play',row)));
        continue;
      }
      if (stage === 'propose') {
        const {offers} = accepted(row);
        const output = [];
        for (const o of offers) output.push(await propose(bots[0],o,row.seed,proposalEffort));
        save(stage,row,output);
      } else if (stage === 'play') {
        const logs = [];
        for (const b of branchPlan(row)) {
          logs.push(await fork(b,{p1:bots[0],p2:bots[1]},continuationEffort));
        }
        save(stage,row,logs);
      } else {
        save(stage,row,audit(row,saved('play',row)));
      }
    }
  } finally {
    for (const bot of bots) bot.stop();
  }
}

async function execute() {
  const input = readStage(stage === 'propose' ? 'practice' : 'mapped');
  if (!isMainThread) return job(input.rows, workerData.offset);
  const started = performance.now();
  mkdirSync(join(dir,stage), {recursive:true, mode:0o700});
  const workers = Array.from({length:count},(_,offset) => new Promise((resolve,reject) => {
    const w = new Worker(new URL(import.meta.url), {workerData:{argv:process.argv.slice(2),offset}});
    w.once('error',reject);
    w.once('exit',n=>n ? reject(new Error('Worker exit ' + n)) : resolve());
  }));
  const status = await Promise.allSettled(workers);
  for (const s of status) if (s.status === 'rejected') throw s.reason;
  const done = input.rows.filter(row => stage==='propose' || row.orderPairs.length);
  let n = 0;
  if (stage==='propose') {
    const decisions = done.map(row=>{
      const pair = saved(stage,row);
      assert.equal(pair.length, 2);
      assert.deepEqual(pair.map(p=>p.state), row.offers);
      pair.forEach(p => {
        if (!p.fallback) assert.equal(p.simulations, proposalEffort);
        n++;
      });
      return pair;
    });
    seal('decisions', {key, practice:digest(input), decisions});
  } else if (stage==='play') {
    const files = done.map(r => {
      const logs = saved(stage,r);
      assert.equal(logs.length, draws*r.orderPairs.length);
      n += logs.length;
      return from(location(stage,r));
    });
    assert.equal(n,input.stats.branches);
    seal('played', {key, mapped:digest(input), files});
  } else {
    const played=readStage('played');
    assert.equal(played.mapped,digest(input));
    assert.equal(played.files.length,done.length);
    const rows=done.map((r,i) => {
      const {log,outcomes} = saved(stage,r);
      assert.equal(log, played.files[i]);
      assert.equal(log, from(location('play',r)));
      assert.equal(outcomes.length, draws*r.orderPairs.length);
      n+=outcomes.length;
      return {seed:r.seed,outcomes};
    });
    assert.equal(n,input.stats.branches);
    seal('audited',{key,played:digest(played),rows});
  }
  console.log(JSON.stringify({stage,key,worlds:done.length,n,wall:(performance.now()-started)/1000,credit:0}));
}

if (stage==='prepare') prepare();
else if (stage==='map') plans();
else await execute();
