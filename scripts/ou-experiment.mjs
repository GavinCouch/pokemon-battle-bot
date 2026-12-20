// Selection and team strength are different experiments. All battle
// decisions use the same tactical policy after the initial lead choice.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import showdown from '#showdown';
import battle from '../dist/src/battle.js';
import formats from '../dist/src/formats.js';
import tactics from '../dist/src/tactics/rank.js';
import view from '../dist/src/tactics/view.js';
import lead from '../dist/src/tactics/lead.js';
import data from '../dist/src/data.js';
import stats from '../dist/src/statistics.js';

const format = 'gen9ou';
const { TRAIN_TEAMS, ouTeam } = formats;
const TEAM_TRIAL_END = 4096;
const sum = items => items.reduce((a, b) => a + b, 0);
const average = items => sum(items) / items.length;

function choose(offer, fitted) {
  if (!fitted || !offer.view.request.teamPreview) return tactics.tactical(offer, format).action;
  const board = view.observe(offer.view, format);
  const rows = offer.legal.map(action => {
    const mon = board.us[Number(action.split(' ')[1]) - 1];
    const x = lead.leadFeatures(board, mon);
    assert.equal(x.length, fitted.length);
    const value = sum(x.map((n, i) => n * fitted[i]));
    assert(Number.isFinite(value));
    return { action, value };
  });
  return rows.sort((a, b) => b.value - a.value)[0].action;
}

function game(seed, fixture, side, weights) {
  const g = battle.match(seed, { p1: 'tactical', p2: 'tactical' }, format, fixture);
  let t = g.next();
  while (!t.done) t = g.next(t.value.map(offer => choose(offer, offer.side === side ? weights : null)));
  battle.replay(t.value);
  return t.value.winner === 'tie' ? .5 : Number(t.value.winner === side);
}

function run(job) {
  const { seed, home, away, compare, weights } = job;
  if (compare != null) {
    // Same opponent, orientation and starting rolls. Change only the team.
    const play = index => seed % 2 === 0 ? game(seed, [index, away], 'p1') : game(seed, [away, index], 'p2');
    return { ...job, scores: [play(home), play(compare)] };
  }
  if (weights) {
    const fixture = [home, away];
    return { seed, home, away, scores: [game(seed, fixture, 'p1', weights), game(seed, fixture, 'p2', weights)] };
  }
  return { ...job, scores: [game(seed, [home, away], 'p1'), game(seed, [away, home], 'p2')] };
}

