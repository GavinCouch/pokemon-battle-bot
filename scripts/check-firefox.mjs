// Use WebDriver with a fresh local profile to test native messaging from
// Firefox's actual toolbar popup. No system profile or login is used.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { once } from 'node:events';

const { values } = parseArgs({
  options: {
    format: { type: 'string', default: 'gen9randombattle' },
    showdown: { type: 'string' },
    history: { type: 'boolean' },
    client: { type: 'string' },
    seat: { type: 'string' },
    seed: { type: 'string' },
    app: { type: 'string' },
    browser: { type: 'string' },
    driver: { type: 'string' },
    'missing-helper': { type: 'boolean' },
    quick: { type: 'boolean' },
  },
});
assert(values.app && values.browser && values.driver, 'Pass --app, --browser and --driver');
const app = resolve(values.app, 'Contents');
const extension = join(app, 'Resources/Firefox');
const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json')));
const addon = manifest.browser_specific_settings.gecko.id;
const studio = join(app, 'MacOS/Studio');
const home = mkdtempSync(join(tmpdir(), 'studio-ff-'));
const host = join(home, 'Library/Application Support/Mozilla');
const identifier = 'element-6066-11e4-a52e-4f735466cecf';
const profileEnv = {
  ...process.env,
  HOME: home,
  CFFIXED_USER_HOME: home,
  TMPDIR: home,
  MOZ_HEADLESS: '1',
};
let server, session, address;
const request = async (url, body, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(address + url, {
    method,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45000),
  });
  const { value } = await res.json();
  if (!res.ok) throw Error(method + ' ' + url + ' ' + value.error + ' ' + value.message);
  return value;
};
const wd = (path, ...args) => request('/session/' + session + '/' + path, ...args);
async function until(call, label, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const answer = await call();
    if (answer) return answer;
    await delay(80);
  }
  throw Error(label);
}
const script = (source, ...args) => wd('execute/sync', { script: source, args });
const firefoxUI = () => wd('moz/context', { context: 'chrome' });
const content = () => wd('moz/context', { context: 'content' });
const find = async (query) => (await wd('elements', { using: 'css selector', value: query }))[0];
const click = async (query) => {
  const el = await until(() => find(query), 'Missing ' + query);
  await wd('element/' + el[identifier] + '/click', {});
};
async function pressKey(key) {
  await wd('actions', {
    actions: [
      {
        type: 'key',
        id: 'keys',
        actions: [
          { type: 'keyDown', value: key },
          { type: 'keyUp', value: key },
        ],
      },
    ],
  });
}
async function popup(tabs) {
  await firefoxUI();
  try {
    if (
      await script("return document.querySelector('#unified-extensions-button').hasAttribute('open')")
    ) {
      await pressKey('\uE00C');
      await delay(250);
    }
    await click('#unified-extensions-button');
    const button = '#' + addon.replace(/[^a-z0-9_-]/g, '_') + '-BAP';
    await until(
      () => script('return document.querySelector(arguments[0])?.getBoundingClientRect().width', button),
      'Toolbar unavailable',
    );
    await delay(300);
    await click(button);
    const url = await until(
      () =>
        script(
          `return document.querySelector('.webextension-popup-browser')?.currentURI?.spec?.startsWith('moz-extension:') && document.querySelector('.webextension-popup-browser').currentURI.spec`,
        ),
      'No Firefox popup',
    );
    assert.equal(new URL(url).pathname, '/popup.html');
    await delay(450);
    if (tabs === null) {
      await pressKey('\uE00C');
      await delay(250);
      return url;
    }
    // Firefox renders the popup in its own process. Enter it by keyboard,
    // then use the ordinary tab order of the visible controls.
    await pressKey('\uE004');
    await until(
      () => script("return document.activeElement.classList.contains('webextension-popup-browser')"),
      'Could not focus popup',
    );
    await delay(200);
    for (let i = 0; i < tabs; i++) {
      await pressKey('\uE004');
      await delay(70);
    }
    await pressKey('\uE007');
    await delay(650);
    if (
      await script(
        "return !!document.querySelector('.webextension-popup-browser')?.getBoundingClientRect().width",
      )
    ) {
      await pressKey('\uE00C');
      await delay(250);
    }
    return url;
  } finally {
    await content();
  }
}
const shown = (q) =>
  script(
    'const e = document.querySelector(arguments[0]);return Boolean(e && !e.hidden && e.getClientRects().length)',
    q,
  );
const requestId = () => script('return document.querySelector("#battle")?.dataset.request');
const ready = () => until(() => shown('#battle[data-phase=ready]'), 'Client unavailable', 30000);
const textOf = (q) => script('return document.querySelector(arguments[0])?.innerText', q);
const ctl = (id) => '#controller [data-id="' + id + '"]';
const button = (id) => click(ctl(id));
const claim = async () => {
  await popup(2);
  await until(() => shown(ctl('suggest')), 'Missing controller');
};
const windows = () => wd('window/handles');
const select = (id, value) => click(id + ' option[value="' + value + '"]');
const focus = (handle) => wd('window', { handle });
async function reacquire() {
  await wd('refresh', {});
  await ready();
  assert(!(await shown('#controller')));
}

