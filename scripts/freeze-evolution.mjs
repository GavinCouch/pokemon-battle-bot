import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { Teams } = require('#showdown');
const { validateOU, ouTeam, OU_SELECTION } = require('../dist/src/formats.js');
const output = process.argv[2];
assert(output, 'Pass the completed evolution directory');
const hash = s => createHash('sha256').update(s).digest('hex');
const get = name => JSON.parse(readFileSync(join(output, name + '.json')));
const config = get('config');
assert.equal(config.actorHash, hash(readFileSync('models/ou/policy.safetensors')));
assert.equal(config.revision, require('../package.json').showdown.revision);
const { winner, reference, retained } = get('selection');
assert(!retained, 'Baseline retained. No new team to benchmark.');
const input = get('validation-input');
const text = readFileSync(join(output, 'team.txt'), 'utf8');
assert.equal(input.candidates[winner.candidate], text);
assert.equal(hash(text), winner.team);
validateOU(Teams.import(text));
const stress = config.mode === 'counterplay';
if (stress) {
  const { fitness, resistant } = require('../dist/src/counterplay.js');
  const parent = require('../models/evolution.json');
  assert.equal(reference.team, hash(parent.text));
  assert.equal(config.reference, parent.sha256);
  assert.equal(input.candidates[reference.candidate], parent.text);
  assert.equal(winner.halfPoints.length, config.validationPairs);
  assert(winner.cuts === 0 && reference.cuts === 0);
  const { challenge, ordinary, objective } = fitness(winner.halfPoints);
  assert.equal(objective,winner.objective);
  assert(challenge > reference.challenge && ordinary > reference.ordinary);
  assert(resistant(Teams.import(text)));
} else {
  assert.equal(reference.team, hash(Teams.export(Teams.unpack(ouTeam(OU_SELECTION)))));
}
const data = { sha256: winner.team, text, config, reference: reference.team };
writeFileSync(stress ? 'models/counterplay.json' : 'models/evolution.json', JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
