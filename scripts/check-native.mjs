// Cross-check a private side against Showdown. The native player receives
// neither team's generation seed, the full log, nor the rival's request.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { match, play, stream } = require('../dist/src/battle.js');
const { competitor, pipePlayer } = require('../dist/src/competitor.js');
const { FORMAT, REVISION } = require('../dist/src/data.js');
const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const engine = name => join(target, 'release', name);
// Private requests keep the original species label across temporary form
// changes. Use the latest public form in this stay on the field.
function displayedSpecies(mon, view, side) {
  const teamName = mon.details.split(',')[0];
  if (!mon.active || mon.condition.endsWith(' fnt')) return teamName;
  for (let i = view.events.length - 1; i >= 0; i--) {
    const line = view.events[i];
    if (!line.includes('|' + side + 'a:')) continue;
    const [, kind, who, species] = line.split('|');
    if (!who.startsWith(side + 'a:')) continue;
    if (kind === '-formechange') return species;
    if (kind === 'switch' || kind === 'drag' || kind === 'replace' || kind === 'detailschange') break;
  }
  return teamName;
}

function checkRoster(roster, offer, seed, turn) {
  const req = offer.view.request;
  const tag = ' in seed ' + seed + ' turn ' + turn;
  const { toID } = require('#showdown');
  assert.equal(roster.length, req.side.pokemon.length);
  for (const [n, mon] of req.side.pokemon.entries()) {
    const p = roster[n];
    const species = displayedSpecies(mon, offer.view, offer.side);
    assert.equal(toID(p.name), toID(species), 'Form' + tag);
    assert.equal(p.hp, parseInt(mon.condition), 'HP' + tag);
    if (mon.condition.includes('/')) assert.equal(p.stats[0], parseInt(mon.condition.split('/')[1]), 'Max HP' + tag);
    assert.deepEqual(p.stats.slice(1), ['atk', 'def', 'spa', 'spd', 'spe'].map(k => mon.stats[k]), 'Stats' + tag);
    assert.equal(toID(p.ability), mon.ability, 'Ability' + tag);
    assert.equal(toID(p.item), mon.item, 'Item' + tag);
    assert.deepEqual(p.moves.map(([name]) => toID(name)), mon.moves, 'Move order' + tag);
    if (n === 0 && req.active) for (const [j, move] of req.active[0].moves.entries()) {
      // Recharge, Struggle and locks can replace the ordinary move request.
      if (move.pp === undefined) continue;
      assert.equal(toID(p.moves[j][0]), move.id, 'Active move' + tag);
      assert.equal(p.moves[j][1], move.pp, 'PP' + tag);
    }
  }
}

// Check stat identity and source from public messages, independently of
// the native stat enum. This test never supplies a boost to the player.
function checkBoosts(side) {
  let previous = 0;
  const slots = { p1: {}, p2: {} };
  return (events, active, tag) => {
    for (; previous < events.length; previous++) {
      const [, kind, actor, arg, source] = events[previous].split('|');
      if (!actor || !/^p[12]a:/.test(actor)) continue;
      const seat = actor.slice(0, 2);
      const slot = slots[seat];
      if (kind === 'switch' || kind === 'drag') slots[seat] = {};
      if (kind === 'faint') slot.out = true;
      if (kind === '-activate' && ['ability: Quark Drive', 'ability: Protosynthesis'].includes(arg)) {
        slot.item = source === '[fromitem]';
      }
      if (kind === '-start' && /^(quarkdrive|protosynthesis)(atk|def|spa|spd|spe)$/.test(arg)) {
        slot.stat = ['atk', 'def', 'spa', 'spd', 'spe'].indexOf(arg.slice(-3));
      }
      if (kind === '-end' && ['Quark Drive', 'Protosynthesis'].includes(arg)) slot.stat = null;
    }
    for (const [seat, slot] of Object.entries(slots)) {
      if (slot.out) continue;
      const p = active[Number(side !== seat)];
      assert.equal(p.paradox, slot.stat ?? null, 'Paradox stat ' + seat + ' ' + tag);
      if (slot.stat == null) continue;
      assert.equal(p.booster, slot.item, 'Boost source ' + seat + ' ' + tag);
      const i = slot.stat + 1;
      assert.equal(p.abilityStats[i], p.stats[i] * (i === 5 ? 1.5 : 5325 / 4096), tag);
      boostChecks++;
    }
  };
}

