import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { WebSocket } from 'ws';
import { FORMAT } from '../src/data';
import { serve } from '../src/companion/daemon';
import { engineFactory, limits, type Factory } from '../src/companion/engine';
import { connectVerified, decoder, frame, openCompanion, windowsSessionDirectory } from '../src/companion/native';
import { advice } from '../src/companion/advice';
import { Room } from '../src/companion/room';
import { LocalServer } from '../src/companion/server';
import { tactical } from '../src/tactics/rank';

test('native messages can span reads or share a single chunk without mixing requests', () => {
  const replies: unknown[] = [];
  const accept = decoder(item => replies.push(item));
  const messages = [{ user: 'Pokémon', n: 1 }, { n: 2 }, { n: 3 }];
  const bytes = Buffer.concat(messages.map(frame));
  for (const b of bytes.subarray(0, 10)) accept(Buffer.from([b]));
  accept(bytes.subarray(10));
  assert.deepEqual(replies, messages);
  assert.throws(() => accept(Buffer.from([255, 255, 255, 255])), /Invalid native/);
  assert.throws(() => frame('x'.repeat(1_048_576)), /Oversized/);
});

test('strength presets scale with the available cores and reserve interactive headroom', () => {
  assert.deepEqual(limits(), limits('maximum'));
  assert.equal(limits('eco', 32).threads, 1);
  assert.equal(limits('balanced', 32).threads, 4);
  assert.equal(limits('maximum', 32).threads, 30);
  assert.equal(limits('maximum', 1).threads, 1);
  assert(limits('maximum').budgetMs > limits('balanced').budgetMs);
});

test('practice defaults to Maximum for omitted strengths and respects explicit settings', async t => {
  const levels: string[] = [];
  const factory: Factory = (format, side, seed, strength) => {
    levels.push(strength);
    return engineFactory()(format, side, seed, strength);
  };
  const room = new Room(FORMAT, 'p1', undefined, factory, () => {}, 35);
  t.after(() => room.close());
  room.setVisible(true);
  const { request, view, legal, opponent } = room.snapshot();
  assert.equal(opponent, 'maximum');
  const proof = { view, legal };
  const key = room.claim(request, proof);
  for (const level of [undefined, 'balanced', 'eco'] as const) {
    await room.suggest(key, request, proof, level, false);
  }
  assert.deepEqual(levels, ['maximum', 'balanced', 'eco']);
  await assert.rejects(room.suggest(key, request, proof, '' as any, false), /Unknown strength/);
});

test('failed engine readiness never announces a local server', async () => {
  const bad: Factory = () => ({ async decide() { throw Error('Missing engine'); }, stop() {} });
  const server = new LocalServer(bad, 'broken');
  await assert.rejects(server.start(), /Engine check failed.*Missing engine/);
  assert.equal(server.origin, '');
  server.close();
});

test('late actions cannot survive pause, manual play, a changed request, or release', async t => {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const slow: Factory = format => ({
    async decide(offer) { await gate; return tactical(offer, format); }, stop() {},
  });
  const room = new Room(FORMAT, 'p1', 'eco', slow, () => {}, 35);
  t.after(() => room.close());
  room.setVisible(true);
  const { request, view, legal } = room.snapshot();
  const proof = { view, legal };
  assert.throws(() => room.claim(request, { view, legal: [] }), /visible battle/);
  const key = room.claim(request, proof);
  assert.throws(() => room.claim(request, proof), /already has/);
  const pending = room.suggest(key, request, proof, 'eco', true);
  room.pause(key);
  resume();
  await assert.rejects(pending, /cancelled/);
  const advice = await room.suggest(key, request, proof, 'eco', false);
  assert.equal(advice.permit, undefined);
  assert.equal(room.snapshot().request, request);
  const one = await room.suggest(key, request, proof, 'eco', true);
  assert(one.permit);
  room.pause(key);
  await assert.rejects(room.choose(request, one.action, one.permit), /cancelled/);
  const armed = await room.suggest(key, request, proof, 'eco', true);
  const manual = room.choose(request, legal![0]);
  await assert.rejects(room.choose(request, armed.action, armed.permit), /Stale/);
  await manual;
  assert.notEqual(room.snapshot().request, request);
  await assert.rejects(room.choose(request, armed.action, armed.permit), /Stale/);
  room.release(key);
  assert.throws(() => room.pause(key), /again/);
});

