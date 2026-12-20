// A matched intervention. Select fixtures with Illusion in the *opposing*
// team. Only the referee knows why a seed qualifies. Run each game twice
// with the same seat, rolls, opponent and work, toggling only --illusion.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { FORMAT, REVISION } = require('../dist/src/data.js');
const { match, stream, replay } = require('../dist/src/battle.js');
const { pipePlayer } = require('../dist/src/competitor.js');
const { checkpoint } = require('../dist/src/models.js');
const { pairedStats } = require('../dist/src/statistics.js');
const { Teams, toID } = require('#showdown');
const independent = process.argv.includes('--independent');
const [out, count = '1000', first = '80310000', binary] = process.argv.slice(2).filter(a => a !== '--independent');
assert(out && Number.isSafeInteger(+count) && +count > 0 && Number.isSafeInteger(+first));
mkdirSync(out);
const nodes = 1024, worlds = 8;
const cmd = [binary || join(process.env.CARGO_TARGET_DIR || 'engine/target', 'release/hybrid'),
  '--policy', checkpoint('policy'), '--value', checkpoint('value'),
  '--nodes', String(nodes), '--worlds', String(worlds), ...(independent ? [] : ['--stratified'])];
const players = [pipePlayer(cmd, 1000), pipePlayer(cmd, 1000), pipePlayer([...cmd, '--illusion'], 1000)];
const rows = [];
async function play(seed, seat, useDetector) {
  const index = useDetector ? 2 : 1;
  const bots = { p1: players[0], p2: players[0], [seat]: players[index] };
  const labels = { p1: 'guided', p2: 'guided', [seat]: useDetector ? 'detector' : 'control' };
  const it = match(seed, labels);
  for (const side of ['p1', 'p2']) {
    await bots[side].start({ format: FORMAT, side, seed: stream(seed, side + '-bot') });
  }
  let turn = it.next(), alerts = 0, checked = 0;
  while (!turn.done) {
    const orders = [];
    for (const offer of turn.value) {
      const response = await bots[offer.side].decide(offer);
      const context = `seed ${seed} ${offer.side} as ${labels[offer.side]} after ${offer.view.events.at(-1)}`;
      assert(!response.fallback && offer.legal.includes(response.action), context + ' ' + (response.reason || ''));
      if (offer.legal.length > 1) assert.equal(response.simulations, nodes, context);
      orders.push(response);
    }
    // Check identities only after both players have committed.
    for (const response of orders) {
      if (!response.inferredSpecies) continue;
      assert(useDetector);
      alerts++;
      const rival = turn.value.find(o => o.side !== seat);
      if (rival?.view.request.active) {
        const actual = rival.view.request.side.pokemon[0].details.split(',')[0];
        assert.equal(toID(response.inferredSpecies), toID(actual), 'Wrong form at seed ' + seed);
        checked++;
      }
    }
    turn = it.next(orders.map(o => o.action));
  }
  const log = turn.value;
  replay(log);
  writeFileSync(join(out, seed + '-' + index + '.json.gz'), gzipSync(JSON.stringify(log)));
  const score = log.winner === 'tie' ? .5 : Number(log.winner === seat);
  return { score, alerts, checked, inputs: log.inputs };
}

let seed = +first;
try {
  while (rows.length < +count) {
    const seat = rows.length % 2 ? 'p2' : 'p1';
    const foe = seat === 'p1' ? 'p2' : 'p1';
    const team = Teams.generate(FORMAT, { seed: stream(seed, foe + '-team') });
    if (team.some(set => toID(set.ability) === 'illusion')) {
      const control = await play(seed, seat, false);
      const trial = await play(seed, seat, true);
      const changed = JSON.stringify(control.inputs) !== JSON.stringify(trial.inputs);
      const row = { seed, seat, control: control.score, trial: trial.score,
        changed, alerts: trial.alerts, checked: trial.checked };
      rows.push(row);
      appendFileSync(join(out, 'outcomes.jsonl'), JSON.stringify(row) + '\n');
      if (rows.length % 50 === 0) console.log('Verified', rows.length, 'pairs through', seed);
    }
    seed++;
  }
} finally {
  for (const p of players) p.stop();
}
// The mean paired margin on [trial, 1 - control] is trial - control.
const paired = pairedStats(rows.map(r => [r.trial, 1 - r.control]));
const sum = key => rows.reduce((n, r) => n + Number(r[key]), 0);
const report = { format: FORMAT, revision: REVISION, nodes, worlds, stratified: !independent, first: +first, examined: seed - first,
  pairs: rows.length, verifiedReplays: 2 * rows.length, changedGames: sum('changed'),
  inferred: sum('alerts'), checked: sum('checked'), control: sum('control') / rows.length,
  trial: sum('trial') / rows.length, delta: paired.margin, delta95: paired.margin95,
  improved: paired.aheadPairs, worsened: paired.behindPairs, unchangedScore: paired.evenPairs };
writeFileSync(join(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
console.log(report);
