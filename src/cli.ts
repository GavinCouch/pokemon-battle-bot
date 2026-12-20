import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { play, replay, type Players, type Replay } from './battle';
import { rules } from './formats';
import { checkData, checkUpstream, FORMAT, REVISION } from './data';

function verifyFile(path: string): Replay {
  const raw = readFileSync(path);
  const log: Replay = JSON.parse((path.endsWith('.gz') ? gunzipSync(raw) : raw).toString());
  replay(log);
  return log;
}

async function currentRevision(): Promise<string> {
  const latest = await checkUpstream();
  assert.equal(REVISION, latest, 'New Showdown revision available. Review it before labeling a run current.');
  return new Date().toISOString();
}

async function batch(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      format: { type: 'string', default: FORMAT },
      games: { type: 'string', default: '2' },
      seed: { type: 'string', default: '1' },
      out: { type: 'string' },
      current: { type: 'boolean', default: false },
    },
  });
  const selected = rules(values.format);
  const games = Number(values.games);
  const seed = Number(values.seed);
  assert(Number.isSafeInteger(games) && games > 0 && games % 2 === 0,
    '--games must be a positive even count to swap sides');
  assert(Number.isSafeInteger(seed) && seed >= 0 && Number.isSafeInteger(seed + games / 2),
    '--seed must start a safe nonnegative integer range');

  const checkedAt = values.current ? await currentRevision() : null;
  const dir = values.out ?? join('runs', new Date().toISOString().replaceAll(':', '-'));
  mkdirSync(dirname(dir), { recursive: true });
  mkdirSync(dir); // Never overwrite an earlier experiment.
  const stats = {
    ...selected, revision: REVISION, checkedAt, firstSeed: seed, pairs: games / 2,
    completed: 0, verifiedReplays: 0, wins: { damage: 0, random: 0 }, ties: 0,
    turns: 0, longestBattle: 0, acceptedActions: 0, forcedSwitches: 0, waits: 0,
    unavailableChoices: 0, criticalHits: 0,
  };
  for (let index = 0; index < games; index++) {
    const matchup = seed + Math.floor(index / 2);
    const players: Players<'random' | 'damage'> = index % 2 === 0 ?
      { p1: 'damage', p2: 'random' } : { p1: 'random', p2: 'damage' };
    try {
      const log = play(matchup, players, undefined, selected.format);
      const path = join(dir, `match-${String(index + 1).padStart(4, '0')}.json`);
      writeFileSync(path, JSON.stringify(log) + '\n', { flag: 'wx' });
      stats.completed++;
      verifyFile(path);
      stats.verifiedReplays++;
      if (log.winner === 'tie') stats.ties++;
      else stats.wins[players[log.winner]]++;
      stats.turns += log.turns;
      stats.longestBattle = Math.max(stats.longestBattle, log.turns);
      stats.acceptedActions += log.inputs.length - log.unavailable;
      stats.forcedSwitches += log.forcedSwitches;
      stats.waits += log.waits;
      stats.unavailableChoices += log.unavailable;
      stats.criticalHits += log.events.filter(line => line.startsWith('|-crit|')).length;
    } catch (error) {
      throw new Error(`Match ${index + 1}, seed ${matchup}, p1 ${players.p1}: ${error}`);
    }
    if (stats.completed % 100 === 0) console.error(`Played and reproduced ${stats.completed}/${games}`);
  }
  const report = JSON.stringify(stats, null, 2);
  writeFileSync(join(dir, 'summary.json'), report + '\n', { flag: 'wx' });
  console.log(report);
  console.error(`Saved recordings in ${dir}`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  checkData();
  if (command === 'run') return batch(args);
  if (command === 'replay' && args.length === 1) {
    const log = verifyFile(args[0]);
    console.log(`Verified ${log.format} seed ${log.seed}, ${log.turns} turns, result: ${log.winner}`);
    return;
  }
  if (command === 'check-data' && !args.length) {
    console.log(`${FORMAT} is current at ${REVISION} (checked ${await currentRevision()})`);
    return;
  }
  throw new Error('Expected run [--games N --seed N --out DIR --current], replay FILE, or check-data');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
