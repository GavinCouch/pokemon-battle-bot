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
