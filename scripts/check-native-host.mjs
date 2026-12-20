// Exercise the same executable the two browsers launch, without touching
// a user's browser configuration. No protocol bytes are printed to stdout.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import native from '../dist/src/companion/native.js';

const app = resolve(process.argv[2], 'Contents/MacOS/Studio');
const children = new Set();
async function open() {
  const child = spawn(app, [native.origin], { stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  const errors = [];
  child.stderr.on('data', chunk => errors.push(chunk.toString()));
  const call = id => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Startup timed out ' + errors.join(''))), 18000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Host exited early ' + errors.join('')));
    });
    const read = native.decoder(message => {
      clearTimeout(timer);
      child.stdout.off('data', read);
      if (message.id === id && message.engine === 'ready' && message.server === 'ready') resolve(message);
      else reject(Error(message.error ?? 'Malformed startup response'));
    });
    child.stdout.on('data', read);
    child.stdin.write(native.frame({ op: 'start', id }));
  });
  const start = await call(1);
  const again = await call(2);
  assert.deepEqual({ ...start, id: 2 }, again);
  const close = async () => {
    child.stdin.end();
    await once(child, 'exit');
    children.delete(child);
  };
  return { ...start, close };
}

try {
  const denied = spawn(app, ['chrome-extension://unapproved/'], { stdio: 'ignore' });
  assert.equal((await once(denied, 'exit'))[0], 64);
  const [a, b] = await Promise.all([open(), open()]);
  assert.equal(a.url, b.url);
  assert.notEqual(a.ticket, b.ticket);
  assert.match(a.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  await a.close();
  await delay(1500);
  assert((await fetch(b.url, { signal: AbortSignal.timeout(2000) })).ok);
  await b.close();
  await delay(1800);
  await assert.rejects(fetch(a.url, { signal: AbortSignal.timeout(2000) }));
  console.log('Origin checks, simultaneous startup, session reuse and last-session shutdown passed');
} finally {
  for (const child of children) child.kill();
}
