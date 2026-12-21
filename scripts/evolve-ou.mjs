// Evolve teams under one fixed OU player. A separate local Showdown test
// must compare the winner with the previously selected team on fresh seeds.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Teams, Dex, TeamValidator, PRNG, toID } = require('#showdown');
const { revision } = require('../package.json').showdown;
assert.equal(require('../.showdown/pin.json').revision, revision);
const { ouTeam, OU_SELECTION } = require('../dist/src/formats.js');
const { resistant, pressurePool, fitness } = require('../dist/src/counterplay.js');
const [binary, train, dev, dir, count = '48', rounds = '8', games = '24', holdout = '256', threads = '2', mode = 'classic'] =
  process.argv.slice(2);
assert(binary && train && dev && dir, 'Expected selfplay binary, train pool, dev pool and new output directory');
const n = Number(count), generations = Number(rounds);
assert([n, generations, Number(games), Number(holdout), Number(threads)].every(x => Number.isSafeInteger(x) && x > 0));
assert(n % 4 === 0 && n >= 8 && n <= 256 && generations <= 128);
const validator = TeamValidator.get('gen9ou');
assert(['classic','counterplay'].includes(mode),'Unknown roster selector');
const stress = mode === 'counterplay';
const rngSeed = stress ? 'gen5,7a21152462fa67dd' : 'gen5,5fa95019ad7786ef';
const rng = new PRNG(rngSeed);
const actor = 'models/ou/policy.safetensors';
const hash = s => createHash('sha256').update(s).digest('hex');
const actorHash = hash(readFileSync(actor));
const frozen = require('../models/evolution.json');
if (stress) {
  assert.equal(hash(frozen.text),frozen.sha256);
  assert.equal(actorHash,frozen.config.actorHash);
  assert.equal(revision,frozen.config.revision);
  assert.equal(Number(games)%2,0);
}
const random = list => list[rng.random(list.length)];
const file = name => join(dir, name);
const save = (name, x) => writeFileSync(file(name), JSON.stringify(x, null, 2) + '\n', {flag:'wx'});
const stringify = sets => Teams.export(sets);
const parse = row => Teams.import(row);
const key = sets => sets.map(m => Dex.species.get(m.species).num).sort((a, b) => a - b).join('/');
const pool = (path, split, digest) => {
  const data = gunzipSync(readFileSync(path));
  assert.equal(hash(data), digest);
  const x = JSON.parse(data);
  assert(x.format === 'gen9ou' && x.revision === revision && x.split === split);
  return x.teams;
};
const training = pool(train, 'train', 'acb6c364390684c54b4aca4c3721918e212ccf406b68af6055954b9f34b8e9f5');
const development = pool(dev, 'dev', 'def4b808b3b4e380e34bfc928150035fb2b964e4fb046859a2f8709cb2c7957a');
const { species, revision: observed } = JSON.parse(gunzipSync(readFileSync('models/ou-usage.json.gz')));
assert.equal(observed, revision);
const positions = ['hp','atk','def','spa','spd','spe'];
const table = values => Object.fromEntries(positions.map((k, i) => [k, values[i]]));
const anchors = [
  ['pelipper','barraskewda'], ['torkoal','walkingwake','venusaur'],
  ['tyranitar','excadrill'], ['ninetalesalola','kyurem'], ['rillaboom','hawlucha'],
  ['indeedee','hatterene'], ['glimmora','gholdengo'], ['dondozo','blissey'],
];
function option(id) {
  const {sets, total} = species[id];
  let p = rng.random(total);
  const pick = sets.find(([weight]) => (p -= weight) < 0);
  const [, level, ability, item, teraType, moves, evs, ivs, nature] = pick;
  return {name: '', species: Dex.species.get(id).name, level, ability, item,
    teraType, moves: moves.slice(), evs: table(evs), ivs: table(ivs), nature};
}
function strain(i) {
  const team = parse(random(training));
  if (i % 3 === 0) return team;
  const core = anchors[i % anchors.length].map(option);
  return [...core, ...team].slice(0, 6);
}

