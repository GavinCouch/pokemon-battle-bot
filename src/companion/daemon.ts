import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { bundledEngine, engineFactory } from './engine';
import { LocalServer, type Profile } from './server';
import { decoder, frame } from './native';

export function serve(path: string) {
  process.umask(0o077);
  const binary = bundledEngine();
  const local = new LocalServer(engineFactory(binary), binary ? 'Search' : 'Tactical');
  const connections = new Set<Socket>();
  let ready: Promise<void> | undefined;
  let timer: NodeJS.Timeout;

  function stop() {
    clearTimeout(timer);
    ipc.close();
    for (const socket of connections) socket.destroy();
    local.close();
  }

  const ipc = createServer(socket => {
    clearTimeout(timer);
    connections.add(socket);
    let profile: Profile | undefined;
    let pending = 0;
    const onCall = async (call: any) => {
      const id = call?.id;
      if (!Number.isSafeInteger(id) || pending >= 16) return socket.destroy();
      pending++;
      try {
        if (call.op === 'start') {
          ready ??= local.start().catch(error => { ready = undefined; throw error; });
          await ready;
          if (socket.destroyed) return;
          profile ??= local.open(() => socket.end());
        }
        assert(profile, 'Click Start Bot first');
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
      profile?.close();
      if (!connections.size) timer = setTimeout(stop, 1250);
    });
  });
  ipc.listen(path);
  timer = setTimeout(stop, 15_000);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (require.main === module) serve(process.argv[2]);
