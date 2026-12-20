// Fixed-work decision sensitivity on the same histories. These replay
// positions are a separate diagnostic. They never count as new victories.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import battle from '../dist/src/battle.js';
import data from '../dist/src/data.js';
import records from '../dist/src/choice-corpus.js';
import players from '../dist/src/competitor.js';

const [dir, count, candidate, baseline, limit = '1024', samples = '8'] = process.argv.slice(2);
assert(dir && count && candidate && baseline,
  'Provide the local replay directory, pair count and two explicit JSON command arrays');
const archive = dir.endsWith('.jsonl') ? readFileSync(dir,'utf8').trim().split('\n').map(s=>JSON.parse(s)) : null;
if (archive) records.checkHeader(archive[0],archive.length-1);
const summary = archive ? {...archive[0],playerA:{name:archive[0].a}} : JSON.parse(readFileSync(join(dir,'summary.json')));
assert.equal(summary.revision, data.REVISION);
assert.equal(summary.format, 'gen9ou');
const pairs = Number(count), nodes = Number(limit), worlds = Number(samples);
assert(Number.isSafeInteger(pairs) && pairs > 0 && pairs <= summary.pairs);
assert(Number.isSafeInteger(nodes) && nodes > 0 && nodes <= 1e6);
assert(Number.isSafeInteger(worlds) && worlds > 0 && worlds <= nodes);
const commands = [candidate,baseline].map(value=>{
  const list = JSON.parse(value);
  assert(Array.isArray(list) && list.length && list.every(x => typeof x === 'string' && x));
  assert(!list.some(x=>['--nodes','--worlds','--threads'].includes(x)), 'Use shared search settings');
  return [...list,'--nodes',String(nodes),'--worlds',String(worlds)];
});
const engines = commands.map(command => players.pipePlayer(command, 1000));
const scores = {games:0, decisions:0, meaningful:0, changed:0, teraOnly:0,
  toTera:0, fromTera:0, toSwitch:0, fromSwitch:0, changedSwitch:0,
  changedMove:0, teraProbes:0, cfr:0, endgame:0};
const examples = [];
const histories = createHash('sha256'), outputs = [0,1].map(()=>createHash('sha256'));
const isTera = a => a.endsWith(' terastallize');
const isSwitch = a => a.startsWith('switch ');
const withoutTera = a => a.replace(/ terastallize$/, '');

async function compare(seed, swap) {
  const side = swap ? 'p2' : 'p1';
  const file = join(dir, seed + (swap ? '-2' : '-1') + '.json.gz');
  const index = (seed-summary.seed)*2 + Number(swap);
  const log = archive ? records.rebuild(archive[0],archive[index+1],index) : JSON.parse(gunzipSync(readFileSync(file)));
  assert.equal(log.revision, data.REVISION);
  assert.equal(log.format, summary.format);
  assert.equal(log.seed, seed);
  assert.equal(log.players[side],summary.playerA.name);
  const context = {side, format:log.format, seed:battle.stream(seed,side+'-bot')};
  await Promise.all(engines.map(player=>player.start(context)));
  const game = battle.match(seed, log.players, log.format, log.fixture);
  let t = game.next(), n = 0;
  while (!t.done) {
    const offer = t.value.find(x=>x.side===side);
    if (offer && !offer.view.request.teamPreview) {
      const input = JSON.stringify([side,offer.legal,offer.view]);
      histories.update(input);
      const [a,b] = await Promise.all(engines.map(player=>player.decide(offer)));
      assert.equal(JSON.stringify([side,offer.legal,offer.view]),input);
      for (const [i,item] of [a,b].entries()) {
        assert(!item.fallback && offer.legal.includes(item.action));
        outputs[i].update(item.action+'\n');
      }
      const x = a.action, y = b.action;
      scores.decisions++;
      scores.meaningful += Number(offer.legal.length > 1);
      scores.teraProbes += Number(Boolean(a.teraProbes?.length));
      scores.cfr += Number(Boolean(a.cfr));
      scores.endgame += Number(Boolean(a.endgame));
      if (x !== y) {
        assert(offer.legal.length > 1);
        scores.changed++;
        scores.toTera += Number(isTera(x) && !isTera(y));
        scores.fromTera += Number(!isTera(x) && isTera(y));
        if (withoutTera(x)===withoutTera(y)) scores.teraOnly++;
        else if (isSwitch(x) && isSwitch(y)) scores.changedSwitch++;
        else if (isSwitch(x)) scores.toSwitch++;
        else if (isSwitch(y)) scores.fromSwitch++;
        else scores.changedMove++;
        if (examples.length < 8) {
          const turn = offer.view.events.findLast(e=>e.startsWith('|turn|'));
          examples.push({seed,side,input:n,turn:turn?.split('|')[2],candidate:x,baseline:y});
        }
      }
    }
    // Retain the recorded history even when the two players disagree.
    t = game.next(t.value.map(o=>{
      const [seat,action] = log.inputs[n++];
      assert.equal(seat,o.side);
      return action;
    }));
  }
  assert.equal(n,log.inputs.length);
  assert.deepEqual(t.value,log);
  scores.games++;
}

try {
  for (let i = 0; i < pairs; i++) for (const swap of [false,true]) await compare(summary.seed+i,swap);
  const {changed,teraOnly,toSwitch,fromSwitch,changedSwitch,changedMove} = scores;
  assert.equal(changed,teraOnly+toSwitch+fromSwitch+changedSwitch+changedMove);
  console.log(JSON.stringify({format:summary.format,revision:summary.revision,seed:summary.seed,
    pairs,nodes,worlds,...scores,histories:histories.digest('hex'),
    choices:outputs.map(x=>x.digest('hex')),examples},null,2));
} finally {
  for (const player of engines) player.stop();
}
