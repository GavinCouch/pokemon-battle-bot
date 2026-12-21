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

test('the counterplay roster keeps the same opponent in both seats as its parent', () => {
  const seed = 97600000;
  const [first, other] = testFixture(seed, 'counterplay');
  const [parent, same] = testFixture(seed, 'evolved');
  assert.equal(other,same);
  assert.deepEqual(testFixture(seed,'counterplay',true),[same,first]);
  assert.notEqual(ouTeam(first),ouTeam(parent));
  assert.equal(validateOU(Teams.unpack(ouTeam(first))!),ouTeam(first));
  assert.throws(()=>testFixture(-1,'counterplay'));
});