function child(parents) {
  const sets = parse(stress && rng.random(4)===0 ? frozen.text : random(parents));
  const donor = rng.random(4) === 0 ? strain(rng.random(32)) : parse(random(parents));
  const count = 1 + rng.random(3);
  rng.shuffle(sets);
  rng.shuffle(donor);
  for (let k = 0; k < count; k++) {
    const id = toID(sets[k].species);
    // Either redraw the whole build for the same species or inherit a
    // complete set. Individual moves never bypass learnset validation.
    sets[k] = species[id] && rng.random(4) === 0 ? option(id) : donor[k];
  }
  return sets;
}
function spawn(elite, target) {
  const rows = new Map(elite.map(text => [key(parse(text)), text]));
  for (let i = 0; rows.size < target && i < 5000; i++) {
    const sets = !elite.length || rng.random(10) === 0 ? strain(i) : child(elite);
    if (sets.length !== 6 || validator.validateTeam(sets)) continue;
    const copy = Teams.unpack(Teams.pack(sets));
    if (!copy || validator.validateTeam(copy) || rows.has(key(copy))) continue;
    if (stress && !resistant(copy)) continue;
    rows.set(key(copy), stringify(copy));
  }
  assert.equal(rows.size, target);
  return [...rows.values()];
}
function evaluate(candidates, opponents, seed, label) {
  const job = { format: 'gen9ou', revision, candidates, opponents, seed };
  save(label + '-input.json', job);
  const raw = execFileSync(binary, ['--rank-teams', actor, file(label + '-input.json'), threads],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const rows = JSON.parse(raw);
  assert.equal(rows.length, candidates.length);
  const games = 2 * opponents.length;
  for (const [i, row] of rows.entries()) {
    assert.equal(row.candidate, i);
    assert.equal(row.halfPoints.length, opponents.length);
    const points = row.halfPoints.reduce((s, n) => s + n, 0);
    assert.equal(points, games + row.wins - row.losses);
    assert(row.cuts <= games - row.wins - row.losses);
    row.score = points / (2 * games);
    row.team = hash(candidates[i]);
    if (stress) Object.assign(row,fitness(row.halfPoints));
  }
  rows.sort((a, b) => (stress ? b.objective-a.objective : 0) || b.score-a.score || a.candidate-b.candidate);
  save(label + '-scores.json', rows);
  console.log(label, { games: games * candidates.length, leader: rows[0].score,
    participant: rows[0].team, cuts: rows.reduce((s, r) => s + r.cuts, 0) });
  return rows;
}

mkdirSync(dir, { recursive: false });
save('config.json', { revision, actorHash, count:n, rounds:generations, pairs:Number(games),
  validationPairs:Number(holdout), threads:Number(threads), seed:rngSeed, ...(stress && {mode,reference:frozen.sha256,
    binary:hash(readFileSync(binary)),sources:[train,dev].map(p=>hash(readFileSync(p)))}) });
const shuffled=training.slice();
rng.shuffle(shuffled);
const opponents=stress ? pressurePool(shuffled, generations*Number(games)) : shuffled;
assert(generations * Number(games) <= opponents.length && Number(holdout) <= development.length);
let elites = [];
const finalists = new Map();
for (let i = 0; i < generations; i++) {
  const candidates = spawn(elites, n);
  const offset = Number(games) * i;
  const ranked = evaluate(candidates, opponents.slice(offset, offset + Number(games)),
    (stress ? 97200000 : 96400000) + offset, 'generation-' + i);
  elites = ranked.slice(0, n / 4).map(r => candidates[r.candidate]);
  // Keep the strongest earlier genomes without ranking by raw scores
  // obtained against different opponents.
  for (const line of elites.slice(0, 2)) finalists.set(hash(line), line);
}
const original = stress ? frozen.text : stringify(Teams.unpack(ouTeam(OU_SELECTION)));
finalists.delete(hash(original));
const field = [...finalists.values(), original];
rng.shuffle(development);
const checks = stress ? pressurePool(development,Number(holdout)) : development.slice(0,Number(holdout));
if (stress) {
  const taken = new Set(opponents);
  assert(checks.every(x=>!taken.has(x)),'Validation opponent seen in screening');
}
const scores = evaluate(field,checks,stress ? 97300000 : 96500000,'validation');
const win = scores[0].candidate;
const reference = scores.find(r => r.candidate === field.length - 1);
save('selection.json', { winner: scores[0], reference, retained: win === field.length - 1 });
writeFileSync(file('team.txt'), field[win], {flag:'wx'});
console.log('validation reference', reference.score, 'retained', win === field.length - 1);
