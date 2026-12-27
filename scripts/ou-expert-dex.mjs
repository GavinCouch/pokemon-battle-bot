// Local cross-era filter. A species check says nothing about the legality
// of a hidden combination of moves, EVs, ability and item.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { TeamValidator, toID } = require('#showdown');
const { checkData, REVISION } = require('../dist/src/data');
checkData();
const v = TeamValidator.get('gen9ou');
const species = {}, moves = {};
for (const s of v.dex.species.all()) {
  if (!s.exists || s.gen > 9 || s.isNonstandard || s.battleOnly || v.checkSpecies({species:s.name}, s, s, {})) continue;
  species[s.id] = [s.name, toID(s.baseSpecies)];
}
for (const m of v.dex.moves.all()) {
  if (m.exists && m.gen <= 9 && !m.isNonstandard && !v.checkMove({}, m, {})) moves[m.id] = m.name;
}
assert(species.kingambit && species.greattusk && !species.mewtwo && !species.gougingfire);
assert(moves.uturn && !moves.batonpass);
writeFileSync(process.argv[2], JSON.stringify({revision:REVISION, species, moves}),{flag:'wx'});
