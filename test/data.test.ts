import assert from 'node:assert/strict';
import test from 'node:test';
import { Teams } from '#showdown';
import { checkData, FORMAT, REVISION } from '../src/data';

test('pinned Gen 9 random singles data passes the offline check', () => {
  assert.equal(FORMAT, 'gen9randombattle');
  assert.match(REVISION, /^[0-9a-f]{40}$/);
  checkData();
});

test('an incomplete team stops the run before any battle', t => {
  t.mock.method(Teams, 'generate', () => []);
  assert.throws(checkData, /Incomplete sample team/);
});

test('random sets referencing a missing Dex move are rejected', t => {
  const sample = Teams.generate(FORMAT, { seed: '5,6,7,8' });
  sample[0].moves[0] = 'nonexistentmove';
  t.mock.method(Teams, 'generate', () => sample);
  assert.throws(checkData, /Unknown move: nonexistentmove/);
});
