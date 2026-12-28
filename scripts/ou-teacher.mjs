// Local synthetic training, with an independent observer. This cannot
// import a test fixture, a private replay, or a league checkpoint.
import assert from 'node:assert/strict';
import { identity } from './teacher-roster.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync, gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { replayTeacher } = require('../dist/src/teacher-review');
const { teacherOption, checkTeacherFile, teachingCommand, checkTeacherOrder } = require('../dist/src/teacher-model');
const { match, stream } = require('../dist/src/battle');
const { competitor } = require('../dist/src/competitor');
const { checkData, REVISION } = require('../dist/src/data');
const { teachingFixture, ouTeam } = require('../dist/src/formats');
const { guidedOUCommand } = require('../dist/src/models');
const { benchmarkInputs } = require('../dist/src/benchmark-inputs');

const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const observer = join(target,'release','teacher_states');
const hash = data => createHash('sha256').update(data).digest('hex');
const format = 'gen9ou';
const roles = {p1:'search',p2:'search-reference'};
const seats = Object.keys(roles);
const file = (out,id) => join(out,id+'.json.gz');

function publish(path, body) {
  const tmp = path+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp, body, {flag:'wx', mode:0o600});
  try { linkSync(tmp,path); } finally { unlinkSync(tmp); }
}

// Team indices stay in the private teaching domain. Resolve them only
// inside the referee. Neither pipe receives a roster or fixture index.
function scheduled(spec,id) {
  const k=id-spec.seed;
  assert(Number.isSafeInteger(k) && k>=0 && k<spec.games);
  return teachingFixture(spec.fixtureIds===undefined?id:spec.fixtureIds[k]);
}

function manifest(seed,games,nodes,worlds,path,option) {
  const fixtureIds=path===undefined?undefined:JSON.parse(readFileSync(path,'utf8'));
  if (path!==undefined) {
    assert(Array.isArray(fixtureIds) && fixtureIds.length===games &&
      fixtureIds.every((n,i)=>Number.isSafeInteger(n) && n>=0 && n<100_000_000 &&
        (i===0 || n>fixtureIds[i-1])), 'Invalid sorted teacher schedule');
  }
  const evaluator=option ? checkTeacherFile(option,REVISION) : undefined;
  const cmd = teachingCommand(guidedOUCommand(),nodes,worlds,option);
  const inputs = benchmarkInputs(format,{name:roles.p1,command:cmd},{name:roles.p2,command:cmd});
  if (evaluator) {
    assert(fixtureIds,'Changing the teacher requires an explicit fixture schedule');
    for (const player of [inputs.a,inputs.b]) {
      assert.deepEqual(player.files.map(f=>f.index),[0,3,5]);
      assert.equal(player.files[2].sha256,evaluator.sha256);
    }
  }
  return {source:'teacher-v1',...(fixtureIds ? {fixtureIds}:{}),revision:REVISION, format,seed,games,nodes,worlds, inputs,
    ...(evaluator ? {evaluator} : {}),
    control:hash(JSON.stringify(teachingCommand(guidedOUCommand(),nodes,worlds))),
    binding:hash(readFileSync(require.resolve('../dist/src/teacher-model'))),
    script:hash(readFileSync(new URL(import.meta.url))),
    review:hash(readFileSync(require.resolve('../dist/src/teacher-review'))),
    identities:hash(readFileSync(new URL('./teacher-roster.mjs',import.meta.url))), observer:hash(readFileSync(observer))};
}

function quality(log, decisions, spec) {
  if (log.unavailable) return 'unavailable';
  if (log.winner === 'tie') return 'tie';
  if (log.turns < 8 || log.turns>200) return 'length';
  const loser = log.winner === 'p1' ? 'p2' : 'p1';
  if (log.events.filter(e=>e.startsWith('|faint|'+loser+'a:')).length !== 6) return 'nonstandardFinish';
  let step = 0, loop = 0, worst = 0;
  for (const batch of decisions) {
    const isSwitch = batch.length === 2 && batch.every(x=>x.action.startsWith('switch '));
    loop = isSwitch ? loop+1 : 0;
    worst = Math.max(worst,loop);
    for (const d of batch) {
      assert.deepEqual(log.inputs[step++],[d.side,d.action]);
      if (d.fallback) return 'fallback';
      if (d.search && (d.simulations !== spec.nodes || d.worlds !== spec.worlds ||
          !(d.probability >= 0 && d.probability <= 1))) return 'incompleteSearch';
    }
  }
  assert.equal(step,log.inputs.length);
  if (worst>=8) return 'switchCycle';
  return null;
}

