// Compare fixed teams, keeping opponents, pilots and seats matched. This
// script reads local data and never runs the supplied command.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { STYLES, FIRST_SEED, PAIRS, fieldFixture, fieldTeam, SHA256, hash } = require('../dist/src/field.js');
const { testFixture, ouTeam } = require('../dist/src/formats.js');
const { matchedComparison, pairedStats } = require('../dist/src/statistics.js');
const { REVISION } = require('../dist/src/data.js');
const { Teams, Dex } = require('#showdown');
const { match } = require('../dist/src/battle.js');
const [original, candidate, raw, option] = process.argv.slice(2);
const inspect = option === '--inspect-traps', pilot = option==='--pilot'?option:undefined;
assert(!option || inspect || pilot);
assert(original && candidate && raw && (!pilot || pilot === '--pilot'));
const command = JSON.parse(raw);
assert(Array.isArray(command) && command.length > 0 && command.every(v=>typeof v === 'string'));
const hashes = Object.fromEntries(command.filter(v=>v.includes('/')).map(v=>[v,hash(readFileSync(v))]));
const get = (dir,name) => JSON.parse(readFileSync(join(dir,name),'utf8'));

// Keep the original zero-correction check for direct replication. The
// diagnostic mode replays all affected games and separately omits both
// arms of each affected pair. No match is reassigned a different winner.
const traps=[];
function checkTraps(replay,side,pool) {
  const {seed,players,format,fixture,inputs}=replay;
  const game=match(seed,players,format,fixture);
  const previous={p1:0,p2:0},last={};
  const begin=traps.length;
  let i=0,step=game.next();
  while(!step.done) {
    const orders=step.value.map(({side:seat,view,legal})=>{
      const [id,order]=inputs[i++];
      assert.equal(id,seat);
      assert(legal.includes(order));
      for(const event of view.events.slice(previous[seat])) {
        if(!event.startsWith('|error|[Unavailable choice]'))continue;
        assert(last[seat]?.startsWith('switch ') && !legal.includes(last[seat]));
        assert(view.request.active?.[0]?.trapped);
        traps.push({pool,seed,side,player:seat===side?'lineup':'opponent'});
      }
      previous[seat]=view.events.length;
      last[seat]=order;
      return order;
    });
    step=game.next(orders);
  }
  assert.equal(i,inputs.length);
  assert.equal(traps.length-begin,replay.unavailable);
  assert.equal(replay.winner,step.value.winner);
  assert.deepEqual(replay.events,step.value.events);
}

function load(dir,pool) {
  const s = get(dir,'summary.json'), run = get(dir,'run.json');
  const {format,revision,seed,pairs,node,cpu,budgetMs} = s;
  assert.equal(format,'gen9ou');
  assert.equal(revision,REVISION);
  assert.equal(s.pool, pool);
  assert.equal(s.verifiedReplays,2*pairs);
  assert.equal(s.playerA.fallbacks+s.playerB.fallbacks,0);
  if (!inspect) assert.equal(s.unavailable,0);
  assert.equal(run.checkedAt,s.checkedAt);
  if (!pilot) {
    assert.equal(pairs,PAIRS);
    assert.equal((seed-FIRST_SEED)%PAIRS,0);
    const replay = get(dir,'parity.json'), privateCheck = get(dir,'native.json');
    for (const x of [replay,privateCheck]) {
      assert.deepEqual([x.format,x.revision,x.seed,x.games],[format,revision,seed,2*pairs]);
    }
    assert.equal(replay.mismatches,0);
    assert.equal(replay.rejections,s.unavailable);
    assert.equal(privateCheck.requests,s.playerA.decisions-s.games);
  }
  const spec = name => ({name,command,budgetMs});
  const settings = {format,revision,seed,pairs,fieldDigest:SHA256,pool,
    a:spec('search'),b:spec('search-reference'),trace:true,keep:'all',node,cpu};
  assert.equal(hash(JSON.stringify(settings)),run.identity,'Unexpected pilot or settings');
  const rows = readFileSync(join(dir,'pairs.jsonl'),'utf8').trimEnd().split('\n').map(x=>JSON.parse(x));
  assert.equal(rows.length,pairs);
  for (const [i,p] of rows.entries()) {
    assert.equal(p.seed,seed+i);
    assert.equal(p.games.length,2);
    for (const [seat,game] of p.games.entries()) {
      const side = seat===0 ? 'p1' : 'p2';
      const path = join(dir,p.seed+'-'+(seat+1)+'.json.gz');
      const replay=JSON.parse(gunzipSync(readFileSync(path)));
      assert.deepEqual(replay.fixture,testFixture(p.seed,pool,seat===1));
      assert.deepEqual([replay.format,replay.revision,replay.seed,replay.players[side]],[format,revision,p.seed,'search']);
      assert.equal(game.unavailable,replay.unavailable);
      if(inspect && game.unavailable) checkTraps(replay,side,pool);
      assert.equal(game.score,replay.winner==='tie'?.5:Number(replay.winner===side));
      assert.equal(game.turns,replay.turns);
    }
  }
  assert.equal(rows.reduce((n,r)=>n+r.games[0].unavailable+r.games[1].unavailable,0),s.unavailable);
  const computed=pairedStats(rows.map(p=>p.games.map(g=>g.score)));
  for(const [k,v] of Object.entries(computed)) assert.deepEqual(v,s[k],k);
  return {rows, seed, pairs, node, cpu, budgetMs, workers:s.workers};
}
const {rows:base,...first}=load(original,'field-selected');
const {rows:trial,...second}=load(candidate,'field-evolved');
assert.deepEqual(first,second);
const roster = index => Teams.unpack(ouTeam(index)).map(s=>Dex.species.get(s.species).num)
  .sort((a,b)=>a-b).join('-');
const lineup = ['field-selected','field-evolved'].map(pool => testFixture(first.seed,pool)[0]);
const excluded = new Set(lineup.map(roster));
const opponents = new Set();
const styles = base.map(({seed})=>{
  const [index] = fieldFixture(seed);
  const species = roster(index);
  assert(!opponents.has(species) && !excluded.has(species),'Overlapping roster');
  opponents.add(species);
  return fieldTeam(index).style;
});
const groups = {};
for (const style of STYLES) {
  const filter = (_,i)=>styles[i]===style;
  if (styles.includes(style)) groups[style]=matchedComparison(base.filter(filter),trial.filter(filter));
}
const result = {format:'gen9ou',revision:REVISION,fieldDigest:SHA256,...first,
  pilot:!!pilot, command, hashes, lineup:lineup.map(i=>hash(ouTeam(i))),
  uniqueOpponents:opponents.size, total:matchedComparison(base,trial),groups};
if(inspect) {
  const affected=new Set(traps.map(x=>x.seed));
  const clean=r=>!affected.has(r.seed);
  result.traps=traps;
  result.unaffected=matchedComparison(base.filter(clean),trial.filter(clean));
}
console.log(JSON.stringify(result,null,2));
