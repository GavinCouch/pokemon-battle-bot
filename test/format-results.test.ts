import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { REVISION, FORMAT } from '../src/data';
import { FORMATS, rules, OU_SELECTION, ouTeam, testFixture, TRAIN_TEAMS } from '../src/formats';
import { pairedStats } from '../src/statistics';
import { Teams } from '#showdown';

const root = join(__dirname, '../../benchmarks/stage-6');
const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'));
type Row = { seed: number; home: number; away: number; scores: [number, number]; style: string };
type Round = { rows: Row[]; ranks: { index: number; score: number; byStyle: Record<string, number> }[] };
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

test('every additional format has a checked format-specific baseline', () => {
  for (const format of FORMATS.filter(x => x !== FORMAT)) {
    const row = read('formats/' + format + '/summary.json');
    const { gen, mod, gameType } = rules(format);
    assert.deepEqual([row.format, row.gen, row.mod, row.gameType], [format, gen, mod, gameType]);
    assert.equal(row.playerA.name, 'tactical');
    assert.equal(row.playerB.name, 'damage');
    assert.equal(row.playerA.fallbacks + row.playerB.fallbacks, 0);
    assert.equal(row.pairs, 1000);
    assert.equal(row.games, row.verifiedReplays);
    assert.equal(row.revision, REVISION);
    assert(format === 'gen9championsou' ? (row.checkedAt === null || Number.isFinite(Date.parse(row.checkedAt))) :
      Number.isFinite(Date.parse(row.checkedAt)));
    assert(row.score95[0] > .5);
  }
});

function verifyRound(round: Round, candidates: number[], opponents: number) {
  assert.deepEqual(round.ranks.map(r => r.index).sort((a, b) => a - b), [...candidates].sort((a, b) => a - b));
  assert.equal(round.rows.length, candidates.length * opponents);
  const pool = new Set(round.rows.map(row => row.away));
  assert.equal(pool.size, opponents);
  assert([...pool].every(id => id >= 128 && id < 448));
  for (const [i, entry] of round.ranks.entries()) {
    const rows = round.rows.filter(row => row.home === entry.index);
    assert.equal(rows.length, opponents);
    assert.deepEqual(new Set(rows.map(row => row.away)), pool);
    assert.equal(mean(rows.flatMap(row => row.scores)), entry.score);
    for (const style of ['offensive', 'balanced', 'defensive']) {
      const scores = rows.filter(row => row.style === style).flatMap(row => row.scores);
      assert.equal(scores.length, opponents * 2 / 3);
      assert.equal(mean(scores), entry.byStyle[style]);
    }
    if (i) assert(entry.score <= round.ranks[i - 1].score);
  }
  return pool;
}

test('recompute the OU lineup trial and its gain on fresh teams', () => {
  const cup = read('ou/ou-cup.json');
  assert.equal(cup.revision, REVISION);
  const first = verifyRound(cup.qualifiers, Array.from({ length: 128 }, (_, i) => i), 15);
  const top = (cup.qualifiers as Round).ranks.slice(0, 12).map(r => r.index);
  const last = verifyRound(cup.finals, top, 108);
  assert([...last].every(n => !first.has(n)));
  assert.equal(cup.verifiedReplays, 2 * (cup.qualifiers.rows.length + cup.finals.rows.length));
  assert.equal(cup.champion, cup.finals.ranks[0].index);
  assert.equal(OU_SELECTION, cup.champion);
  assert.equal(ouTeam(OU_SELECTION), Teams.pack(cup.team));

  const trial = read('ou/ou-team-test.json');
  assert.equal(trial.revision, cup.revision);
  assert.equal(trial.selectionSeed, cup.seed);
  assert.equal(trial.home, cup.champion);
  const rows: (Row & { compare: number })[] = trial.rows;
  const control = new Set(Array.from({ length: 1000 }, (_, i) => testFixture(8192000 + i)).flat());
  const used = new Set<number>();
  assert.equal(rows.length, 1000);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.seed, trial.seed + i);
    assert.equal(row.home, OU_SELECTION);
    for (const team of [row.away, row.compare]) {
      assert(team >= TRAIN_TEAMS && team < TRAIN_TEAMS + 4096 && !used.has(team) && !control.has(team));
      used.add(team);
    }
  }
  const delta = pairedStats(rows.map(({ scores: [a, b] }) => [a, 1 - b]));
  assert.equal(delta.games, trial.verifiedReplays);
  assert.equal(mean(rows.map(r => r.scores[0])), trial.selected);
  assert.equal(mean(rows.map(r => r.scores[1])), trial.baseline);
  assert.equal(delta.margin, trial.change);
  assert.deepEqual(delta.margin95, trial.change95);
});

test('OU lead validation uses reserved teams and the fitted weights', () => {
  const fit = read('ou/ou-fit-32k.json');
  const experiment = read('ou/ou-compare.json');
  assert.equal(experiment.trainingSeed, fit.seed);
  assert.deepEqual(experiment.weights, fit.weights);
  const rows: Row[] = experiment.rows;
  for (const row of rows) {
    assert([row.home, row.away].every(index => index >= 448 && index < TRAIN_TEAMS));
    assert.notEqual(row.home, row.away);
  }
  assert.equal(2 * rows.length, experiment.verifiedReplays);
  assert.deepEqual(pairedStats(rows.map(r => r.scores)), experiment.stats);
});