function label(log, decisions, spec) {
  replayTeacher(log, decisions, spec.fixtureIds?.[log.seed-spec.seed] ?? log.seed);
  for (const batch of decisions) for (const order of batch) checkTeacherOrder(order,spec);
  const rejected = quality(log,decisions,spec);
  if (rejected) return {rejected};
  const query = {
    teams:log.fixture.map(ouTeam),
    seed:stream(log.seed,'battle').slice(5).match(/.{4}/g).map(v=>parseInt(v,16)),
    batches:decisions.map(batch=>batch.map(({side,action})=>[side,action])),
    events:log.events, winner:log.winner, turns:log.turns,
  };
  // The observer runs only after all actions are immutable.
  const result = spawnSync(observer,[],{encoding:'utf8', input:JSON.stringify(query)+'\n',maxBuffer:32<<20});
  assert.equal(result.status,0,result.stderr);
  const reply = JSON.parse(result.stdout);
  if (reply.Err) return {rejected:'parity',error:reply.Err};
  assert.equal(reply.Ok.length,decisions.length-1);
  const floats = new Float32Array(388*reply.Ok.length);
  for (let i=0; i<reply.Ok.length; i++) {
    const board=reply.Ok[i];
    assert.equal(board.length,385);
    assert(board.every(Number.isFinite));
    const est = decisions[i+1].filter(d=>d.search)
      .map(d=>d.side==='p1'?d.probability:1-d.probability);
    // Each side estimates a continuation before seeing the opposing order.
    // Store the final outcome separately for calibration against actual wins.
    const implied = est.length ? est.reduce((a,b)=>a+b)/est.length : 0.5;
    floats.set([log.winner==='p1'?1:-1,2*implied-1,est.length,...board],i*388);
  }
  const data=Buffer.from(floats.buffer);
  return {states:reply.Ok.length,digest:hash(data),data:data.toString('base64')};
}

async function generate(agents,spec,id,incident) {
  const fixture=scheduled(spec,id);
  const game=match(id,roles,format,fixture);
  const decisions=[];
  let pending=[], offered, finished;
  try {
    await Promise.all(seats.map(side=>agents[side].start({format,side,seed:stream(id,side+'-bot')})));
    let item=game.next();
    while (!item.done) {
      if (item.value[0].view.events.includes('|turn|201')) return {rejected:'cut'};
      const batch=pending=[];
      // Only the corresponding view and legal menu cross a player's pipe.
      // Both orders remain sealed until the batch has been committed.
      for (const offer of item.value) {
        const {side,view,legal}=offer;
        offered={side,legal};
        const d=await agents[side].decide(offer);
        assert(legal.includes(d.action));
        const search=legal.length>1 && !view.request.teamPreview;
        batch.push({side,action:d.action,search,fallback:!!d.fallback,
          ...(search && {probability:d.probability, simulations:d.simulations, worlds:d.worlds})});
        checkTeacherOrder(batch.at(-1),spec);
      }
      decisions.push(batch);
      pending=[];
      offered=undefined;
      item=game.next(batch.map(d=>d.action));
    }
    finished=item.value;
    return {log:finished,decisions,...label(finished,decisions,spec)};
  } catch (error) {
    incident({decisions,pending,offered,finished,error:String(error)});
    throw error;
  } finally { game.return(); }
}

function validate(record, spec, id, run) {
  assert.equal(record.run,run);
  assert.equal(record.id,id);
  assert.deepEqual(record.rosters,scheduled(spec,id).map(k=>identity(ouTeam(k))));
  if (record.rejected==='cut') {
    assert(!record.log && !record.data);
  } else {
    assert.equal(record.log.seed,id);
    assert.deepEqual(record.log.fixture,scheduled(spec,id));
    assert.deepEqual(record.log.players,roles);
    const check=label(record.log,record.decisions,spec);
    assert.equal(check.rejected,record.rejected);
    assert.equal(check.error,record.error);
    assert.equal(check.digest,record.digest);
    assert.equal(check.data,record.data);
    assert.equal(check.states,record.states);
  }
}

