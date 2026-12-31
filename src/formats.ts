import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Dex, Teams, TeamValidator, toID } from '#showdown';
import { FORMAT } from './data';

// Adding a Showdown mod also requires a request test and a replay benchmark.
// The search model has a much smaller support set than the simulator.
export const FORMATS: readonly string[] = [
  FORMAT, 'gen9ou', 'gen9championsou', 'gen9championsrandombattle', 'gen8randombattle', 'gen7randombattle',
  'gen6randombattle', 'gen5randombattle', 'gen4randombattle', 'gen3randombattle',
  'gen2randombattle', 'gen1randombattle', 'gen9randomdoublesbattle', 'gen9championsrandomdoublesbattle',
];

export function isConstructed(id: string): boolean {
  return id === 'gen9ou' || id === 'gen9championsou';
}

export function rules(id: string) {
  assert(FORMATS.includes(id), 'Unsupported format ' + id);
  const f = Dex.formats.get(id);
  const dex = Dex.forFormat(f);
  const table = dex.formats.getRuleTable(f);
  const constructed = isConstructed(id);
  assert(f.exists && String(f.id) === id && dex.gen === Number(id[3]) &&
    f.mod === (id.includes('champions') ? 'champions' : id.slice(0, 4)) &&
    f.gameType === (id.includes('doubles') ? 'doubles' : 'singles'), 'Unexpected format rules for ' + id);
  assert(table.maxTeamSize === 6 && table.maxMoveCount === 4 &&
    table.has('teampreview') === constructed && !table.pickedTeamSize &&
    f.team === (constructed ? undefined : 'random'), 'Unexpected team rules for ' + id);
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
export type OUPool = 'extended' | 'mixed';
export function testFixture(seed: number, pool?: OUPool): Fixture {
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
    (index >= extended && index < 2 * mixed - extended)), 'Invalid OU pool index');
  const existing = cache.get(index);
  if (existing) return existing;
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

const championsCache = new Map<number, string>();

export function validateChampionsOU(team: PokemonSet[]): string {
  assert(team.length === 6, 'Expected six Champions OU members');
  const problems = TeamValidator.get('gen9championsou').validateTeam(team);
  assert(!problems, problems?.join('\n') ?? 'Invalid Champions OU team');
  return Teams.pack(team);
}

// Deterministic, usage-independent Champions OU rosters assembled from
// Showdown's Champions set generator at Level 50, respecting Item Clause,
// Species Clause, banlist and a single Mega Evolution per team.
export function championsOuTeam(index: number): string {
  assert(Number.isInteger(index) && index >= 0 && (index < TRAIN_TEAMS + TEST_TEAMS ||
    (index >= extended && index < 2 * mixed - extended)), 'Invalid Champions OU pool index');
  const existing = championsCache.get(index);
  if (existing) return existing;
  const dex = Dex.forFormat('gen9championsou');
  const validator = TeamValidator.get('gen9championsou');
  const team: PokemonSet[] = [];
  const species = new Set<string>();
  const items = new Set<string>();
  let megas = 0;
  for (let attempt = 0; attempt < 50 && team.length < 6; attempt++) {
    const digest = createHash('sha256').update('champions-ou-v1/' + index + '/' + attempt).digest('hex').slice(0, 16);
    const generator = Teams.getGenerator('gen9championsrandombattle', ('gen5,' + digest) as PRNGSeed);
    for (const raw of generator.getTeam()) {
      if (team.length >= 6) break;
      const sp = dex.species.get(raw.species);
      const baseSpecies = dex.species.get(sp.baseSpecies);
      const cosmetic = Boolean(baseSpecies.cosmeticFormes?.includes(sp.name));
      const set: PokemonSet = {
        ...raw,
        species: cosmetic ? baseSpecies.name : raw.species,
        name: cosmetic && raw.name === raw.species ? baseSpecies.name : raw.name,
        nature: raw.nature || 'Serious',
        level: 50,
      };
      const base = toID(sp.baseSpecies);
      const item = toID(set.item);
      const isMega = Boolean(dex.items.get(item).megaStone);
      if (species.has(base) || (item && items.has(item)) || (isMega && megas >= 1)) continue;
      if (validator.validateSet(structuredClone(set), {})) continue;
      team.push(set);
      species.add(base);
      if (item) items.add(item);
      if (isMega) megas++;
    }
  }
  assert(team.length === 6 && !validator.validateTeam(structuredClone(team)),
    'Unable to build a legal Champions OU team for index ' + index);
  const packed = validateChampionsOU(Teams.unpack(Teams.pack(team))!);
  championsCache.set(index, packed);
  return packed;
}

export function constructedTeam(format: string, index: number): string {
  if (format === 'gen9ou') return ouTeam(index);
  if (format === 'gen9championsou') return championsOuTeam(index);
  throw Error('Unsupported constructed format ' + format);
}
