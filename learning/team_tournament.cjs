// Fixed-player lineup development. This runner accepts packed teams, unlike
// the indexed fixtures used by the release benchmark. Never credit these
// games as training or use their scores to promote an engine.
'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Battle, Teams } = require('#showdown');
const { PlayerChannels, stream } = require('../dist/src/battle.js');
const { competitor } = require('../dist/src/competitor.js');
const { validateOU } = require('../dist/src/formats.js');
const { legalChoices } = require('../dist/src/players.js');
const { REVISION } = require('../dist/src/data.js');

const format = 'gen9ou';
const sides = ['p1', 'p2'];

async function game(seed, teams, bots, recorded, limit) {
  const channels = new PlayerChannels();
  const player = name => ({ name, seed: stream(seed, name + '-team'), team: teams[name] });
  const battle = new Battle({
    formatid: format, seed: stream(seed, 'battle'), send: channels.receive,
    p1: player('p1'), p2: player('p2'),
  });
  const inputs = [];
  try {
    battle.sendUpdates();
    while (!battle.ended) {
      assert(channels.pending.size, 'Battle stalled without a pending request');
      const pending = [...channels.pending];
      channels.pending.clear();
      assert(inputs.length + pending.length <= limit, 'Unfinished lineup game at decision limit');
      const options = pending.map(([, request]) => legalChoices(request));
      // Seal both views before submitting either order. Private split messages
      // go only to their recipient; neither worker receives a simulator seed.
      const decisions = await Promise.all(pending.map(([side, request], i) => {
        if (recorded) {
          const input = recorded[inputs.length + i];
          assert(input && input[0] === side, 'Replay request mismatch');
          return { action: input[1] };
        }
        return bots[side].decide({
          side, legal: options[i].slice(),
          view: { request: structuredClone(request), events: channels.events[side].slice() },
        });
      }));
      for (const [i, [side]] of pending.entries()) {
        const { action, fallback } = decisions[i];
        assert(!fallback, 'Fallback choice in lineup evaluation');
        assert(options[i].includes(action), 'Invalid lineup choice');
        inputs.push([side, action]);
        const before = channels.unavailable;
        if (!battle.choose(side, action)) {
          // A previously hidden trap may reissue a narrower switch request.
          const correction = channels.pending.get(side);
          assert(channels.unavailable === before + 1 && correction &&
            !legalChoices(correction).includes(action), 'Unresolved choice rejection');
        }
      }
      battle.sendUpdates();
    }
    assert.equal(channels.pending.size, 0, 'Unresolved requests after battle');
    assert(['p1', 'p2', ''].includes(battle.winner), 'Missing lineup result');
    return { winner: battle.winner, inputs, events: channels.events, turns: battle.turn,
      unavailable: channels.unavailable };
  } finally {
    battle.destroy();
  }
}

async function scoreCandidate({ cand, gauntlet, cmd, budgetMs, seed }, makeBot = competitor, limit = 20000) {
  assert(Array.isArray(cmd) && cmd.length && cmd.every(x => typeof x === 'string'), 'Invalid player command');
  assert(Number.isSafeInteger(budgetMs) && budgetMs > 0, 'Invalid budget');
  assert(Array.isArray(gauntlet) && gauntlet.length, 'Empty gauntlet');
  assert(Number.isSafeInteger(seed) && seed >= 0 && Number.isSafeInteger(seed + gauntlet.length), 'Invalid seed');
  const check = packed => validateOU(Teams.unpack(packed));
  const candidate = check(cand);
  const opponents = gauntlet.map(check);
  const scores = [];
  let unavailable = 0;
  for (const [i, other] of opponents.entries()) {
    const matchup = seed + i;
    const pair = [];
    for (const seat of sides) {
      const teams = seat === 'p1' ? { p1: candidate, p2: other } : { p1: other, p2: candidate };
      const bots = {};
      try {
        for (const side of sides) {
          bots[side] = makeBot({ name: 'search', command: cmd, budgetMs });
          await bots[side].start({ side, format, seed: stream(matchup, side + '-bot') });
        }
        const log = await game(matchup, teams, bots, null, limit);
        // Replay checks orders, terminal result, every visible channel and the
        // public transcript. Neither bots nor the scorecard see private logs.
        assert.deepEqual(await game(matchup, teams, null, log.inputs, limit), log, 'Lineup replay diverged');
        pair.push(log.winner ? Number(log.winner === seat) : 0.5);
        unavailable += log.unavailable;
      } finally {
        for (const bot of Object.values(bots)) bot.stop();
      }
    }
    scores.push(pair);
  }
  const games = 2 * scores.length;
  return { revision: REVISION, games, verifiedReplays: games, unavailable, scores,
    score: scores.flat().reduce((a, b) => a + b, 0) / games };
}

module.exports = { scoreCandidate };
if (require.main === module) {
  scoreCandidate(JSON.parse(readFileSync(0, 'utf8'))).then(result => {
    process.stdout.write(JSON.stringify(result));
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
