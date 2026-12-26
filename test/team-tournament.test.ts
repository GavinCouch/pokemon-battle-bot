import assert from 'node:assert/strict';
import test from 'node:test';
import { stream } from '../src/battle';
import { competitor, type Competitor, type Game, type Settings } from '../src/competitor';
import { ouTeam } from '../src/formats';
import { REVISION } from '../src/data';

const { scoreCandidate } = require('../../learning/team_tournament.cjs');
const cfg = { cand: ouTeam(0), gauntlet: [ouTeam(1)], cmd: ['fixture'], seed: 4201, budgetMs: 50 };

test('lineup matches seal private channels and swap teams on the same seeds with replay parity', async () => {
  const starts: Game[] = [];
  const teams: string[][] = [];
  let verifiedOpponentHealth = 0;
  let stopped = 0;
  const card = await scoreCandidate(cfg, (settings: Settings): Competitor => {
    assert.deepEqual(settings, { name: 'search', command: cfg.cmd, budgetMs: cfg.budgetMs });
    const bot = competitor({ name: 'damage', budgetMs: cfg.budgetMs });
    return {
      start(game) { starts.push(game); return bot.start(game); },
      decide(offer) {
        const { side, view } = offer;
        assert.equal(view.request.side.id, side);
        if (view.request.teamPreview) teams.push(view.request.side.pokemon.map(p => p.details));
        for (const line of view.events) {
          assert(!line.startsWith('|split|'));
          const [, kind, who, , condition] = line.split('|');
          if (kind !== 'switch' || who.startsWith(side)) continue;
          assert.match(condition, /^\d+\/100\b/);
          verifiedOpponentHealth++;
        }
        return bot.decide(offer);
      },
      stop() { stopped++; bot.stop(); },
    };
  });
  assert(verifiedOpponentHealth > 0);
  assert.equal(stopped, 4);
  assert.deepEqual(starts, [0, 1].flatMap(() => ['p1', 'p2'].map(side =>
    ({ format: 'gen9ou', side, seed: stream(cfg.seed, side + '-bot') }))));
  assert.equal(teams.length, 4);
  assert.notDeepEqual(teams[0], teams[1]);
  assert.deepEqual(teams[0], teams[3]);
  assert.deepEqual(teams[1], teams[2]);
  assert.equal(card.revision, REVISION);
  assert.equal(card.verifiedReplays, 2);
  assert.equal(card.games, 2);
  assert.equal(card.scores.length, 1);
  assert.equal(card.score, (card.scores[0][0] + card.scores[0][1]) / 2);
});

test('lineup tournament aborts on cuts, invalid orders or fallback instead of scoring a draw', async () => {
  let stopped = 0;
  const makeBot = (mode: string) => (): Competitor => ({
    start() {},
    decide({ legal }) {
      return { action: mode === 'invalid' ? 'move 99' : legal[0], fallback: mode === 'fallback' };
    },
    stop() { stopped++; },
  });
  await assert.rejects(scoreCandidate(cfg, makeBot('cut'), 2), /Unfinished lineup game/);
  await assert.rejects(scoreCandidate(cfg, makeBot('invalid')), /Invalid lineup choice/);
  await assert.rejects(scoreCandidate(cfg, makeBot('fallback')), /Fallback choice/);
  assert.equal(stopped, 6);
});

test('lineup tournament rejects empty and invalid packed gauntlets before starting players', async () => {
  const noPlayer = () => assert.fail('Invalid input started a player');
  await assert.rejects(scoreCandidate({ ...cfg, gauntlet: [] }, noPlayer), /Empty gauntlet/);
  await assert.rejects(scoreCandidate({ ...cfg, gauntlet: [cfg.cand.split(']')[0]] }, noPlayer),
    /Expected six OU members/);
});