const dir = process.argv[2] === '--replays' ? process.argv[3] : undefined;
const otherSeat = process.argv.includes('--other-seat');
assert(!otherSeat || dir, '--other-seat requires --replays');
const summary = dir ? JSON.parse(readFileSync(join(dir, 'summary.json'))) : undefined;
const format = summary?.format ?? (process.argv.includes('--ou') ? 'gen9ou' : FORMAT);
assert([FORMAT, 'gen9ou'].includes(format));
if (summary) {
  assert.equal(summary.revision, REVISION);
  assert.equal(summary.pairs * 2, summary.games);
}
const count = summary?.games ?? Number(process.argv[2] ?? 12);
assert(Number.isSafeInteger(count) && count > 0);
const players = { p1: 'damage', p2: 'random' };
if (format === 'gen9ou') {
  // The native battle worker has a 14-option mask. A preview must go
  // through the lead policy even for a custom --a-command.
  const command = [engine('search'), '--nodes', '144'];
  const direct = pipePlayer(command, 1000);
  const full = competitor({name: 'search', command, budgetMs: 1000});
  const lead = competitor({name: 'tactical', budgetMs: 1000});
  try {
    const start = {side: 'p1', format, seed: stream(22, 'p1-bot')};
    const offer = match(22, players, format).next().value.find(o => o.side === 'p1');
    assert(offer.view.request.teamPreview);
    await Promise.all([direct, full, lead].map(bot => bot.start(start)));
    await assert.rejects(direct.decide(offer), /Team preview requires/);
    const preview = await full.decide(offer);
    assert(!preview.fallback && offer.legal.includes(preview.action));
    assert.deepEqual(preview, await lead.decide(offer));
  } finally {
    for (const bot of [direct, full, lead]) bot.stop();
  }
}
const reasoning = process.argv.includes('--reasoning');
const guided = process.argv.includes('--guided');
const uncertainty = process.argv.includes('--uncertainty');
assert(!uncertainty || guided);
const checker = pipePlayer([engine('sample_check'), ...(uncertainty ? ['--ou-uncertainty'] : [])], 1000);
assert(!(guided && reasoning));
if (reasoning || guided) assert(format === 'gen9ou');
const { guidedOUCommand, ouBaselineCommand } = require('../dist/src/models.js');
const cmd = guided ? guidedOUCommand() :
  reasoning ? [...ouBaselineCommand(), '--reasoning', '--inspect'] :
  [engine('search')];
if (uncertainty) cmd.push('--ou-uncertainty');
const search = [1, 3].map(n => pipePlayer([...cmd, '--nodes', '144',
  '--worlds', '3', '--threads', String(n)], 1000));