test('spectators receive only public events and cannot claim either player', t => {
  const room = new Room(FORMAT, 'watch', 'eco', engineFactory(), () => {}, 44);
  t.after(() => room.close());
  room.setVisible(true);
  const visible = room.snapshot();
  assert(visible.events?.some(line => line.startsWith('|turn|')));
  assert(!visible.view && !visible.legal && !visible.display.team.length);
  assert.throws(() => room.claim(visible.request, {}), /controllable choice/);
});

function socket(server: LocalServer, origin = server.origin) {
  return new WebSocket(server.origin.replace('http:', 'ws:') + '/battle', { origin });
}

test('loopback only, busy port recovery, browser isolation and shutdown', async t => {
  const busy = createServer();
  busy.listen(0, '127.0.0.1');
  await once(busy, 'listening');
  t.after(() => busy.close());
  const address = busy.address();
  assert(address && typeof address !== 'string');
  const server = new LocalServer(engineFactory(), 'test');
  t.after(() => server.close());
  await server.start(address.port);
  assert(server.origin.startsWith('http://127.0.0.1:'));
  assert.notEqual(new URL(server.origin).port, String(address.port));
  assert.equal((await fetch(server.origin + '/.showdown/pin.json')).status, 403);
  assert.equal((await fetch(server.origin, { headers: { origin: 'https://example.org' } })).status, 403);
  const bad = socket(server, 'https://example.org');
  await once(bad, 'error');
  const guest = socket(server);
  await once(guest, 'open');
  guest.send(JSON.stringify({ op: 'open', ticket: 'unpaired' }));
  assert.equal((await once(guest, 'close'))[0], 1008);

  const profiles = [server.open(() => {}), server.open(() => {})];
  const tabs = await Promise.all(profiles.map(async profile => {
    const ws = socket(server);
    const received: any[] = [];
    ws.on('message', m => received.push(JSON.parse(m.toString())));
    await once(ws, 'open');
    ws.send(JSON.stringify({ op: 'open', ticket: profile.ticket }));
    for (let i = 0; i < 100 && received.length < 2; i++) await delay(10);
    assert.equal(received.length, 2);
    const [hello, state] = received;
    assert.equal(hello.defaultStrength, 'maximum');
    assert.equal(state.opponent, 'maximum');
    return { ws, received, grant: { op: 'claim', tab: hello.tab, binding: hello.binding, room: state.room,
      request: state.request, seat: 'p1', proof: { view: state.view, legal: state.legal } } };
  }));
  const first = tabs[0], second = tabs[1];
  await assert.rejects(profiles[1].handle(first.grant), /Unknown tab/);
  await assert.rejects(profiles[0].handle({ ...first.grant, binding: 'old' }), /current room/);
  const claim = await profiles[0].handle(first.grant) as { key: string };
  const proposal = await profiles[0].handle({ ...first.grant, op: 'suggest', key: claim.key,
    strength: 'eco', execute: true }) as { action: string; permit: string };
  first.ws.send(JSON.stringify({ op: 'choose', request: first.grant.request, room: first.grant.room,
    action: proposal.action, permit: proposal.permit }));
  await once(first.ws, 'message');
  assert.equal(first.received[2].accepted, first.grant.request);
  assert.equal(second.received.length, 2);
  profiles[0].close();
  assert.equal(second.ws.readyState, WebSocket.OPEN);
  assert.equal(server.profiles.size, 1);
  assert(busy.listening);
  profiles[1].close();
  assert.equal(server.profiles.size, 0);
});

test('Stop invalidates a delayed decision even when another controller claims the same turn', async t => {
  let resolve!: () => void;
  const gate = new Promise<void>(done => { resolve = done; });
  const room = new Room(FORMAT, 'p2', 'balanced', format => ({
    async decide(offer) { await gate; return tactical(offer, format); }, stop() {},
  }), () => {}, 9);
  t.after(() => room.close());
  room.setVisible(true);
  const { request, view, legal } = room.snapshot();
  const proof = { view, legal };
  const first = room.claim(request, proof);
  const pending = room.suggest(first, request, proof, 'maximum', true);
  room.release(first);
  const next = room.claim(request, proof);
  assert.notEqual(first, next);
  resolve();
  await assert.rejects(pending, /cancelled/);
  assert.equal(room.snapshot().request, request);
  const suggestion = await room.suggest(next, request, proof, 'maximum', false);
  assert.equal(suggestion.permit, undefined);
});

