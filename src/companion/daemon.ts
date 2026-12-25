import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { bundledEngine, engineFactory } from './engine';
import { LocalServer, type Profile } from './server';
import { exampleTeam, teamReport } from './team';
import { WebsiteBattle } from './website';
import { decoder, frame, handshakeToken, verifyToken } from './native';

const HEX64 = /^[0-9a-f]{64}$/;

export function serve(path: string, secret = process.env.BATTLE_IPC_SECRET) {
  delete process.env.BATTLE_IPC_SECRET;
  assert(typeof secret === 'string' && HEX64.test(secret), 'Missing companion IPC secret');
  if (process.platform !== 'win32') process.umask(0o077);
  const bundle = bundledEngine();
  const factory = engineFactory(bundle);
  let local: LocalServer | undefined;
  const connections = new Set<Socket>();
  let ready: Promise<void> | undefined;
  let timer: NodeJS.Timeout;

  function stop() {
    clearTimeout(timer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    ipc.close();
    for (const socket of connections) socket.destroy();
    local?.close();
  }

  const ipc = createServer(socket => {
    clearTimeout(timer);
    connections.add(socket);
    let profile: Profile | undefined;
    let battle: WebsiteBattle | undefined;
    let authenticated = false;
    let pending = 0;
    const onCall = async (call: any) => {
      if (!authenticated) {
        const nonce = call?.nonce;
        if (call?.op !== 'hello' || typeof nonce !== 'string' || !HEX64.test(nonce) ||
            !verifyToken(call.auth, handshakeToken(secret, 'client', nonce))) {
          return socket.destroy();
        }
        authenticated = true;
        if (!socket.destroyed) {
          socket.write(frame({ op: 'hello', proof: handshakeToken(secret, 'daemon', nonce) }));
        }
        return;
      }
      const id = call?.id;
      if (!Number.isSafeInteger(id) || pending >= 16) return socket.destroy();
      pending++;
      try {
        if (call.op === 'team-report') {
          const example = call.example === true ? exampleTeam() : undefined;
          const report = teamReport(example ?? call.text, call.slot);
          socket.write(frame({ id, report, example }));
          return;
        }
        if (call.op === 'site-open') {
          assert(!battle, 'Release the previous Showdown room first');
          const pending = new WebsiteBattle(call.seat, factory, bundle);
          battle = pending;
          try {
            const result = await pending.start();
            if (battle === pending && !socket.destroyed) socket.write(frame({ id, ...result }));
          } catch (error) {
            pending.close();
            if (battle === pending) battle = undefined;
            throw error;
          }
          return;
        }
        if (call.op === 'site-close' || call.op === 'site-pause' || call.op === 'site-think') {
          assert(battle && battle.key === call.key, 'Select the Showdown room again');
          if (call.op === 'site-think') {
            const result = await battle.think(call.snapshot, call.strength, call.execute);
            if (!socket.destroyed) socket.write(frame({ id, ...result }));
            return;
          }
          if (call.op === 'site-close') {
            battle.close();
            battle = undefined;
          } else {
            battle.pause();
          }
          if (!socket.destroyed) socket.write(frame({ id, ok: true }));
          return;
        }
        if (call.op === 'start') {
          local ??= new LocalServer(factory, bundle?.title ?? 'Tactical', bundle);
          ready ??= local.start().catch(error => { ready = undefined; throw error; });
          await ready;
          if (socket.destroyed) return;
          profile ??= local.open(() => socket.end());
        }
        assert(profile, 'Start local practice first');
        const result = await profile.handle(call);
        if (!socket.destroyed) socket.write(frame({ id, ...result }));
      } catch (error) {
        if (!socket.destroyed) socket.write(frame({ id, error: String((error as Error).message).slice(0, 320) }));
      } finally { pending--; }
    };
    const read = decoder(call => { void onCall(call); });
    socket.on('data', chunk => {
      try { read(chunk); } catch { socket.destroy(); }
    });
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      connections.delete(socket);
      battle?.close();
      profile?.close();
      if (!connections.size) timer = setTimeout(stop, 1250);
    });
  });
  ipc.listen(path);
  timer = setTimeout(stop, 15_000);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return { ipc, stop };
}

if (require.main === module) serve(process.argv[2]);
