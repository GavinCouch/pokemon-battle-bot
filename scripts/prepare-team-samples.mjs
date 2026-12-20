// Explicit data setup, separate from local play and replay verification.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { teamSamples, sampleBase, loadTeamSample } = require('../dist/src/sample-teams.js');
const dir = 'runs/pastes';
mkdirSync(dir, { recursive:true });
for (const [i,{ id,sha,name }] of teamSamples.entries()) {
  const path = join(dir,id+'.txt');
  if (!existsSync(path)) {
    assert.match(id,/^[a-f0-9]{16}$/);
    const response = await fetch('https://pokepast.es/' + id + '/raw',
      {redirect:'error',signal:AbortSignal.timeout(20_000)});
    assert(response.ok, name + ' was unavailable');
    const text = (await response.text()).split('\n').map(l => l.trim()).join('\n').trim();
    assert.equal(createHash('sha256').update(text).digest('hex'),sha,'Review changed lineup');
    writeFileSync(path, text + '\n', { flag:'wx' });
  }
  loadTeamSample(sampleBase + i);
  console.log('Validated',name);
}