test('Suggest only shares bounded scores for legal choices and omits private analysis', async t => {
  const replyMoves = [
    { name: 'Dark Pulse', visits: 90, guessedItem: 'unpublished' },
    { name: 'U-turn', visits: 30 },
  ];
  const replyVisits = { move: 113, tera: 33, switch: 4, hidden: 'unpublished' };
  const scripted: Factory = () => ({
    async decide({ legal }) {
      return {
        action: legal[0],
        replyVisits, simulations: 150, replyMoves, samples: [{ item: 'unpublished' }],
        alternatives: [
          { action: legal[0], mean: .8, private: 'unpublished' },
          { action: legal[1], mean: .7 },
          { action: 'switch 13', mean: .5 },
          { action: legal[3], mean: .2 },
        ],
      };
    },
    stop() {},
  });
  const room = new Room(FORMAT, 'p1', 'eco', scripted, () => {}, 35);
  t.after(() => room.close());
  room.setVisible(true);
  const { request, view, legal } = room.snapshot();
  assert(legal && legal.length >= 4);
  const proof = { view, legal };
  const key = room.claim(request, proof);
  const advice = await room.suggest(key, request, proof, 'balanced', false);
  assert.deepEqual(advice.alternatives, [
    { action: legal[0], mean: .8 }, { action: legal[1], mean: .7 },
  ]);
  assert.equal(advice.permit, undefined);
  assert.deepEqual(advice.replyVisits, { move: 113, tera: 33, switch: 4 });
  assert.deepEqual(advice.details, { simulations: 150, moves: [
    { name: 'Dark Pulse', visits: 90 }, { name: 'U-turn', visits: 30 },
  ] });
  assert(!JSON.stringify(advice).includes('unpublished'));
  for (const invalid of [
    { name: 'Dark Pulse', visits: 1 }, { name: 'unpublished', visits: 1 },
    { name: 'Flamethrower', visits: 57 }, { name: 'U-turn', visits: -1 },
    { name: 'U-turn', visits: 1.2 }, { name: 'U-turn', visits: Number.MAX_SAFE_INTEGER },
  ]) {
    replyMoves[1] = invalid;
    assert.equal((await room.suggest(key, request, proof, 'balanced', false)).details, undefined);
  }
  replyMoves[1] = { name: 'U-turn', visits: 30 };
  replyVisits.move++;
  assert.equal((await room.suggest(key, request, proof, 'balanced', false)).details, undefined);
  for (const bad of [-1, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    replyVisits.move = bad;
    assert.equal((await room.suggest(key, request, proof, 'balanced', false)).replyVisits, undefined);
  }
  replyVisits.move = 113;
  const turn = await room.suggest(key, request, proof, 'balanced', true);
  assert(turn.permit);
  assert.equal(turn.alternatives, undefined);
  assert.equal(turn.replyVisits, undefined);
  assert.equal(turn.details, undefined);
});

test('return immediate faint counts only for consistent trials of visible suggestions', () => {
  const legal = ['move 1', 'move 2'];
  const first = { action: legal[0], mean: .6, visits: 8, ownFaints: 2, foeFaints: 7, private: 'hidden' };
  const second = { action: legal[1], mean: .5, visits: 2, ownFaints: 0, foeFaints: 1 };
  const answer = { action: legal[0], alternatives: [first, second], simulations: 10 };
  const shown = advice({ legal }, answer, false);
  assert.deepEqual(shown.alternatives?.map(a => a.immediate), [
    { visits: 8, ownFaints: 2, foeFaints: 7 },
    { visits: 2, ownFaints: 0, foeFaints: 1 },
  ]);
  assert(!JSON.stringify(shown).includes('hidden'));
  assert.equal(advice({ legal }, answer, true).alternatives, undefined);
  for (const bad of [{ visits: 3 }, { visits: 0 }, { ownFaints: NaN }, { foeFaints: 3 },
      { ownFaints: -1 }, { foeFaints: 1.2 }, { action: 'move 1' }]) {
    const result = advice({ legal }, { ...answer, alternatives: [first, { ...second, ...bad }] }, false);
    assert(result.alternatives?.every(row => !row.immediate));
  }
});

test('Windows session data stays under the OS profile and refuses redirected directories', t => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'studio-profile-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = '0123456789ab';
  assert.throws(() => windowsSessionDirectory('', key), /Missing local Windows profile/);
  assert.throws(() => windowsSessionDirectory('relative', key), /Missing local Windows profile/);
  const home = join(dir, 'profile');
  const data = join(home, 'AppData');
  const base = join(data, 'Local');
  const external = join(dir, 'outside');
  mkdirSync(data, { recursive: true });
  mkdirSync(external);
  assert.throws(() => windowsSessionDirectory(home, key), { code: 'ENOENT' });
  symlinkSync(external, base, 'junction');
  assert.throws(() => windowsSessionDirectory(home, key), /Redirected/);
  rmSync(base);
  mkdirSync(base);
  const expected = join(base, 'battle-' + key);
  symlinkSync(external, expected, 'junction');
  assert.throws(() => windowsSessionDirectory(home, key), /Redirected/);
  rmSync(expected);
  assert.equal(windowsSessionDirectory(home, key), expected);
  assert.equal(windowsSessionDirectory(home, key), expected);
});

