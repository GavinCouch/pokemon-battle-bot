// Derive legality flags from the already pinned Random Battle proposals.
// This never draws a team or reads a battle. It stores no proposed sets.
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {TeamValidator, toID} = require('#showdown');
const source = JSON.parse(gunzipSync(readFileSync('models/sets.json.gz')));
assert.equal(source.revision, require('../package.json').showdown.revision);
const stats = values => Object.fromEntries(['hp','atk','def','spa','spd','spe'].map((k,i) => [k,values[i]]));
const validator = TeamValidator.get('gen9ou');
const mask = source.names.map(id => source.species[id].sets.map(([, , ability,item,teraType,moves,evs,ivs]) => {
  const set = {species:id, name:'', level:100, nature:'Serious', ability, item, teraType,
    moves:moves.slice(), evs:stats(evs), ivs:stats(ivs)};
  const problems = validator.validateSet(set, {});
  // Decline a proposal that only becomes legal after a form rewrite.
  return problems || toID(set.species) !== id ? '0' : '1';
}).join('')).join('\n') + '\n';
const file = 'engine/ou-reserve.mask';
if (process.argv.includes('--write')) writeFileSync(file,mask);
assert.equal(readFileSync(file,'utf8').replaceAll('\r\n','\n'),mask);
console.log('OU level-100 eligibility flags verified for', mask.replace(/\s/g,'').length, 'proposals.');

// A second, experimental envelope tests one faster offensive spread for
// otherwise uncovered species. Validate the actual alternate item and EVs.
// Store only the approved spread code, in the same order as reserve().
const {Dex} = require('#showdown');
const maskRows = mask.trimEnd().split("\n");
const fast = source.names.map((id, i) => source.species[id].sets.map(([, , ability,,teraType,moves,,ivs], j) => {
  if (maskRows[i][j] !== '1') return '0';
  const categories = moves.map(m => Dex.moves.get(m).category);
  const physical = categories.filter(c => c === 'Physical').length;
  const special = categories.filter(c => c === 'Special').length;
  if (!physical && !special) return '0';
  const jolly = physical > special || (physical === special && ivs[1] > 0);
  const evs = jolly ? [0,252,0,0,4,252] : [0,0,0,252,4,252];
  const set = {species:id, name:'', level:100, nature:jolly ? 'Jolly' : 'Timid', ability,
    item:'Choice Scarf', teraType, moves:moves.slice(), evs:stats(evs), ivs:stats(ivs)};
  const problems = validator.validateSet(set, {});
  return problems || toID(set.species) !== id ? '0' : jolly ? 'P' : 'S';
}).join('')).join('\n') + '\n';
const fastFile = 'engine/ou-fast.mask';
if (process.argv.includes('--write')) writeFileSync(fastFile, fast);
assert.equal(readFileSync(fastFile, 'utf8').replaceAll('\r\n','\n'), fast);
console.log('Alternate Speed spreads verified:', fast.replace(/[^PS]/g, '').length);