let estimated = 0, projected = 0, insufficient = 0;
function verifyReasoning(one, offer) {
  const r = one.reasoning;
  assert(one.plan && r && typeof one.plan.pivotal === 'boolean');
  if (r.status === 'insufficient shared action coverage') { insufficient++; return; }
  assert.equal(r.status, 'estimated');
  assert.equal(r.calibrated, false);
  assert(r.support >= 0 && r.support <= 1 && r.trust >= 0 && r.trust <= r.support + 1e-6);
  assert(r.security <= r.upper && r.policyFloor + 0.03 * r.trust >= r.security - 1e-6);
  assert.deepEqual([...r.actions].sort(), [...offer.legal].sort());
  assert(r.policy[r.actions.indexOf(one.action)] > 0);
  const unit = xs => assert(xs.every(x => x >= 0 && x <= 1 + 1e-6) &&
    Math.abs(xs.reduce((a,b) => a + b, 0) - 1) < 1e-6);
  unit(r.policy);
  unit(r.robust);
  unit(r.tables.map(w => w.weight));
  if (r.forecast) { unit(Object.values(r.forecast)); unit(Object.values(r.response)); }
  let count = 0, cells = 0;
  for (const w of r.tables) {
    unit(w.conditional);
    for (const col of w.counts) for (const v of col) { count += v; if (v) cells++; }
  }
  assert.equal(cells, r.observedCells);
  assert.equal(count, one.simulations);
  estimated++;
  projected += r.projectedWorlds;
}
let requests = 0, hiddenChecks = 0, typeChecks = 0, boostChecks = 0;
try {
  for (let n = 0; n < count; n++) {
    const seed = summary ? summary.seed + Math.floor(n / 2) : 990 + n;
    const side = dir ? (Boolean(n % 2) !== otherSeat ? 'p2' : 'p1') : seed % 2 ? 'p1' : 'p2';
    const file = dir && join(dir, seed + (n % 2 ? '-2' : '-1') + '.json.gz');
    const verify = checkBoosts(side);
    const start = { side, format, seed: stream(seed, side + '-bot') };
    await Promise.all([checker, ...search].map(bot => bot.start(start)));
    const record = file ? JSON.parse(gunzipSync(readFileSync(file))) : play(seed, players, undefined, format);
    assert.equal(record.seed, seed);
    assert.equal(record.revision, REVISION);
    assert.equal(record.format, format);
    const game = match(seed, record.players, format, record.fixture);
    let i = 0, turn = game.next();
    while (!turn.done) {
      const offer = turn.value.find(x => x.side === side);
      const rival = turn.value.find(x => x.side !== side);
      if (offer && !offer.view.request.teamPreview) {
        const check = await checker.decide(offer).catch(e => {
          throw Error('Seed ' + seed + ', ' + side + ', input ' + i, { cause: e });
        });
        assert.deepEqual(check.missing, [], 'Missing move in seed ' + seed + ' turn ' + check.turn);
        assert.deepEqual(check.extra, [], 'Unexpected move in seed ' + seed + ' turn ' + check.turn);
        typeChecks += check.typeChecks;
        checkRoster(check.roster, offer, seed, check.turn);
        verify(offer.view.events, check.slots, seed + '/' + check.turn);
        requests++;
        if (n < 12) {
          const one = await search[0].decide(offer);
          if (rival) {
            rival.view.request.side.pokemon.reverse();
            rival.view.request.side.pokemon[0].item = 'choiceband';
            hiddenChecks++;
          }
          const three = await search[1].decide(offer);
          assert.deepEqual(three, one, 'Hidden data or thread scheduling affected the policy');
          assert(!one.fallback);
          assert(offer.legal.includes(one.action));
          if (offer.legal.length > 1) {
            assert(one.nodes > 0 && one.simulations === 144);
            assert.equal(one.alternatives[0].action, one.action);
            if (reasoning) verifyReasoning(one, offer);
            if (guided) {
              const g = one.guided;
              assert.equal(Boolean(g.uncertainty), uncertainty);
              assert.equal(g.calibrated, false);
              assert(Number.isInteger(g.observations) && g.observations >= 0);
              assert.equal(typeof one.plan.pivotal, 'boolean');
              assert(!one.reasoning && !one.pairedLines && !one.informationSets);
              assert.deepEqual(Object.keys(g.prior).sort(), ['move','other','switch','tera']);
              const p = Object.values(g.prior);
              assert(p.every(x=>x >= 0 && x <= 1 + 1e-6));
              assert(Math.abs(p.reduce((a,b)=>a+b,0) - 1) < 1e-6);
            }
          }
        }
      }
      turn = game.next(turn.value.map(() => record.inputs[i++][1]));
    }
    assert.equal(turn.value.winner, record.winner);
  }
  if (reasoning) {
    assert(estimated > 0 && projected > 0);
    console.log({ estimated, projected, insufficient });
  }
  assert(hiddenChecks > 0);
  assert(typeChecks > 0);
  console.log({ format, games: count, requests, typeChecks, boostChecks, hiddenChecks });
  if (dir && process.argv.includes('--save')) {
    const result = { format, revision: REVISION, seed: summary.seed, ...(otherSeat && { player: 'B' }), games: count, requests, typeChecks, boostChecks, hiddenChecks };
    const file = otherSeat ? 'native-reference.json' : 'native.json';
    const report = guided ? {...result, guided:true, ...(uncertainty && {uncertainty:true})} : reasoning ? {...result, estimated, projected, insufficient} : result;
    writeFileSync(join(dir, uncertainty ? 'uncertainty-' + file : guided ? 'guided-' + file : reasoning ? 'reasoning-' + file : file), JSON.stringify(report, null, 2) + '\n');
  }
} finally {
  for (const bot of [checker, ...search]) bot.stop();
}
