import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadTeamSample, sampleBase, sampleID, teamSamples } from '../src/sample-teams';
import { testFixture } from '../src/formats';

test('published team fixture IDs are distinct and isolated from ordinary OU draws', () => {
  assert.match(sampleID, /^[a-f0-9]{64}$/);
  assert.equal(teamSamples.length, 7);
  assert.equal(new Set(teamSamples.map(s => s.id)).size, teamSamples.length);
  const cases = Array.from({length:1000}, (_,i) => testFixture(95100000+i,'pokerus-teams'));
  assert.equal(new Set(cases.map(([i]) => i)).size, 7);
  assert.equal(new Set(cases.map(([,i]) => i)).size, 1000);
  assert(cases.every(([i,j]) => i>=sampleBase && j<sampleBase));
  assert.throws(() => testFixture(-1,'pokerus-teams'));
  assert.throws(() => loadTeamSample(sampleBase + teamSamples.length));
});

test('refuse altered team text before attempting to parse it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ou-samples-'));
  try {
    writeFileSync(join(dir, teamSamples[0].id+'.txt'), 'different lineup\n');
    assert.throws(() => loadTeamSample(sampleBase,dir), /Review changed/);
  } finally {
    rmSync(dir, {recursive:true,force:true});
  }
});
