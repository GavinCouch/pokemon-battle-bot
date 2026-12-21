import test from 'node:test';
import assert from 'node:assert/strict';
import { Teams } from '#showdown';
import { attackTypes, resistant, pressurePool, fitness } from '../src/counterplay';

const challenge='Great Tusk\n- Close Combat\n- Headlong Rush\n\nIron Valiant\n- Moonblast\n';
const other='Garchomp\n- Close Combat\n- Tera Blast\n- Earthquake\n\nClefable\n- Moonlight\n';
test('labels require a damaging move and matching original species type',()=>{
  assert.deepEqual(attackTypes(challenge),['Ground','Fighting','Fairy']);
  assert.deepEqual(attackTypes(other),['Ground']);
  assert.deepEqual(attackTypes('Iron Valiant\n- Vacuum Wave\n- Focus Blast\n- Moonblast\n'),['Fighting','Fairy']);
});
test('disjoint opponent pairs always start with the challenge group',()=>{
  assert.deepEqual(pressurePool([other,other,challenge],2),[challenge,other]);
  assert.throws(()=>pressurePool([challenge,other,challenge,other],4),/distinct/);
  assert.throws(()=>pressurePool([challenge,other],1));
});
test('an Air Balloon is insufficient coverage for roster selection',()=>{
  assert(resistant(Teams.import('Corviknight\n- Brave Bird\n\nGengar\n- Shadow Ball\n')!));
  assert(!resistant(Teams.import('Gengar @ Air Balloon\nAbility: Cursed Body\n- Shadow Ball\n')!));
  assert(!resistant(Teams.import('Dragonite\n- Extreme Speed\n')!));
});
test('a split pair scores half and poor results on one group cost fitness',()=>{
  assert.deepEqual(fitness([0,4,4,0]),{challenge:.5,ordinary:.5,objective:.5});
  assert.deepEqual(fitness([4,0]),{challenge:1,ordinary:0,objective:.25});
  assert.deepEqual(fitness([2,2]),{challenge:.5,ordinary:.5,objective:.5});
  for (const x of [[],[0],[1,5],[0,1.5]]) assert.throws(()=>fitness(x));
});
