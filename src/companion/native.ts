import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { REVISION } from '../data';

export const origin = 'chrome-extension://hnkdneieeochebeomaimnfekbmmjpcgo/';

export const firefoxId = 'battle-studio@gavincouch.local';

const HEX64 = /^[0-9a-f]{64}$/;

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

export function handshakeToken(secret: string, role: 'client' | 'daemon', nonce: string, challenge: string) {
  assert(HEX64.test(secret) && HEX64.test(nonce) && HEX64.test(challenge), 'Invalid handshake parameter');
  return createHmac('sha256', secret).update(role + ':' + nonce + ':' + challenge).digest('hex');
}

export function verifyToken(actual: unknown, expected: string): boolean {
  if (typeof actual !== 'string' || !HEX64.test(actual) || !HEX64.test(expected)) return false;
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

// Verify the peer holds the per-session secret via mutual HMAC-SHA256 challenge
// before forwarding any private battle data over the socket or named pipe.
export function connectVerified(path: string, secret: string, timeoutMs = 2500): Promise<Socket> {
  assert(HEX64.test(secret), 'Invalid companion session secret');
  return new Promise((resolveSocket, reject) => {
    const socket = connect(path);
    const nonce = randomBytes(32).toString('hex');
    let buffer: Buffer = Buffer.alloc(0);
    let settled = false;
    const timer = setTimeout(() => fail(Error('Companion peer verification timed out')), timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
      socket.off('connect', onConnect);
    }
    function fail(error: Error) {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(error);
    }
    function onError(err: Error) { fail(err); }
    function onClose() { fail(Error('Companion closed before peer verification')); }
    function onConnect() {
      socket.write(frame({ op: 'hello', nonce }));
    }
    function onData(chunk: Buffer) {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt32LE();
      if (length === 0 || length > 4096) return fail(Error('Invalid companion handshake frame'));
      if (buffer.length < 4 + length) return;
      if (buffer.length > 4 + length) return fail(Error('Unexpected data during companion handshake'));
      let message: any;
      try {
        message = JSON.parse(buffer.subarray(4, 4 + length).toString('utf8'));
      } catch {
        return fail(Error('Malformed companion handshake reply'));
      }
      const challenge = message?.challenge;
      if (message?.op !== 'hello' || typeof challenge !== 'string' || !HEX64.test(challenge) ||
          !verifyToken(message.proof, handshakeToken(secret, 'daemon', nonce, challenge))) {
        return fail(Error('Companion peer verification failed'));
      }
      // The proof and any subsequent RPC frames arrive in order on this socket.
      socket.write(frame({ op: 'verify', auth: handshakeToken(secret, 'client', nonce, challenge) }));
      settled = true;
      cleanup();
      resolveSocket(socket);
    }
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.once('connect', onConnect);
    socket.on('data', onData);
  });
}

async function tryVerifiedConnect(path: string, secret: string): Promise<Socket | null> {
  try {
    return await connectVerified(path, secret);
  } catch {
    return null;
  }
}

function sessionKey() {
  if (process.platform === 'win32') {
    const user = userInfo().username + '\0' + (process.env.USERDOMAIN ?? '');
    return createHash('sha256').update('ipc-v2:').update(__dirname + '\0' + REVISION + '\0' + user).digest('hex').slice(0, 12);
  }
  return createHash('sha256').update('ipc-v2:').update(__dirname + REVISION).digest('hex').slice(0, 12);
}

// Use the OS account's profile, never TEMP, USERPROFILE or LOCALAPPDATA.
// Windows inherits directory permissions from the parent. Refuse redirected
// or missing parents rather than putting the session secret in shared temp.
export function windowsSessionDirectory(home: string, key: string) {
  assert(home && isAbsolute(home) && resolve(home) !== parse(home).root, 'Missing local Windows profile');
  assert(/^[0-9a-f]{12}$/.test(key), 'Invalid session key');
  const profile = realpathSync.native(home);
  if (process.platform === 'win32') {
    assert(/^[a-z]:\\/i.test(profile) && profile !== parse(profile).root, 'Missing local Windows profile');
  }
  function checkDirectory(path: string) {
    const status = lstatSync(path);
    assert(status.isDirectory() && !status.isSymbolicLink() &&
      realpathSync.native(path).toLowerCase() === path.toLowerCase(), 'Redirected companion directory');
  }
  const data = join(profile, 'AppData');
  const base = join(data, 'Local');
  checkDirectory(data);
  checkDirectory(base);
  const path = join(base, 'battle-' + key);
  try { mkdirSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  checkDirectory(path);
  return path;
}

function privateDirectory(key: string) {
  if (process.platform === 'win32') return windowsSessionDirectory(userInfo().homedir, key);
  const path = join(tmpdir(), 'battle-' + key);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  assert(stat.isDirectory() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0,
    'Session folder is not private');
  return path;
}

interface SessionRecord {
  endpoint: string;
  secret: string;
}

function readSession(file: string, expectedEndpoint: RegExp | string): SessionRecord | null {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof raw?.endpoint !== 'string' || typeof raw?.secret !== 'string' || !HEX64.test(raw.secret)) {
      return null;
    }
    const ok = typeof expectedEndpoint === 'string' ? raw.endpoint === expectedEndpoint :
      expectedEndpoint.test(raw.endpoint);
    return ok ? { endpoint: raw.endpoint, secret: raw.secret } : null;
  } catch {
    return null;
  }
}

