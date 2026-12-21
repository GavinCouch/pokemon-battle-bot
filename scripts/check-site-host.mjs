// Check the packaged website route with a cold engine and zero TCP
// listeners. Run against a freshly extracted app with no practice rooms.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import native from '../dist/src/companion/native.js';
import battle from '../dist/src/battle.js';
import tactics from '../dist/src/tactics/rank.js';

const app = resolve(process.argv[2], 'Contents');
const host = spawn(resolve(app, 'MacOS/Studio'), [native.origin], { stdio: ['pipe', 'pipe', 'inherit'] });
const replies = new Map();
host.stdout.on('data', native.decoder(message => {
  const cb = replies.get(message.id);
  assert(cb);
  replies.delete(message.id);
  if (message.error) cb.reject(Error(message.error));
  else cb.resolve(message);
}));
let next = 0;
const call = (op, args) => new Promise((resolve, reject) => {
  const id = ++next;
  const timer = setTimeout(() => reject(Error(op + ' did not answer')), 25000);
  const end = fn => result => { clearTimeout(timer); fn(result); };
  replies.set(id, { resolve: end(resolve), reject: end(reject) });
  host.stdin.write(native.frame({ id, op, ...args }));
});
const daemon = () => execFileSync('/bin/ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  .filter(line => line.includes(app + '/Resources/runtime/') && line.includes('/companion/daemon.js'))
  .map(line => line.trim().split(/\s+/)[0]);
function noServer() {
  const pids = daemon();
  assert.equal(pids.length, 1);
  const check = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', pids[0], '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' });
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.equal(check.stdout, '');
  // macOS may deny stat on another user's translocated app mount.
  // Ignore only that mount warning. A listener, a failed command or any
  // other diagnostic must still fail this check.
  const warning = /^lsof: WARNING: can't stat\(\) nullfs file system [^\n]*\/AppTranslocation\/[-a-fA-F0-9]+\n +Output information may be incomplete\.\n +assuming "dev=[a-fA-F0-9]+" from mount table\n/gm;
  assert.equal(check.stderr.replace(warning, ''), '');
  assert.deepEqual(daemon(), pids, 'The monitored engine exited during inspection');
}
try {
  for (const format of ['gen9ou', 'gen9randombattle', 'gen9randomdoublesbattle']) {
    const sim = battle.match(4281, { p1: 'test', p2: 'control' }, format);
    const seat = { room: 'battle-' + format + '-300', seat: 'p1', format,
      gameType: format.includes('doubles') ? 'doubles' : 'singles' };
    const result = await call('site-open', { seat });
    assert.equal(result.engine, 'ready');
    assert(!('url' in result || 'ticket' in result || 'server' in result));
    const { key } = result;
    noServer();
    let step = sim.next();
    let rqid = 1, searched = 0;
    while (!step.done && rqid < 6) {
      const offers = step.value;
      const actions = [];
      for (const offer of offers) {
        if (offer.side !== seat.seat) {
          actions.push(tactics.tactical(offer, format).action);
          continue;
        }
        const snapshot = { ...seat, rqid: ++rqid, request: offer.view.request,
          events: offer.view.events.filter(e => e.length > 1 && !e.startsWith('|error|')) };
        const decision = await call('site-think', { key, snapshot, strength: 'eco', execute: false });
        assert.equal(decision.rqid, rqid);
        assert(offer.legal.includes(decision.action));
        assert(!('samples' in decision || 'request' in decision || 'events' in decision));
        assert(decision.label && decision.reason);
        if (decision.alternatives) searched++;
        actions.push(decision.action);
      }
      step = sim.next(actions);
    }
    if (result.mode !== 'Tactical') assert(searched);
    noServer();
    assert((await call('site-close', { key })).ok);
    sim.return();
    console.log(format, result.mode, rqid - 1, 'legal decisions, no HTTP listener');
  }
  const exit = once(host, 'exit');
  host.stdin.end();
  await exit;
  await delay(2200);
  assert.equal(daemon().length, 0);
} finally {
  if (host.exitCode === null) host.kill();
}
