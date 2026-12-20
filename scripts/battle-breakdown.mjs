// Descriptive, post-game metrics only. Never called from player code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pairedStats } = require('../dist/src/statistics.js');
const { sampleBase, teamSamples, sampleID } = require('../dist/src/sample-teams.js');
const { testFixture } = require('../dist/src/formats.js');

const dir = process.argv[2];
const read = name => readFileSync(join(dir, name));
const run = JSON.parse(read('summary.json'));
assert.equal(run.format, 'gen9ou');
const sample = run.pool === 'pokerus-teams';
if (sample) assert.equal(run.samples, sampleID);
const rows = read('pairs.jsonl').toString().trim().split('\n').map(line => JSON.parse(line));
assert.equal(rows.length, run.pairs);
const profile = () => ({ games:0, used:0, never:0, turns:[], firstFive:0, lastMember:0,
  faintedOnTurn:0, knockedOutOther:0, doubleKnockout:0, faintedBeforeMove:0 });
const profiles = [profile(),profile()];
const groups = new Map();
for (const [idx, row] of rows.entries()) {
  assert.equal(row.seed, run.seed + idx);
  assert.equal(row.games.length, 2);
  for (const leg of [0,1]) {
    const log = JSON.parse(gunzipSync(read(row.seed + '-' + (1+leg) + '.json.gz')));
    assert.equal(log.revision, run.revision);
    assert.equal(log.seed, row.seed);
    assert.equal(log.format, run.format);
    const us = leg ? 'p2' : 'p1';
    assert.equal(log.players[us], run.playerA.name);
    assert.equal(log.players[leg?'p1':'p2'], run.playerB.name);
    assert.equal(row.games[leg].score, log.winner === 'tie' ? .5 : Number(log.winner === us));
    if (sample) assert.deepEqual(log.fixture, testFixture(row.seed,run.pool));
    const chosen = [undefined,undefined];
    const down = [0,0];
    let turn = 0;
    for (const line of log.events) {
      const [, kind, who, other] = line.split('|');
      if (kind === 'turn') turn = Number(who);
      const side = who?.slice(0,2);
      if (!['p1','p2'].includes(side)) continue;
      const k = side === us ? 0 : 1;
      if (kind === '-terastallize') {
        assert.equal(chosen[k], undefined);
        chosen[k] = { turn, id:who, last:down[k]===5, acted:false, fainted:false, ko:false };
      }
      if (kind === 'move' && chosen[k]?.turn === turn && chosen[k].id === who) chosen[k].acted = true;
      if (kind === 'faint') {
        down[k]++;
        if (chosen[k]?.turn === turn && chosen[k].id === who) chosen[k].fainted = true;
        if (chosen[1-k]?.turn === turn) chosen[1-k].ko = true;
      }
      if (kind === '-heal' && other && line.includes('Revival Blessing')) down[k]--;
    }
    for (const [k,t] of chosen.entries()) {
      const p = profiles[k];
      p.games++;
      if (!t) { p.never++; continue; }
      p.used++;
      p.turns.push(t.turn);
      p.firstFive += Number(t.turn <= 5);
      p.lastMember += Number(t.last);
      p.faintedOnTurn += Number(t.fainted);
      p.knockedOutOther += Number(t.ko);
      p.doubleKnockout += Number(t.ko && t.fainted);
      p.faintedBeforeMove += Number(!t.acted && t.fainted);
    }
    if (sample && leg === 0) {
      const { name } = teamSamples[log.fixture[0]-sampleBase];
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row.games.map(game => game.score));
    }
  }
}
function finish({turns,...counts}) {
  const sorted = turns.sort((a,b) => a-b);
  return { ...counts, medianTurn: sorted[Math.floor((sorted.length-1)/2)] ?? null };
}
const scores = pairs => pairs.reduce((n, p) => n + p, 0);
const detail = [...groups.entries()].map(([name, pairs]) => ({
  name, pairs: pairs.length, withSample:scores(pairs.map(p => p[0])),
  againstSample:scores(pairs.map(p => p[1])), ...pairedStats(pairs),
}));
const report = {playerA:run.playerA.name,playerB:run.playerB.name, seed:run.seed,
  note: 'Turn co-occurrence is descriptive. It cannot identify avoidable losses or causal effects.',
  teraA:finish(profiles[0]), teraB:finish(profiles[1]),
  ...(sample && { evidence:'No Pokerus player or policy ran. Only the published teams were used.',
    samples:sampleID, groups:detail })};
console.log(JSON.stringify(report,null,2));
