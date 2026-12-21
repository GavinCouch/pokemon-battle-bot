import assert from 'node:assert/strict';
import test from 'node:test';
import { Teams } from '#showdown';
import { ouTeam, OU_SELECTION, testFixture, validateOU } from '../src/formats';

test('player A keeps its roster and faces the same fresh opponent in both team trials', () => {
  const seed = 92009000;
  const [first, other] = testFixture(seed, 'evolved');
  assert.equal(other, testFixture(seed, 'extended')[0]);
  assert.notEqual(other, testFixture(seed + 1, 'selected')[1]);
  assert.deepEqual(testFixture(seed, 'evolved', true), [other, first]);
  assert.deepEqual(testFixture(seed, 'selected'), [OU_SELECTION, other]);
  assert.deepEqual(testFixture(seed, 'selected', true), [other, OU_SELECTION]);
  assert.notDeepEqual(ouTeam(first), ouTeam(OU_SELECTION));
  assert.equal(validateOU(Teams.unpack(ouTeam(first))!), ouTeam(first));
  assert.throws(() => testFixture(-1, 'evolved'));
});

test('policy tests still give each player both lineups', () => {
  for (const pool of [undefined, 'mixed', 'extended'] as const) {
    assert.deepEqual(testFixture(38, pool), testFixture(38, pool, true));
  }
});

test('a held-out field opponent stays opposite the candidate in both seats', () => {
  const [selected, foe] = testFixture(96001000, 'field-selected');
  const [newTeam, same] = testFixture(96001000, 'field-evolved');
  assert.equal(foe, 2100002000);
  assert.equal(selected, OU_SELECTION);
  assert.equal(newTeam, testFixture(92009000,'evolved')[0]);
  assert.equal(foe, same);
  assert.deepEqual(testFixture(96001000, 'field-selected', true), [foe, selected]);
  assert.deepEqual(testFixture(96001000, 'field-evolved', true), [foe, newTeam]);
  assert.equal(testFixture(96001001, 'field-selected')[1], foe+2);
  assert.throws(()=>testFixture(96008000, 'field-evolved'));
  assert.throws(()=>testFixture(95999999, 'field-selected'));
});