if (!isMainThread) {
  for (const job of workerData) parentPort.postMessage(run(job));
} else {
  const { values: flags } = parseArgs({ options: {
    out: { type: 'string' }, weights: { type: 'string' }, selection: { type: 'string' },
    seed: { type: 'string', default: '7300000' }, threads: { type: 'string', default: '2' },
    pairs: { type: 'string', default: '1000' },
  } });
  const seed = Number(flags.seed), workers = Number(flags.threads), count = Number(flags.pairs);
  assert(flags.out && [seed, workers, count].every(x => Number.isSafeInteger(x) && x > 0));
  assert(workers <= 64 && !(flags.weights && flags.selection));
  const rng = new showdown.PRNG(battle.stream(seed, 'ou-experiment'));
  const result = { format, revision: data.REVISION, month: view.ou.month, seed, verifiedReplays: 0 };

  async function evaluate(jobs) {
    let finished = 0;
    const parts = Array.from({ length: Math.min(jobs.length, workers) }, () => []);
    jobs.forEach((job, i) => parts[i % parts.length].push(job));
    const outcomes = await Promise.all(parts.map(part => new Promise((resolve, reject) => {
      const rows = [];
      const worker = new Worker(new URL(import.meta.url), { workerData: part });
      worker.on('message', row => {
        rows.push(row);
        if (++finished % 200 === 0) console.error(finished, 'of', jobs.length, 'pairs completed');
      });
      worker.on('error', reject);
      worker.on('exit', code => code ? reject(Error('Worker exited ' + code)) : resolve(rows));
    })));
    assert.equal(finished, jobs.length);
    result.verifiedReplays += finished * 2;
    return outcomes.flat().sort((a, b) => a.seed - b.seed || a.home - b.home);
  }

  if (flags.weights) {
    const model = JSON.parse(readFileSync(flags.weights));
    assert(model.revision === data.REVISION && model.format === format && model.month === view.ou.month);
    // Validation only. Leave every test fixture unused during selection.
    const split = TRAIN_TEAMS * 7 / 8;
    const rows = await evaluate(Array.from({ length: count }, (_, i) => {
      const n = TRAIN_TEAMS - split;
      const a = rng.random(n);
      const b = (a + 1 + rng.random(n - 1)) % n;
      return { seed: seed + i, home: split + a, away: split + b, weights: model.weights };
    }));
    Object.assign(result, { task: 'lead', trainingSeed: model.seed, weights: model.weights,
      stats: stats.pairedStats(rows.map(r => r.scores)), rows });
  } else if (flags.selection) {
    const selection = JSON.parse(readFileSync(flags.selection));
    const home = selection.champion;
    assert(selection.revision === data.REVISION && selection.format === format && selection.task === 'tournament');
    assert(Number.isInteger(home) && home >= 0 && home < TRAIN_TEAMS && count <= TEAM_TRIAL_END / 2 - 1000);
    // Use the end of the initial 4,096-team block, reserving the
    // first 1,000 pairs for the main policy comparison.
    const rows = await evaluate(Array.from({ length: count }, (_, i) => ({
      seed: seed + i, home, away: TRAIN_TEAMS + TEAM_TRIAL_END - 2 * i - 1,
      compare: TRAIN_TEAMS + TEAM_TRIAL_END - 2 * i - 2,
    })));
    // Score A and the complement of score B. The bootstrap margin is the
    // actual paired gain in score from the selected lineup.
    const change = stats.pairedStats(rows.map(({ scores: [a, b] }) => [a, 1 - b]));
    Object.assign(result, { task: 'held-out team comparison', home, selectionSeed: selection.seed,
      selected: average(rows.map(r => r.scores[0])), baseline: average(rows.map(r => r.scores[1])),
      change: change.margin, change95: change.margin95, rows });
  } else {
    // Stratify by visible team composition in the training pool. The
    // three groups are relative to this pool of Battle Factory teams.
    const styles = ['offensive', 'balanced', 'defensive'];
    const opponents = [];
    for (let i = 128; i < 448; i++) {
      const members = showdown.Teams.unpack(ouTeam(i));
      const bulk = sum(members.map(set => {
        const s = showdown.Dex.species.get(set.species).baseStats;
        const ev = set.evs;
        const invested = ev.hp + (ev.def + ev.spd) / 2 - ev.spe;
        const sustain = set.moves.some(m => showdown.Dex.moves.get(m).heal) ? 25 : 0;
        return s.hp + (s.def + s.spd) / 2 - s.spe + invested / 12 + sustain;
      }));
      assert(Number.isFinite(bulk));
      opponents.push({ index: i, bulk });
    }
    opponents.sort((a, b) => a.bulk - b.bulk || a.index - b.index);
    const pools = styles.map((_, group) => {
      const start = Math.floor(group * opponents.length / 3);
      const end = Math.floor((group + 1) * opponents.length / 3);
      const pool = opponents.slice(start, end);
      rng.shuffle(pool);
      return pool.map(p => p.index);
    });
    async function round(candidates, start, length) {
      const jobs = [];
      for (const home of candidates) {
        pools.forEach((pool, j) => {
          for (let k = start; k < start + length; k++) {
            jobs.push({ seed: seed + 3 * k + j, home, away: pool[k], style: styles[j] });
          }
        });
      }
      const rows = await evaluate(jobs);
      const ranks = candidates.map(index => {
        const games = rows.filter(r => r.home === index);
        const byStyle = Object.fromEntries(styles.map(style =>
          [style, average(games.filter(r => r.style === style).flatMap(r => r.scores))]));
        return { index, score: average(games.flatMap(r => r.scores)), byStyle };
      });
      ranks.sort((a, b) => b.score - a.score || a.index - b.index);
      return { ranks, rows };
    }
    const qualifiers = await round(Array.from({ length: 128 }, (_, i) => i), 0, 5);
    const finals = await round(qualifiers.ranks.slice(0, 12).map(r => r.index), 5, 36);
    const champion = finals.ranks[0].index;
    Object.assign(result, { task: 'tournament', champion, team: showdown.Teams.unpack(ouTeam(champion)),
      qualifiers, finals });
  }
  writeFileSync(flags.out, JSON.stringify(result) + '\n', { flag: 'wx' });
  const { rows, team, qualifiers, finals, ...summary } = result;
  console.log(JSON.stringify({ ...summary, finalists: finals?.ranks }, null, 2));
}
