// No network, browser, practice server or installed app. Exercise actual
// companion plumbing with one private, opt-in local factory per seat.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { stress } from './reasoning-rival.mjs';
const require = createRequire(import.meta.url);
const { PRNG } = require('#showdown');
const { nativeCommand, ouBaselineCommand } = require('../dist/src/models.js');
const { match, stream } = require('../dist/src/battle.js');
const { testFixture } = require('../dist/src/formats.js');
const { engineFactory, settingsFor } = require('../dist/src/companion/engine.js');
const { advice } = require('../dist/src/companion/advice.js');
const { explain } = require('../dist/src/companion/explain.js');
const format = 'gen9ou', seed = 211009101;
const released = {search:nativeCommand('search')[0], ou:nativeCommand('hybrid',format), title:'Local test'};
const trial = {...released, ou:[...ouBaselineCommand(), '--reasoning']};
assert(!settingsFor(released,format,'eco').command.includes('--reasoning'));
assert(!settingsFor(trial,format,'eco').command.includes('--ou-guided'));
assert(!settingsFor(trial,'gen9randombattle','eco').command.includes('--reasoning'));
const factory = engineFactory(trial);
const game = match(seed,{p1:'fixture',p2:'control'},format,testFixture(seed,'extended'));
try {
  const preview = game.next();
  const offers = game.next(preview.value.map(o => o.legal[0])).value;
  assert.equal(offers.length,2);
  for (const offer of offers) {
    const player = factory(format,offer.side,stream(seed,offer.side+'-bot'),'eco');
    try {
      const d = await player.decide(offer);
      const shown = advice(offer,d,false);
      assert(offer.legal.includes(shown.action));
      assert.equal(d.reasoning.status,'estimated');
      assert(d.reasoning.levelKWorlds > 0 && d.reasoning.sharedColumns > 0);
      assert.match(shown.reason,/uncalibrated/);
      assert(!JSON.stringify(shown).match(/tables|plan"|forecast|policy"|probes|conditional/));
      const choices = shown.alternatives.map(a=>({...a,label:a.action}));
      assert.equal(explain(offer,choices)?.detail,shown.reason);
      assert(!advice(offer,d,true).alternatives);
    } finally { player.stop(); }
  }
} finally { game.return(); }

const request = {side:{id:'p1'},active:[{moves:[{id:'tackle'},{id:'magmastorm'},{id:'protect'}]}]};
const legal = ['move 1','move 2','move 3','switch 2'];
const d = {action:legal[0],probability:.3,alternatives:legal.map((action,i)=>({
  action,mean:.30-i*.01,visits:100,ownFaints:i===0?80:1,foeFaints:i===1?90:0}))};
const events = ['|faint|p1a: fallen',...Array(4).fill('|move|p2a: opponent|Recover')];
const run = style => stress(style,new PRNG(stream(seed,'rival')),request,events,legal,d);
for (const [style,chosen] of Object.entries({trap:1,stall:2,deceptive:3,desperate:1,adaptive:1,conservative:1})) {
  const x=run(style);
  assert.equal(x.action,legal[chosen],style);
  assert.equal(x.action,x.alternatives[0].action);
  assert.equal(x.probability,x.alternatives[0].mean);
  assert.equal(stress(style,null,{forceSwitch:[true]},events,legal,d),d);
}
assert.deepEqual(run('noisy'), run('noisy'));
assert.equal(d.action,'move 1');
console.log('Verified both local companion seats and seven stress policies.');