test('local companion daemon serves framed IPC over Unix sockets and Windows named pipes', async t => {
  const [a, b] = await Promise.all([openCompanion(), openCompanion()]);
  t.after(() => { a.destroy(); b.destroy(); });
  const call = (socket: typeof a, id: number, op = 'team-report') => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('IPC request timed out')), 10_000);
    const onData = decoder(message => {
      if (message.id !== id) return;
      clearTimeout(timer);
      socket.off('data', onData);
      resolve(message);
    });
    socket.once('error', err => { clearTimeout(timer); reject(err); });
    socket.on('data', onData);
    socket.write(frame({ id, op, example: true }));
  });
  const [r1, r2] = await Promise.all([call(a, 1), call(b, 2)]);
  assert.equal(r1.report.format, 'gen9ou');
  assert.equal(r1.report.members.length, 6);
  assert.equal(r2.report.format, 'gen9ou');
  assert.equal(r2.report.members.length, 6);
  const [first, second] = await Promise.all([call(a, 3, 'start'), call(b, 4, 'start')]);
  assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(first.url, second.url);
  assert.notEqual(first.ticket, second.ticket);
});

test('companion client rejects an unrelated listener and daemon rejects unauthenticated callers', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'companion-auth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const makeEndpoint = (name: string) => process.platform === 'win32' ?
    `\\\\.\\pipe\\battle-test-${name}-${randomBytes(8).toString('hex')}` : join(dir, name + '.sock');

  // 1. An unrelated listener sending a spoofed hello proof is rejected without receiving battle data.
  const spoofEndpoint = makeEndpoint('spoof');
  const receivedOps: string[] = [];
  const rogue = createServer(socket => {
    socket.on('data', decoder(message => {
      receivedOps.push(String(message?.op));
      if (message?.op === 'hello') {
        socket.write(frame({ op: 'hello', challenge: randomBytes(32).toString('hex'), proof: '0'.repeat(64) }));
      }
    }));
  });
  rogue.listen(spoofEndpoint);
  await once(rogue, 'listening');
  t.after(() => rogue.close());
  await assert.rejects(connectVerified(spoofEndpoint, randomBytes(32).toString('hex'), 1000),
    /peer verification failed/);
  assert.deepEqual(receivedOps, ['hello']);

  // 2. A silent unrelated listener times out and is destroyed cleanly.
  const silentEndpoint = makeEndpoint('silent');
  const silent = createServer(() => {});
  silent.listen(silentEndpoint);
  await once(silent, 'listening');
  t.after(() => silent.close());
  await assert.rejects(connectVerified(silentEndpoint, randomBytes(32).toString('hex'), 200),
    /timed out/);

  // 3. The real daemon immediately drops unauthenticated callers and wrong HMAC tokens.
  const daemonEndpoint = makeEndpoint('real');
  const secret = randomBytes(32).toString('hex');
  const { ipc, stop } = serve(daemonEndpoint, secret, 400);
  await once(ipc, 'listening');
  t.after(stop);
  const idle = connect(daemonEndpoint);
  t.after(() => { idle.destroy(); });
  await once(idle, 'close', { signal: AbortSignal.timeout(4000) });
  for (const payload of [
    { id: 1, op: 'team-report', example: true },
    { op: 'hello', nonce: randomBytes(32).toString('hex'), auth: 'f'.repeat(64) },
  ]) {
    const raw = connect(daemonEndpoint);
    await once(raw, 'connect');
    const chunks: Buffer[] = [];
    raw.on('data', chunk => chunks.push(chunk));
    const closed = once(raw, 'close');
    raw.write(frame(payload));
    await closed;
    assert.equal(Buffer.concat(chunks).length, 0);
  }

  const partial = connect(daemonEndpoint);
  t.after(() => { partial.destroy(); });
  const replies: string[] = [];
  partial.on('data', decoder(message => replies.push(message.op)));
  const closed = once(partial, 'close', { signal: AbortSignal.timeout(4000) });
  partial.write(frame({ op: 'hello', nonce: randomBytes(32).toString('hex') }));
  partial.write(frame({ op: 'verify', auth: '0'.repeat(64) }));
  await closed;
  assert.deepEqual(replies, ['hello']);
});
