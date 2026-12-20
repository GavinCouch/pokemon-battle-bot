import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { Dex, Teams } from '#showdown';

export const FORMAT = 'gen9randombattle';

const manifest = findPackageJSON('./', __filename);
assert(manifest, 'Cannot find project package.json');
const root = dirname(manifest);
const pin = require(manifest).showdown;
export const REVISION: string = pin.revision;

/** Check the installed simulator offline before starting a batch or replay. */
export function checkData(): void {
  const installed = require(join(root, '.showdown/pin.json'));
  assert.deepEqual(installed, pin, 'Installed Showdown data differs from package.json. Run npm ci.');

  const format = Dex.formats.get(FORMAT);
  assert(format.exists && format.id === FORMAT && format.mod === 'gen9' &&
    format.team === 'random' && format.gameType === 'singles', 'Expected Gen 9 Random Battle singles');
  const dex = Dex.forFormat(format);
  assert.equal(dex.gen, 9, 'Expected Gen 9 battle data');
  const rules = dex.formats.getRuleTable(format);
  assert(rules.maxTeamSize === 6 && rules.maxMoveCount === 4 &&
    rules.has('speciesclause') && rules.has('hppercentagemod') && !rules.has('teampreview'),
    'Unexpected team or visibility rules for Gen 9 Random Battle');

  // This format generates its own teams. Submitted teams would fail its validator.
  const sample = Teams.generate(format, { seed: '1,2,3,4' });
  assert.equal(sample.length, rules.maxTeamSize, 'Incomplete sample team');
  for (const set of sample) {
    assert(dex.species.get(set.species).exists, `Unknown species: ${set.species}`);
    assert(dex.abilities.get(set.ability).exists, `Unknown ability: ${set.ability}`);
    assert(!set.item || dex.items.get(set.item).exists, `Unknown item: ${set.item}`);
    assert(set.teraType && dex.types.get(set.teraType).exists, `Invalid Tera type for ${set.species}`);
    assert(set.moves.length > 0 && set.moves.length <= rules.maxMoveCount, `Invalid moves for ${set.species}`);
    for (const move of set.moves) assert(dex.moves.get(move).exists, `Unknown move: ${move}`);
  }
}

/** Only the explicit freshness check contacts GitHub. It never updates the pin. */
export async function checkUpstream(): Promise<string> {
  const { stdout } = await promisify(execFile)('git', [
    'ls-remote', '--exit-code', 'https://github.com/smogon/pokemon-showdown.git', 'refs/heads/master',
  ], { timeout: 15_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const match = /^([0-9a-f]{40})\s+refs\/heads\/master$/.exec(stdout.trim());
  assert(match, 'Git did not return an upstream Showdown revision');
  return match[1];
}
