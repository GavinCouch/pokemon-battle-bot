// Exercise the same executable the browsers launch, without touching
// a user's browser configuration. No protocol bytes are printed to stdout.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import native from '../dist/src/companion/native.js';

const app = resolve(process.argv[2], 'Contents/MacOS/Studio');
const children = new Set();
async function open(args = [native.origin]) {
  const child = spawn(app, args, { stdio: ['pipe', 'pipe', 'pipe'] });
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

const profile = mkdtempSync(resolve(tmpdir(),'studio-registration-'));
const firefox = resolve(profile, 'NativeMessagingHosts/com.gavincouch.battlestudio.json');
try {
  const register = flag => spawnSync(app, [flag,profile], {encoding:'utf8'});
  assert.equal(register('--register-firefox').status,0);
  const manifest = JSON.parse(readFileSync(firefox));
  assert.deepEqual(manifest.allowed_extensions,[native.firefoxId]);
  assert.equal(manifest.allowed_origins,undefined);
  assert.equal(manifest.path,app);
  for (const args of [[firefox,'unknown@local.test'], [firefox + '.bak',native.firefoxId]]) {
    assert.equal(spawnSync(app,args).status,64);
  }
  const denied = spawn(app, ['chrome-extension://unapproved/'], { stdio: 'ignore' });
  assert.equal((await once(denied, 'exit'))[0], 64);
  const [a, b] = await Promise.all([open(), open([firefox,native.firefoxId])]);
  assert.equal(a.url, b.url);
  assert.notEqual(a.ticket, b.ticket);
  assert.match(a.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  await a.close();
  await delay(1500);
  assert((await fetch(b.url, { signal: AbortSignal.timeout(2000) })).ok);
  await b.close();
  await delay(1800);
  await assert.rejects(fetch(a.url, { signal: AbortSignal.timeout(2000) }));
  assert.equal(register('--remove-firefox').status,0);
  assert(!existsSync(firefox));
  console.log('Origin checks, Chrome and Firefox sharing a service, session reuse and last-session shutdown passed');
} finally {
  for (const child of children) child.kill();
  rmSync(profile,{recursive:true,force:true});
}
