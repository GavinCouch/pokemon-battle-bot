import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { REVISION } from '../data';

export const origin = 'chrome-extension://hnkdneieeochebeomaimnfekbmmjpcgo/';

export const firefoxId = 'battle-studio@gavincouch.local';

export function frame(message: unknown) {
  const body = Buffer.from(JSON.stringify(message));
  assert(body.length <= 1_048_576, 'Oversized native reply');
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(body.length);
  return Buffer.concat([prefix, body]);
}

export function decoder(receive: (message: any) => void) {
  let buffer: Buffer = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE();
      assert(length > 0 && length <= 4_194_304, 'Invalid native message length');
      if (buffer.length < 4 + length) return;
      const message = JSON.parse(buffer.subarray(4, 4 + length).toString('utf8'));
      buffer = buffer.subarray(4 + length);
      receive(message);
    }
  };
}

function tryConnect(path: string): Promise<Socket | null> {
  return new Promise(resolve => {
    const client = connect(path);
    const fail = () => { client.destroy(); resolve(null); };
    client.once('error', fail);
    client.once('connect', () => { client.off('error', fail); resolve(client); });
  });
}

function sessionKey() {
  return createHash('sha256').update(__dirname + REVISION).digest('hex').slice(0, 12);
}

function privateDirectory(key: string) {
  const path = join(tmpdir(), 'battle-' + key);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (process.platform === 'win32') {
    assert(stat.isDirectory(), 'Session folder is not a directory');
  } else {
    assert(stat.isDirectory() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0,
      'Session folder is not private');
  }
  return path;
}

function lock(path: string) {
  try {
    writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    try {
      const pid = Number(readFileSync(path, 'utf8'));
      if (pid > 0) process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        try { unlinkSync(path); } catch { /* another launcher recovered it */ }
      }
    }
    return false;
  }
}

// A per-install, private IPC endpoint (Unix socket on POSIX, named pipe on
// Windows) lets browser profiles share one local companion. The launch lock
// protects startup even on simultaneous clicks.
export async function openCompanion() {
  const key = sessionKey();
  const dir = privateDirectory(key);
  const win = process.platform === 'win32';
  const path = win ? `\\\\.\\pipe\\battle-${key}` : join(dir, 'local.sock');
  const launcher = join(dir, 'launch.lock');
  if (!win) assert(Buffer.byteLength(path) < 104, 'The temporary socket path is too long');
  for (let i = 0; i < 300; i++) {
    const live = await tryConnect(path);
    if (live) return live;
    if (!lock(launcher)) {
      await delay(40);
      continue;
    }
    try {
      const again = await tryConnect(path);
      if (again) return again;
      if (!win) {
        try {
          assert(lstatSync(path).isSocket(), 'Unexpected file in the session folder');
          unlinkSync(path);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }
      const child = spawn(process.execPath, [join(__dirname, 'daemon.js'), path],
        { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      for (let attempt = 0; attempt < 200; attempt++) {
        await delay(40);
        const socket = await tryConnect(path);
        if (socket) return socket;
        if (child.exitCode !== null) break;
      }
      throw Error('The local companion could not start');
    } finally {
      try { unlinkSync(launcher); } catch { /* already removed */ }
    }
  }
  throw Error('Timed out opening the local companion');
}

async function main() {
  assert(process.argv[2] === origin || process.argv[2] === firefoxId, 'Unknown browser extension');
  const socket = await openCompanion();
  socket.on('error', () => socket.destroy());
  process.stdout.on('error', () => socket.destroy());
  process.stdin.on('error', () => socket.destroy());
  process.stdin.pipe(socket).pipe(process.stdout);
  socket.once('close', () => { process.stdin.destroy(); });
}

if (require.main === module) {
  main().catch(error => {
    process.stdout.write(frame({ error: (error as Error).message }));
    process.exitCode = 1;
  });
}
