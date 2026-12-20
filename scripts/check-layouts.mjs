// Probe the selected-room path with the pinned simulator, from every
// seat. This measures integration coverage, not playing strength.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { Dex } = require('#showdown');
const { layoutMatch } = require('../dist/test/layout-match.js');
const { engineFactory } = require('../dist/src/companion/engine.js');
const { WebsiteBattle } = require('../dist/src/companion/website.js');
const { REVISION } = require('../dist/src/data.js');
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  supplied: { type: 'boolean' }, seed: { type: 'string', default: '419521' }, repeats: { type: 'string', default: '1' },
} });
const start = Number(values.seed), repeats = Number(values.repeats);
assert([start, repeats].every(n => n > 0 && Number.isSafeInteger(n)));
const formats = positionals.length ? positionals : Dex.formats.all().filter(f => f.exists && (values.supplied ? !f.team : f.team)).map(f => f.id);
assert(formats.length && new Set(formats).size === formats.length);
// The pinned Inheritance validator expects the same global Dex binding
// as Showdown's server module. This is a standalone test process.
if (formats.includes('gen9inheritance')) globalThis.Dex = Dex;
const summary = { revision: REVISION, start, repeats, passed: [], failures: [], battles: 0, turns: 0,
  requests: 0, preview: 0, forced: 0, unavailable: 0 };

for (const format of formats) {
  let passed = true;
  for (let seed = start; seed < start + repeats; seed++) {
    const sessions = new Map();
    const sim = layoutMatch(seed, format, !!values.supplied);
    let requests = 0, forced = 0, preview = 0;
    try {
      let turn = sim.next();
      while (!turn.done) {
        const actions = [];
        for (const { side, snapshot } of turn.value) {
          if (!sessions.has(side)) {
            const { room, gameType, seat } = snapshot;
            const session = new WebsiteBattle({ room, gameType, format, seat }, engineFactory());
            sessions.set(side, session);
            await session.start();
          }
          const choice = await sessions.get(side).think(snapshot, 'eco', true);
          assert(choice.label && choice.rqid === snapshot.rqid);
          requests++;
          if (snapshot.request.forceSwitch) forced++;
          if (snapshot.request.teamPreview) preview++;
          actions.push(choice.action);
        }
        turn = sim.next(actions);
      }
      const { turns, unavailable } = turn.value;
      assert(requests >= 2 && turns);
      console.error(JSON.stringify({ format, seed, seats: sessions.size, turns, requests, preview, forced, unavailable }));
      for (const [key, n] of Object.entries({ turns, requests, preview, forced, unavailable })) summary[key] += n;
      summary.battles++;
    } catch (e) {
      const failure = { format, seed, requests, reason: e.message.slice(0, 250) };
      console.error('FAILED', JSON.stringify(failure));
      summary.failures.push(failure);
      passed = false;
    } finally {
      sim.return();
      for (const session of sessions.values()) session.close();
    }
  }
  if (passed) summary.passed.push(format);
}
console.log(JSON.stringify(summary, null, 2));
if (summary.failures.length) process.exitCode = 1;
