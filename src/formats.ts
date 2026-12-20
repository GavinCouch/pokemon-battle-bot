import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Dex, Teams, TeamValidator } from '#showdown';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { FORMAT, REVISION } from './data';

// Adding a Showdown mod also requires a request test and a replay benchmark.
// The search model has a much smaller support set than the simulator.
export const FORMATS: readonly string[] = [
  FORMAT, 'gen9ou', 'gen9championsrandombattle', 'gen8randombattle', 'gen7randombattle',
  'gen6randombattle', 'gen5randombattle', 'gen4randombattle', 'gen3randombattle',
  'gen2randombattle', 'gen1randombattle', 'gen9randomdoublesbattle', 'gen9championsrandomdoublesbattle',
];

export function rules(id: string) {
  assert(FORMATS.includes(id), 'Unsupported format ' + id);
  const f = Dex.formats.get(id);
  const dex = Dex.forFormat(f);
  const table = dex.formats.getRuleTable(f);
  assert(f.exists && String(f.id) === id && dex.gen === Number(id[3]) &&
    f.mod === (id.includes('champions') ? 'champions' : id.slice(0, 4)) &&
    f.gameType === (id.includes('doubles') ? 'doubles' : 'singles'), 'Unexpected format rules for ' + id);
  assert(table.maxTeamSize === 6 && table.maxMoveCount === 4 &&
    table.has('teampreview') === (id === 'gen9ou') && !table.pickedTeamSize &&
    f.team === (id === 'gen9ou' ? undefined : 'random'), 'Unexpected team rules for ' + id);
  return { format: id, gen: dex.gen, mod: f.mod, gameType: f.gameType, name: f.name };
}

// Keep immutable team recipes, not references to a simulator or a team mutated
// in an earlier game. Only this module knows the pool indices. Never pass them
// or the referee seed to a competitor.
export const TRAIN_TEAMS = 512;
// Generate on demand. The first 4,096 test slots are reserved for the
// tactical baseline and team experiment. Search uses fresh slots beyond it.
export const TEST_TEAMS = 32768;
export type Fixture = [number, number];
const cache = new Map<number, string>();

// The original pool is immutable for replay compatibility. Opt-in pools
// assign direct, nonwrapping indices so each seed gets two new teams.
const extended = 1_000_000;
const mixed = 1_000_000_000;
const variety = 2_000_000_000;
export const VARIETY_PAIRS = 2000;
export const VARIETY_DIGEST = 'b47e6521cdaeb15b914ecabc4b0979c09e6f04188d918370e67db71d2e102a06';
export type OUPool = 'extended' | 'mixed' | 'variety';

// Keep the optional research pool out of the distribution. Never silently
// replace a missing or changed test split with freshly generated teams.
let collection: string[] | undefined;
export function decodeVariety(data: Buffer) {
  const raw = gunzipSync(data, { maxOutputLength: 16 * 1024 * 1024 });
  assert.equal(createHash('sha256').update(raw).digest('hex'), VARIETY_DIGEST,
    'Expected the pinned OU variety test pool');
  const pool = JSON.parse(raw.toString('utf8'));
  assert(pool.format === 'gen9ou' && pool.revision === REVISION && pool.split === 'test' &&
    Array.isArray(pool.teams) && pool.teams.length === VARIETY_PAIRS * 2 &&
    pool.teams.every((s: unknown) => typeof s === 'string' && s.length > 0),
  'Invalid OU variety teams');
  return pool.teams as string[];
}
function varietyTeam(index: number): string {
  collection ??= decodeVariety(readFileSync(join(__dirname, '../../runs/ou-variety/test.json.gz')));
  const roster = Teams.import(collection[index - variety]);
  assert(roster && roster.length === 6);
  return validateOU(Teams.unpack(Teams.pack(roster))!);
}

export function testFixture(seed: number, pool?: OUPool): Fixture {
  if (pool === 'variety') {
    assert(Number.isSafeInteger(seed) && seed >= 0, 'Invalid variety seed');
    const i = variety + 2 * (seed % VARIETY_PAIRS);
    return [i, i + 1];
  }
  if (pool !== undefined) {
    assert((pool === 'extended' || pool === 'mixed') &&
      Number.isSafeInteger(seed) && seed >= 0 && seed < (mixed - extended) / 2, 'Invalid OU fixture');
    const i = (pool === 'extended' ? extended : mixed) + 2 * seed;
    return [i, i + 1];
  }
  const i = TRAIN_TEAMS + 2 * (seed % (TEST_TEAMS / 2));
  return [i, i + 1];
}

// The winner of the separate team trial. Local games can opt into it.
// The default benchmark still draws both teams from the test pool.
export const OU_SELECTION = 83;
export function localFixture(format: string, seed: number, selected: unknown): Fixture | undefined {
  if (selected === undefined || selected === 'none') return;
  assert(format === 'gen9ou' && (selected === 'p1' || selected === 'p2'), 'Invalid team selection');
  const fixture = testFixture(seed);
  fixture[selected === 'p1' ? 0 : 1] = OU_SELECTION;
  return fixture;
}

export function validateOU(team: PokemonSet[]): string {
  assert(team.length === 6, 'Expected six OU members');
  const problems = TeamValidator.get('gen9ou').validateTeam(team);
  assert(!problems, problems?.join('\n') ?? 'Invalid OU team');
  return Teams.pack(team);
}

export function ouTeam(index: number): string {
  assert(Number.isInteger(index) && index >= 0 && (index < TRAIN_TEAMS + TEST_TEAMS ||
    (index >= extended && index < 2 * mixed - extended) ||
    (index >= variety && index < variety + 2 * VARIETY_PAIRS)), 'Invalid OU pool index');
  const existing = cache.get(index);
  if (existing) return existing;
  if (index >= variety) {
    const packed = varietyTeam(index);
    cache.set(index, packed);
    return packed;
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const digest = createHash('sha256').update('ou-v1/' + index + '/' + attempt).digest('hex').slice(0, 16);
    const generator = Teams.getGenerator('gen9battlefactory', ('gen5,' + digest) as PRNGSeed);
    generator.factoryTier = 'OU';
    const team = generator.getTeam();
    if (index >= mixed) {
      // Stress-test less common species. None of these sets are drawn
      // from the engine's usage estimates. Both seats use the same recipe.
      const key = createHash('sha256').update('mix-v1/' + index + '/' + attempt).digest('hex').slice(0, 16);
      const other = Teams.getGenerator('gen9battlefactory', ('gen5,' + key) as PRNGSeed);
      other.factoryTier = ['UU', 'UU', 'RU', 'RU', 'NU', 'PU'][Math.floor(index / 2) % 6];
      const guests = other.getTeam();
      const slot = Number.parseInt(key.slice(0, 4), 16) % 6;
      team[slot] = guests[0];
      team[(slot + 3) % 6] = guests[1];
    }
    if (team.length !== 6 || TeamValidator.get('gen9ou').validateTeam(team)) continue;
    const packed = validateOU(Teams.unpack(Teams.pack(team))!);
    cache.set(index, packed);
    return packed;
  }
  throw Error('Unable to build a legal team for index ' + index);
}