async function work({out,spec,run,index,workers,option}) {
  const command=teachingCommand(guidedOUCommand(),spec.nodes,spec.worlds,option);
  assert.deepEqual(option ? checkTeacherFile(option,REVISION) : undefined,spec.evaluator);
  assert.deepEqual(benchmarkInputs(format,{name:roles.p1,command},{name:roles.p2,command}),spec.inputs);
  const agents=Object.fromEntries(seats.map(side=>[side,competitor({name:roles[side],
      command,budgetMs:5000})]));
  try {
    for (let i=index; i<spec.games; i+=workers) {
      const id=spec.seed+i, path=file(out,id);
      const disk=statfsSync(out);
      assert(disk.bavail*disk.bsize>20_000_000_000,'Insufficient space');
      let stored,record;
      const restored=existsSync(path);
      if (restored) {
        stored=readFileSync(path);
        record=JSON.parse(gunzipSync(stored));
        validate(record,spec,id,run);
      } else {
        const rosters=scheduled(spec,id).map(k=>identity(ouTeam(k)));
        const incident=detail=>publish(join(out,'incident-'+id+'.json.gz'),
          gzipSync(JSON.stringify({run,id,rosters,...detail})));
        record={run,id,rosters,...await generate(agents,spec,id,incident)};
        stored=gzipSync(JSON.stringify(record),{level:3});
        publish(path,stored);
      }
      assert(!record.rejected || ['cut','tie','length','nonstandardFinish','switchCycle'].includes(record.rejected),
        'Technical exclusion at '+id+': '+record.rejected);
      parentPort.postMessage({id,restored,rosters:record.rosters,sha256:hash(stored),rejected:record.rejected,
        error:record.error,states:record.states??0,turns:record.log?.turns??0,events:record.log?.events.length??0,
        decisions:record.decisions?.flat().filter(d=>d.search).length??0});
    }
  } finally {
    for (const agent of Object.values(agents)) agent.stop();
  }
}

async function run() {
  const [directory,...args]=process.argv.slice(2);
  assert(directory && [5,6,9].includes(args.length),
    'Expected OUTPUT SEED GAMES WORKERS NODES WORLDS [TEAM_INDICES [--teacher-value FILE SHA256]]');
  const option=teacherOption(args.slice(6));
  const [seed,games,workers,nodes,worlds]=args.slice(0,5).map(Number);
  assert([seed,games,workers,nodes,worlds].every(Number.isSafeInteger));
  assert(seed>=0 && games>=1 && games<=50000 && seed+games<=100000000);
  assert(workers>=1 && workers<=32 && nodes>=1024 && nodes<=200000 && worlds>=2 && worlds<=64 && nodes>=worlds*100);
  assert(new Uint8Array(new Uint16Array([1]).buffer)[0]===1,'Need little-endian output');
  checkData();
  const out=resolve(directory);
  mkdirSync(out,{recursive:true,mode:0o700});
  assert(!readdirSync(out).some(name=>name.startsWith('incident-')), 'Preserve and review teacher incident first');
  const spec=manifest(seed,games,nodes,worlds,args[5],option);
  const digest=hash(JSON.stringify(spec));
  const path=join(out,'run.json');
  if (existsSync(path)) assert.deepEqual(JSON.parse(readFileSync(path)),spec);
  else publish(path,JSON.stringify(spec,null,2)+'\n');
  const start=performance.now();
  const done=[];
  const totals={seen:0,restored:0,eligible:0,states:0,events:0,decisions:0,rejected:{}};
  const tasks=Array.from({length:workers},(_,index)=>new Worker(new URL(import.meta.url),
    {workerData:{out,spec,index,workers,run:digest,option}}));
  try {
    await Promise.all(tasks.map(task=>new Promise((ok,fail)=>{
      task.on('message',r=>{
        done.push(r);
        totals.seen++;
        totals.restored+=Number(r.restored);
        if (r.rejected) totals.rejected[r.rejected]=(totals.rejected[r.rejected]??0)+1;
        else {
          totals.eligible++;
          totals.states+=r.states;
          totals.events+=r.events;
          totals.decisions+=r.decisions;
        }
        if (r.error) console.error(JSON.stringify({id:r.id,error:r.error}));
        if (totals.seen%32===0 || totals.seen===games)
          console.log(JSON.stringify({...totals,seconds:(performance.now()-start)/1000}));
      });
      task.once('error',fail);
      task.once('exit',code=>code===0?ok():fail(Error('Teacher worker stopped')));
    })));
  } finally {await Promise.all(tasks.map(task=>task.terminate()));}
  assert.deepEqual(manifest(seed,games,nodes,worlds,args[5],option),spec,'Inputs changed');
  done.sort((a,b)=>a.id-b.id);
  assert(done.length===games && done.every((r,i)=>r.id===seed+i));
  assert.equal(new Set(done.flatMap(r=>r.rosters)).size,games*2,'Duplicate full team');
  const seal=join(out,'sealed.json');
  const report={...totals,run:digest,completed:games-(totals.rejected.cut??0),
    rows:done.map(({restored,...entry})=>entry)};
  delete report.restored;
  const text=JSON.stringify(report)+'\n';
  if (existsSync(seal)) assert.equal(readFileSync(seal,'utf8'),text);
  else publish(seal,text);
}
if (isMainThread) await run();
else await work(workerData);
