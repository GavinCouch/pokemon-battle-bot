// Replay local games at fixed work, changing the other seat's request and
// the number of search lanes. The next step always uses the recorded orders.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { match, stream } = require('../dist/src/battle');
const { pipePlayer } = require('../dist/src/competitor');
const { REVISION } = require('../dist/src/data');
const { guidedOUCommand, checkpoint } = require('../dist/src/models');
const [directory, path, countText = '12'] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(join(directory, file)));
const summary = read('summary.json');
const count = Number(countText);
assert(summary.format === 'gen9ou' && summary.revision === REVISION);
assert(Number.isSafeInteger(count) && count > 0 && count <= summary.games);
const native = name => join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release', name);
const search = guidedOUCommand(native('hybrid'));
const base = [...search, '--nodes', '144', '--worlds', '3'];
const imitation = [native('expert_player'), path, checkpoint('ouPolicy')];
for (const extra of [['--expert',path], ['--expert-self','.8'], ['--expert',path,'--expert-rival','1']]) {
  const result = spawnSync(base[0], [...base.slice(1), ...extra], {encoding:'utf8', input:''});
  assert(result.status !== 0 && result.stderr.includes('Expert guidance'));
}
const arms = [1,3].map(n=>[
  pipePlayer([...base, '--threads', String(n), '--expert',path,'--expert-rival','.5','--expert-self','.5'], 1000),
  pipePlayer(imitation,1000),
]);
let requests = 0, hiddenChecks = 0, guided = 0, compared = 0, unsupported = 0;
const roles = {expert:0, policy:0, forced:0};
const applied = {self:0,rival:0,total:0};
try {
  for (let i=0; i<count; i++) {
    const seed = summary.seed + Math.floor(i/2);
    const file = join(directory, seed + (i%2 ? '-2' : '-1') + '.json.gz');
    const data = JSON.parse(gunzipSync(readFileSync(file)));
    assert.equal(data.seed,seed);
    assert.equal(data.revision,REVISION);
    const channels=[data.events];
    for (const side of ['p1','p2']) {
      let history=[];
      const game = match(seed, data.players, data.format, data.fixture);
      await Promise.all(arms.flat().map(bot=>bot.start({side, format:data.format,seed:stream(seed, side+'-bot')})));
      let turn = game.next(), step = 0;
      while (!turn.done) {
        const ours=turn.value.find(t=>t.side === side);
        const other=turn.value.find(t=>t.side !== side);
        if (ours) history=ours.view.events;
        if (ours && !ours.view.request.teamPreview) {
          const [a, b] = await Promise.all(arms[0].map(bot=>bot.decide(ours)));
          if (other) {
            other.view.request.side.pokemon.reverse();
            other.view.request.side.pokemon[0].item='choiceband';
            hiddenChecks++;
          }
          const changed = await Promise.all(arms[1].map(bot=>bot.decide(ours)));
          assert.deepEqual(changed,[a,b]);
          assert(!a.fallback && !b.fallback);
          assert(ours.legal.includes(a.action) && ours.legal.includes(b.action));
          assert(Object.hasOwn(roles,b.observation));
          assert(!Object.hasOwn(b,'probability'));
          roles[b.observation]++;
          if (a.expertAvailable) {
            guided++;
            applied.total+=a.worlds;
            for (const k of ['self','rival']) {
              assert(Number.isInteger(a.expertWorlds[k]) && a.expertWorlds[k] >= 0 && a.expertWorlds[k] <= a.worlds);
              applied[k]+=a.expertWorlds[k];
            }
          } else assert(!a.expertWorlds);
          if (ours.view.request.forceSwitch) assert(!a.expertAvailable && b.observation!=='expert');
          if (a.simulations) assert.equal(a.simulations,144);
          requests++;
        }
        turn=game.next(turn.value.map(({side:s})=>{
          const [expected, action]=data.inputs[step++];
          assert.equal(expected,s);
          return action;
        }));
      }
      assert.equal(turn.value.winner,data.winner);
      assert.equal(step,data.inputs.length);
      channels.push(history);
    }
    const check=spawnSync(native('expert_check'),['--compare'],{
      encoding:'utf8', input:JSON.stringify(channels)+'\n',
    });
    assert.equal(check.status,0,'Seed '+seed+' '+check.stderr);
    const totals=JSON.parse(check.stdout);
    compared+=totals.compared;
    unsupported+=totals.unsupported;
  }
} finally {
  for (const bot of arms.flat()) bot.stop();
}
assert(requests && hiddenChecks && roles.expert && guided && compared && applied.self && applied.rival);
console.log(JSON.stringify({games:count, requests, hiddenChecks, guided, compared, unsupported, applied, roles}));
