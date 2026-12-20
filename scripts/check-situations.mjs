// Targeted observations from real local games, reconstructed independently.
// The checker receives only the private channel of the player being tested.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import battle from '../dist/src/battle.js';
import players from '../dist/src/competitor.js';
import data from '../dist/src/data.js';

const target = process.env.CARGO_TARGET_DIR || 'engine/target';
const bot = players.pipePlayer([join(target, 'release/sample_check')], 1000);
async function positions(id, side, stage = 4) {
  const file = join('benchmarks/stage-' + stage + '/examples', id + '.json.gz');
  const log = JSON.parse(gunzipSync(readFileSync(file)));
  battle.replay(log);
  await bot.start({ side, format: data.FORMAT, seed: battle.stream(log.seed, side + '-bot') });
  const g = battle.match(log.seed, log.players, log.format);
  const records = [];
  let i = 0, it = g.next();
  while (!it.done) {
    const offer = it.value.find(x => x.side === side);
    if (offer) {
      const check = await bot.decide(offer);
      assert.deepEqual(check.missing, [], 'Missing action in ' + id + ' turn ' + check.turn);
      assert.deepEqual(check.extra, [], 'Extra action in ' + id + ' turn ' + check.turn);
      records.push({ ...check, forced: !!offer.view.request.forceSwitch });
    }
    it = g.next(it.value.map(() => log.inputs[i++][1]));
  }
  return (turn, forced = false) => {
    const rec = records.find(x => x.turn === turn && x.forced === forced);
    assert(rec, 'Missing position ' + id + ' turn ' + turn);
    return rec.slots;
  };
}

try {
  const wish = await positions('420171007-1', 'p1');
  assert.equal(wish(6)[1].wishDue, 6);
  assert.equal(wish(6)[1].wisher, 'Dachsbun');
  assert.equal(wish(7)[1].wishDue, null);
  const heal = await positions('420171138-1', 'p1');
  assert(heal(32, true)[0].healingWish);
  assert(!heal(33)[0].healingWish);
  const revive = await positions('420171009-1', 'p1');
  assert(revive(3, true)[0].reviving);
  assert(!revive(4)[0].reviving);
  const future = await positions('420171592-2', 'p2');
  assert.equal(future(7)[0].foreseen, 8);
  assert.equal(future(8)[0].foreseen, 8);
  assert.equal(future(9)[0].foreseen, null);
  const pivot = await positions('420171360-1', 'p1');
  assert(pivot(28)[1].flying);
  assert(pivot(28, true)[1].roost);
  assert(!pivot(28, true)[1].flying);
  assert(pivot(29)[1].flying);
  // The checker itself rejects defensive type mismatches, including
  // the original regression against Tera Steel at turn 37.
  const tera = await positions('420083004-1', 'p1');
  assert(tera(37));
  // On this recorded turn Ditto has copied Terapagos-Terastal.
  // It keeps its HP and cannot choose Tera until it switches out.
  for (const side of ['p1', 'p2']) {
    const copy = await positions('52104624-1', side, 5);
    const k = Number(side === 'p2');
    const ditto = copy(16)[k], target = copy(16)[1 - k];
    assert.equal(ditto.transformed, 'Terapagos-Terastal');
    assert.deepEqual(ditto.originalMoves, ['Transform']);
    assert.deepEqual(ditto.stats.slice(1), target.stats.slice(1));
    assert.equal(ditto.stats[0], ditto.baseStats[0]);
    assert.notDeepEqual(ditto.stats, ditto.baseStats);
    if (k === 1) assert.deepEqual(ditto.moves, target.moves);
    assert.equal(copy(17)[k].transformed, null);
  }
  // The simulator starts indexing at Attack. Move ordering includes HP in
  // front. Check both representations on all five stats, from both seats.
  for (const side of ['p1', 'p2']) {
    const k = Number(side === 'p2');
    for (const [stat, [id, owner, turn, boosted]] of [
      ['52106013-1', 0, 6, true],  // Iron Thorns
      ['52106203-1', 0, 7, false], // Gouging Fire
      ['52106038-1', 1, 15, false], // Walking Wake
      ['52106269-1', 0, 3, false], // Scream Tail
      ['52106183-1', 1, 17, true], // Iron Boulder
    ].entries()) {
      const slots = await positions(id, side, 5);
      const p = slots(turn)[k ^ owner];
      assert.equal(p.paradox, stat, id);
      assert.equal(p.booster, boosted, id);
      for (const [i, n] of p.stats.entries()) {
        const factor = i === stat + 1 ? stat === 4 ? 1.5 : 5325 / 4096 : 1;
        assert.equal(p.abilityStats[i], n * factor, id);
      }
      if (id === '52106038-1') assert.equal(slots(16)[k ^ owner].paradox, null);
      if (id === '52106183-1') {
        const bird = slots(turn)[k];
        assert(p.stats[5] < bird.stats[5] && p.abilityStats[5] > bird.abilityStats[5]);
      }
    }
    const lucha = await positions('52106053-1', side, 5);
    assert(!lucha(14)[1 - k].unburden);
    assert(lucha(15)[1 - k].unburden);
    assert(!lucha(33)[1 - k].unburden);
  }
  console.log('Verified delayed effects, replacements, Roost, Tera, Transform, Paradox boosts and Unburden across 13 saved games');
} finally {
  bot.stop();
}
