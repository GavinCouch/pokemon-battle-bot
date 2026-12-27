import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { Teams } from '#showdown';
import { openingMatch, replay } from '../src/battle';
import { competitor } from '../src/competitor';
import { REVISION } from '../src/data';
import { ouTeam, validateOU } from '../src/formats';
import {
  InterruptedOpening, anchor, crosses, digest, fork, sampleOpening, seats, transfer, verify,
  type Proposal, type TeamsAtLead,
} from '../src/expert-openings';

const packed: TeamsAtLead = [ouTeam(3), ouTeam(4)];
const seed = 137941;
const vocab = {
  revision: REVISION,
  species: packed.flatMap(t => Teams.unpack(t)!.map(s => s.species)),
  moves: [Teams.unpack(packed[0])![0].moves[0]],
};
const slots: [number[], number[]] = [[1,2,3,4,5,6],[7,8,9,10,11,12]];

test('opening sample uses only roster tokens with no label-based retry', () => {
  const usage = JSON.parse(gunzipSync(readFileSync('models/ou-usage.json.gz')).toString());
  const draw = sampleOpening(slots, vocab, usage, seed);
  assert.deepEqual(draw, sampleOpening(slots, vocab, usage, seed));
  assert.deepEqual(sampleOpening(slots, vocab, {...usage, species:{}}, seed), {skip: 'species'});
  assert.throws(() => sampleOpening(slots, vocab, {...usage, revision:'x'}, seed));
  assert.throws(() => anchor(seed, [packed[0], '']));
  if ('packed' in draw) assert.equal(anchor(seed, draw.packed).offers.length, 2);
});

test('orders resolve on one menu, switches by slot, unsupported moves and Tera abstain', () => {
  const offer = anchor(seed, packed).offers[0];
  assert.equal(transfer({kind:0,move:1,target:0}, offer, slots[0], vocab).action, 'move 1');
  assert.equal(transfer({kind:1,move:1,target:0}, offer, slots[0], vocab).why, 'tera');
  assert.equal(transfer({kind:2,move:0,target:2}, offer, slots[0], vocab).action, 'switch 3');
  const unknown = {...vocab, moves:['Unsupported move']};
  assert.equal(transfer({kind:0,move:1,target:0}, offer, slots[0], unknown).why, 'move');
  assert.throws(() => transfer({kind:2,move:0,target:0}, offer, slots[0], vocab));
  assert.throws(() => transfer({kind:2,move:0,target:2}, offer, slots[1], vocab));
  assert.throws(() => openingMatch(seed, packed, () => {}, -1).next());
  assert(!('seed' in offer.view));
});

test('simultaneous opening crosses deduplicate agreements and exclude fallback', () => {
  const p = {action:'move 1',state:'s',simulations:2,fallback:false};
  assert.deepEqual(crosses([p,p], ['move 1', null]), []);
  assert.deepEqual(crosses([p,p], ['move 3', null]), [['move 1','move 1'],['move 3','move 1']]);
  assert.deepEqual(crosses([p,p], ['move 3','switch 2']), [
    ['move 1','move 1'],['move 1','switch 2'],['move 3','move 1'],['move 3','switch 2'],
  ]);
  assert.deepEqual(crosses([p,{...p, fallback:true}], ['move 3','move 4']), []);
});

test('private opening forks reproduce both channels, RNG draw, joint order and terminal state', async () => {
  const {offers} = anchor(seed, packed);
  const proposals = offers.map(o => ({
    action:'move 1',state:digest(o),simulations:2,fallback:false,
  })) as [Proposal, Proposal];
  const players = {p1:competitor({name:'damage',budgetMs:40}),p2:competitor({name:'damage',budgetMs:40})};
  const orders = crosses(proposals, ['move 2', null]);
  assert.equal(orders.length, 2);
  for (const actions of orders) {
    // Stub a searched response for this referee-only test.
    const controllers = {...players};
    for (const s of seats) {
      controllers[s] = {...players[s], async decide(o) {
        return {...await players[s].decide(o),simulations:2};
      }};
    }
    const b = {seed, packed, proposals, actions, draw: 8};
    const f = await fork(b, controllers, 2);
    verify(b, f);
    assert.equal(f.log.inputs[3][1], 'move 1');
    assert(!('fixture' in f.log));
    assert(!JSON.stringify(f.log).includes(packed[1]));
    assert.throws(() => replay(f.log), /Private opening/);
    assert.throws(() => verify({...b,draw:9}, f));
    assert.throws(() => verify(b, {...f,views:'x'}));
    assert.throws(() => verify({...b,actions:['move 3','move 1']}, f));
  }
});

test('pre-turn forced replacement is quarantined before any decisions', () => {
  const left = Teams.unpack(packed[0])!;
  const right = Teams.unpack(packed[1])!;
  // An actual validator-approved pair is required, even for this control.
  const defender = Teams.import('Deoxys-Speed @ Eject Pack\nAbility: Pressure\nEVs: 252 SpA / 252 Spe\n- Psychic')![0];
  const attacker = Teams.import('Landorus-Therian @ Leftovers\nAbility: Intimidate\nEVs: 252 Atk / 252 Spe\n- Earthquake')![0];
  const roster = (first: PokemonSet, group: PokemonSet[]) =>
    [first,...group.filter(s=>s.species.split('-')[0]!==first.species.split('-')[0]).slice(0,5)];
  const a = validateOU(roster(attacker,left));
  const b = validateOU(roster(defender,right));
  assert.throws(() => anchor(seed,[a,b]),InterruptedOpening);
});
