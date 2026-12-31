// Independent streams for local constructed OU self-play. No match
// fixtures, player logs or evaluation seeds are reused.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Dex, Teams, TeamValidator, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const [file, split, count, format = 'gen9ou'] = process.argv.slice(2);
assert(file && ['train', 'dev'].includes(split), 'Specify output file then train or dev');
assert(['gen9ou', 'gen9championsou'].includes(format), 'Unsupported format ' + format);
const size = Number(count || (split === 'dev' ? 2048 : 16384));
assert(Number.isSafeInteger(size) && size > 0 && size <= 100000);
const seeds = {
  gen9ou: { train: 'gen5,492eb43c313a36ec', dev: 'gen5,63c0d2a2487c908a' },
  gen9championsou: { train: 'gen5,7c3a91e4b82d5f01', dev: 'gen5,2a94e7c10f56b38d' },
};
const seed = seeds[format][split];
const validator = TeamValidator.get(format);
const teams = [];
let rejected = 0;
if (format === 'gen9ou') {
  const generator = Teams.getGenerator('gen9battlefactory', seed);
  generator.factoryTier = 'OU';
  while (teams.length < size) {
    const team = generator.getTeam();
    const copy = Teams.unpack(Teams.pack(team));
    if (!copy || copy.length !== 6 || validator.validateTeam(copy)) {
      assert(++rejected <= size * 50, 'Too many invalid teams');
      continue;
    }
    teams.push(Teams.export(copy));
  }
} else {
  const dex = Dex.forFormat(format);
  const generator = Teams.getGenerator('gen9championsrandombattle', seed);
  while (teams.length < size) {
    const team = [];
    const species = new Set();
    const items = new Set();
    let megas = 0;
    for (let attempt = 0; attempt < 20 && team.length < 6; attempt++) {
      for (const raw of generator.getTeam()) {
        if (team.length >= 6) break;
        const sp = dex.species.get(raw.species);
        const baseSpecies = dex.species.get(sp.baseSpecies);
        const cosmetic = Boolean(baseSpecies.cosmeticFormes?.includes(sp.name));
        const set = {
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
    const copy = team.length === 6 ? Teams.unpack(Teams.pack(team)) : null;
    if (!copy || copy.length !== 6 || validator.validateTeam(copy)) {
      assert(++rejected <= size * 50, 'Too many invalid teams');
      continue;
    }
    teams.push(Teams.export(copy));
  }
}
mkdirSync(dirname(file), { recursive: true });
const body = gzipSync(JSON.stringify({ format, revision, seed, split, rejected, teams }), { level: 6 });
writeFileSync(file, body, { flag: 'wx' });
console.log({ file, format, split, size, rejected, sha256: createHash('sha256').update(body).digest('hex') });