function writeSession(file: string, session: SessionRecord) {
  const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
  writeFileSync(tmp, JSON.stringify(session) + '\n', { flag: 'wx', mode: 0o600 });
  try { renameSync(tmp, file); }
  catch (error) {
    try { unlinkSync(tmp); } catch { /* best effort */ }
    throw error;
  }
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

// A per-user, authenticated IPC endpoint (private Unix socket on POSIX,
// randomized per-session named pipe on Windows) lets browser profiles share one
// local companion. Both sides verify a per-session secret via HMAC-SHA256
// before forwarding any battle data.
export async function openCompanion() {
  const key = sessionKey();
  const dir = privateDirectory(key);
  const win = process.platform === 'win32';
  const sessionFile = join(dir, 'session.json');
  const launcher = join(dir, 'launch.lock');
  const posixPath = join(dir, 'local.sock');
  const expectedEndpoint: RegExp | string = win ?
    new RegExp('^\\\\\\\\\\.\\\\pipe\\\\battle-' + key + '-[0-9a-f]{32}$') : posixPath;
  if (!win) assert(Buffer.byteLength(posixPath) < 104, 'The temporary socket path is too long');

  const connectExisting = async () => {
    const existing = readSession(sessionFile, expectedEndpoint);
    if (!existing) return null;
    return tryVerifiedConnect(existing.endpoint, existing.secret);
  };

  for (let i = 0; i < 300; i++) {
    const live = await connectExisting();
    if (live) return live;
    if (!lock(launcher)) {
      await delay(40);
      continue;
    }
    try {
      const again = await connectExisting();
      if (again) return again;
      const secret = randomBytes(32).toString('hex');
      const endpoint = win ? `\\\\.\\pipe\\battle-${key}-${randomBytes(16).toString('hex')}` : posixPath;
      if (!win) {
        try {
          assert(lstatSync(endpoint).isSocket(), 'Unexpected file in the session folder');
          unlinkSync(endpoint);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }
      const child = spawn(process.execPath, [join(__dirname, 'daemon.js'), endpoint], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, BATTLE_IPC_SECRET: secret },
      });
      child.unref();
      for (let attempt = 0; attempt < 200; attempt++) {
        await delay(40);
        const socket = await tryVerifiedConnect(endpoint, secret);
        if (socket) {
          try { writeSession(sessionFile, { endpoint, secret }); }
          catch (error) { socket.destroy(); throw error; }
          return socket;
        }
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
