// Forecast the next attack or a switch before reading the rival's decision.
// Compare the two search priors on the exact same samples and input history.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { nativeCommand, checkpoint } = require('../dist/src/models.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { toID } = require('#showdown');
const { quantile } = require('../dist/src/statistics.js');
const [dir, binary, cap = '1000', weight = '0.72', records] = process.argv.slice(2);
const summary = JSON.parse(readFileSync(join(dir,'summary.json')));
assert.equal(summary.revision, REVISION);
assert.equal(summary.format, FORMAT);
const pairs = Math.min(+cap, summary.pairs);
assert(Number.isInteger(pairs) && pairs > 0 && +weight > 0 && +weight <= 1);

const worlds = 8;
const cmd = [binary || nativeCommand('hybrid')[0], '--policy', checkpoint('policy'),
  '--value', checkpoint('value'), '--illusion'];
const players = ['0', weight].map(w => pipePlayer([...cmd, '--stratified', '--inspect',
  '--worlds', String(worlds), '--nodes', String(worlds), '--reply-weight', w], 1000));
const trials = [];
const labels = new Set();
let missed = 0, excluded = 0;

function forecast(answer) {
  assert.equal(answer.worlds, worlds);
  const prob = new Map();
  for (const sample of answer.samples) {
    for (const act of sample.sides[1].actions) {
      const target = symbol(act.choice, act.name);
      prob.set(target, (prob.get(target) || 0) + act.prior / worlds);
    }
  }
  assert(Math.abs([...prob.values()].reduce((a,b) => a+b, 0) - 1) < .0001);
  return prob;
}

function symbol(action, name) {
  if (action.startsWith('switch ')) return 'switch';
  if (action === 'pass') return 'wait';
  return toID(name) + (action.includes('terastallize') ? '-tera' : '');
}

function measure(dist, target) {
  const first = [...dist.entries()].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]))[0][0];
  const brier = 1 - 2*(dist.get(target) || 0) + [...dist.values()].reduce((s,p) => s+p*p, 0);
  return [Number(first === target), brier, dist.get(target) || 0];
}

async function audit(seed, game, row) {
  const log = JSON.parse(gunzipSync(readFileSync(join(dir, seed + '-' + game + '.json.gz'))));
  assert.equal(log.seed, seed);
  assert.equal(log.revision, REVISION);
  const side = 'p' + game;
  for (const p of players) await p.start({ side, format: FORMAT, seed: stream(seed,side+'-bot') });
  const it = match(seed,log.players,FORMAT);
  let turn = it.next(), i = 0;
  while (!turn.done) {
    const us = turn.value.find(o=>o.side===side);
    const answers = us && await Promise.all(players.map(p=>p.decide(us)));
    const rival = turn.value.find(o=>o.side!==side);
    const eligible = us && rival && us.legal.length>1 && rival.legal.length>1 &&
      us.view.request.active && rival.view.request.active;
    const inputs = turn.value.map(o=>{
      const [player,act] = log.inputs[i++];
      assert.equal(o.side,player);
      assert(o.legal.includes(act));
      if (eligible && o===rival) {
        const slot = Number(act.split(' ')[1])-1;
        const target = symbol(act,rival.view.request.active[0].moves[slot]?.id);
        const [base,trial] = answers.map(forecast);
        assert.deepEqual([...trial.keys()],[...base.keys()]);
        labels.add(target);
        if (!base.has(target)) missed++;
        const stats = [1,...measure(base,target),...measure(trial,target)];
        for (let k=0;k<stats.length;k++) row[k]+=stats[k];
      }
      return act;
    });
    if (!eligible) excluded++;
    turn = it.next(inputs);
  }
  assert.equal(i, log.inputs.length);
  assert.equal(turn.value.winner, log.winner);
}
try {
  for (let n=0;n<pairs;n++) {
    const row = Array(7).fill(0);
    for (const seat of [1,2]) await audit(summary.seed+n,seat,row);
    trials.push(row);
  }
} finally {
  for (const p of players) p.stop();
}
if (records) {
  const lines = trials.map(([n,hit0,brier0,mass0,hit1,brier1,mass1],i) =>
    JSON.stringify({seed:summary.seed+i,n,base:[hit0,brier0,mass0],trial:[hit1,brier1,mass1]}));
  writeFileSync(records, lines.join('\n')+'\n', {flag:'wx'});
}
const sum = i => trials.reduce((s,r) => s+r[i],0);
const decisions = sum(0);
assert(decisions > 0);
const round = x => Number(x.toFixed(7));
const average = offset => ({accuracy:round(sum(offset)/decisions),
  brier:round(sum(offset+1)/decisions),mass:round(sum(offset+2)/decisions)});
let state = 0x9708b323;
function index() {
  state ^= state<<13;
  state ^= state>>>17;
  state ^= state<<5;
  return Math.floor((state>>>0)*pairs/4294967296);
}
const changes = [[],[],[]];
for (let r=0;r<10000;r++) {
  let count=0, a=0, b=0, c=0;
  for (let i=0;i<pairs;i++) {
    const row=trials[index()];
    count+=row[0];
    a+=row[4]-row[1];
    b+=row[5]-row[2];
    c+=row[6]-row[3];
  }
  if (count===0) continue;
  changes[0].push(a/count);
  changes[1].push(b/count);
  changes[2].push(c/count);
}
const [accuracy,brier,mass] = changes.map(values=>{
  values.sort((a,b)=>a-b);
  return [.025,.975].map(p=>round(quantile(values,p)));
});
console.log(JSON.stringify({format:FORMAT,revision:REVISION,seed:summary.seed,opponent:summary.playerB.name,
  weight:+weight,worlds,pairs,decisions,excluded,distinctTargets:labels.size,missingTarget:missed,
  base:average(1),trial:average(4),change95:{accuracy,brier,mass}},null,2));