async function check() {
  if (!values['missing-helper']) {
    execFileSync(studio, ['--register-firefox', host], { env: profileEnv });
    const json = JSON.parse(
      readFileSync(join(host, 'NativeMessagingHosts/com.gavincouch.battlestudio.json')),
    );
    assert.deepEqual(json.allowed_extensions, [addon]);
    assert.equal(json.path, studio);
  }
  // The chrome context is needed for the toolbar. Restrict the driver
  // to loopback, an ephemeral port, a disposable home and headless Firefox.
  server = spawn(
    resolve(values.driver),
    ['--allow-system-access', '--host', '127.0.0.1', '--port', '0'],
    { env: profileEnv, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let logs = '';
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (chunk) => {
      logs = (logs + chunk).slice(-3000);
      const port = logs.match(/Listening on 127\.0\.0\.1:(\d+)/)?.[1];
      if (!address && port) address = 'http://127.0.0.1:' + port;
    });
  server.on('error', (e) => console.error(e.message));
  try {
    await until(() => address, 'Could not start geckodriver');
    const value = await request('/session', {
      capabilities: {
        alwaysMatch: {
          browserName: 'firefox',
          ...(values.showdown && { webSocketUrl: true }),
          'moz:firefoxOptions': {
            binary: resolve(values.browser),
            args: ['-headless'],
            prefs: {
              // WebDriver BiDi supplies local fixtures before any HTTP(S)
              // traffic. A closed loopback proxy blocks missed requests.
              ...(values.showdown && {
                'network.proxy.type': 1,
                'network.proxy.http': '127.0.0.1',
                'network.proxy.http_port': 9,
                'network.proxy.ssl': '127.0.0.1',
                'network.proxy.ssl_port': 9,
                'network.proxy.failover_direct': false,
                'network.dns.disablePrefetch': true,
                'network.trr.mode': 5,
                'network.http.http3.enable': false,
                'network.prefetch-next': false,
                'network.predictor.enabled': false,
                'dom.serviceWorkers.enabled': false,
              }),
              'browser.startup.page': 0,
              'browser.download.folderList': 2,
              'browser.download.dir': join(home, 'files'),
              'browser.newtabpage.enabled': false,
              'browser.shell.checkDefaultBrowser': false,
              'extensions.getAddons.showPane': false,
            },
          },
        },
      },
    });
    session = value.sessionId;
    console.log('Firefox', value.capabilities.browserVersion);
    await wd('window/rect', { width: 1350, height: 940 });
    const installed = await wd('moz/addon/install', { path: extension, temporary: true });
    assert.equal(installed, addon);
    if (values.showdown) {
      const { offlineFirefox } = await import('./check-firefox-showdown.mjs');
      return await offlineFirefox({ values, ws: value.capabilities.webSocketUrl, wd, script, popup, until, windows });
    }
    const blank = await wd('window');
    const popupAddress = await popup(1);
    if (values['missing-helper']) {
      await delay(800);
      assert.equal((await windows()).length, 1);
      await wd('url', { url: popupAddress });
      await until(
        async () => (await textOf('#error'))?.includes('install its helper'),
        'No setup message',
      );
      assert.equal(await textOf('#start'), 'Retry');
      console.log('Missing host gives setup guidance');
      return;
    }
    const client = await until(
      async () => (await windows()).find((handle) => handle !== blank),
      'Failed to launch the local client',
      25000,
    );
    await wd('window', { handle: client });
    await ready();
    const base = await wd('url');
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(await shown('#controller'), false);
    console.log('Cold launch without control');
    const initial = await requestId();
    await popup(1);
    assert.equal((await windows()).length, 2);
    assert.equal(await wd('url'), base);
    await claim();
    await button('suggest');
    await until(() => textOf('#controller output'), 'No suggestion', 15000);
    assert.equal(await requestId(), initial);
    console.log('Suggested without executing');
    await button('once');
    await until(async () => (await requestId()) !== initial, 'No move was played');
    await ready();
    console.log('Played one action', await textOf('#controller p'));
    const advanced = await requestId();
    assert.equal(await textOf('#controller p'), 'Paused');
    const canCancel =
      (await shown('#controller select')) &&
      (await script("return document.querySelectorAll('#actions button').length > 1"));
    if (canCancel) {
      await select('#controller select', 'maximum');
      await button('once');
      await until(async () => (await textOf('#controller p')) === 'Thinking…', 'No pending search');
    }
    await button('stop');
    await until(async () => !(await shown('#controller')), 'Stop did not release the controller');
    if (canCancel) {
      await delay(3400);
      assert.equal(await requestId(), advanced);
      console.log('Stop cancelled the pending search');
    }
    if (values.quick) return;
    await reacquire();
    await script('document.querySelector("#actions button").dataset.action="move 99"');
    await popup(2);
    assert(!(await shown('#controller')));
    await reacquire();
    await script('document.querySelector("#battle").dataset.endpoint="wss://example.invalid/battle"');
    await popup(2);
    assert(!(await shown('#controller')));
    await reacquire();
    await claim();
    await click('#extra');
    const other = await until(
      async () => (await windows()).find((h) => h !== blank && h !== client),
      'No second tab',
    );
    await focus(other);
    await ready();
    const untouched = await requestId();
    assert(!(await shown('#controller')));
    await focus(client);
    assert.equal(await requestId(), advanced);
    await button('auto');
    await until(async () => (await requestId()) !== advanced, 'Autoplay did not move');
    await ready();
    await click('#actions button');
    await until(async () => (await textOf('#controller p')) === 'Paused', 'Manual takeover failed');
    await ready();
    const afterManual = await requestId();
    await delay(1100);
    assert.equal(afterManual, await requestId());
    await focus(other);
    await delay(700);
    assert.equal(untouched, await requestId());
    assert(!(await shown('#controller')));
    await wd('window', undefined, 'DELETE');
    await focus(client);
    console.log(
      'Remote endpoint and changed controls refused, manual takeover and tab isolation passed',
    );
    await click('#new');
    await select('#seat', 'p2');
    await select('#rules', values.format);
    if (values.format === 'gen9ou') await select('#selection', 'p2');
    await click('#create .primary');
    await until(() => shown('#battle[data-seat=p2]'), 'Missing new room');
    await ready();
    assert(!(await shown('#controller button')));
    assert.match(await textOf('#controller p'), /Control ended/);
    await claim();
    if (await shown('#controller select')) await select('#controller select', 'eco');
    // Validate each controller click against the current player offer. Keep
    // only totals in the page and discard request identifiers on navigation.
    await script(`
      const seen = new Set();
      const counts = {clicked:0, forced:0, tera:0, invalid:0};
      const panel = document.querySelector('#battle');
      document.addEventListener('click', event => {
        const el = event.target.closest('#actions button[data-action]');
        if (!el || event.isTrusted) return;
        const {request, seat, phase, proof} = panel.dataset;
        const {view, legal} = JSON.parse(proof);
        if (phase !== 'ready' || seat !== 'p2' || seen.has(request) ||
            !legal.includes(el.dataset.action)) counts.invalid++;
        seen.add(request);
        counts.clicked++;
        if (view.request.forceSwitch) counts.forced++;
        if (el.dataset.action.includes(' terastallize')) counts.tera++;
        document.documentElement.dataset.clickCheck = JSON.stringify(counts);
      }, true);
    `);
    console.log('Playing', values.format, await textOf('#strength'));
    await button('auto');
    await until(() => shown('#battle[data-phase=ended]'), 'Game did not finish', 210000);
    const result = await textOf('#result');
    assert.match(result, /\d+ turns/);
    assert(!(await shown('#error')));
    const counts = await script('return JSON.parse(document.documentElement.dataset.clickCheck)');
    assert(counts.clicked > 0 && counts.invalid === 0);
    console.log('Finished Player 2', result, counts);
    await click('#tabs button');
    await ready();
    assert.equal(await requestId(), afterManual);
    await claim();
    await reacquire();
    assert.equal(await requestId(), afterManual);
    await click('#new');
    await select('#seat', 'watch');
    await click('#create .primary');
    await until(() => shown('#battle[data-seat=watch]'), 'Missing spectator room');
    await popup(2);
    assert(!(await shown('#controller')));
    assert(!(await shown('#actions button')));
    console.log('First room unaffected, reload released control and spectator mode refused');
    await popup(3);
    await until(() => shown('#battle[data-phase=disconnected]'), 'Failed to disconnect');
    console.log('Local session ended');
  } catch (e) {
    console.error(
      logs
        .split('\n')
        .filter((l) => !/WebDriver BiDi|RemoteAgent/.test(l))
        .slice(-6)
        .join('\n'),
    );
    throw e;
  }
}

try {
  await check();
} finally {
  if (session) await request('/session/' + session, undefined, 'DELETE').catch(() => {});
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 175 });
  } catch (e) {
    // macOS can recreate these folders for a new home as the process exits.
    // Fail if anything else, including the profile or host registration, remains.
    const folders = new Set(['Downloads', 'Documents', 'Desktop']);
    const remaining = readdirSync(home, { withFileTypes: true });
    if (e.code !== 'ENOTEMPTY' || remaining.some(f => !f.isDirectory() || !folders.has(f.name))) throw e;
    console.warn('Temporary home retains standard macOS folders', remaining.map(f => f.name));
  }
}
