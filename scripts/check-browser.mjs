// End-to-end test on a disposable profile, using the packaged native bridge.
// The CLI cannot drive a toolbar popup. Use Chromium's extension test command
// and its DOM/input interfaces for that popup, then Playwright for the tab.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: {
  history: { type: 'boolean' }, team: { type: 'boolean' }, supplied: { type: 'boolean' }, 'expect-details': { type: 'boolean' }, 'join-turn': { type: 'string' }, guards: { type: 'boolean' }, showdown: { type: 'string' }, 'dev-extension': { type: 'boolean' }, client: { type: 'string' }, seat: { type: 'string' }, seed: { type: 'string' },
  format: { type: 'string', default: 'gen9randombattle' },
  app: { type: 'string' }, browser: { type: 'string' }, capture: { type: 'string' },
  'missing-helper': { type: 'boolean' }, quick: { type: 'boolean' }, 'expected-engine': { type: 'string' },
} });
assert(values.app && values.browser, 'Pass the --app path and the --browser executable');
const app = resolve(values.app, 'Contents');
const extension = values['dev-extension'] ? resolve('extension') : join(app, 'Resources/Extension');
const studio = join(app, 'MacOS/Studio');
const id = 'hnkdneieeochebeomaimnfekbmmjpcgo';
const home = mkdtempSync(join(tmpdir(), 'studio-profile-'));
const brave = values.browser.endsWith('/Brave Browser');
const profile = brave ? join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser') :
  join(home, 'browser');
const popupUrl = 'chrome-extension://' + id + '/popup.html';
let ctx, browser;
const faults = [];
async function until(get, why, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await get();
    if (value) return value;
    await delay(60);
  }
  throw Error(why);
}

async function popup(page, selector, errorText) {
  await page.bringToFront();
  const list = async type => (await browser.send('Target.getTargets', { filter: [{ type }] })).targetInfos;
  const tab = await until(async () => (await list('tab')).find(t => t.url === page.url()), 'No matching tab');
  await browser.send('Extensions.triggerAction', { id, targetId: tab.targetId });
  const target = await until(async () => (await list('page')).find(t => t.url === popupUrl), 'Popup did not open');
  await delay(280);
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let next = 0;
  const pending = new Map();
  const receive = ev => {
    if (ev.sessionId !== sessionId) return;
    const msg = JSON.parse(ev.message);
    pending.get(msg.id)?.(msg);
  };
  browser.on('Target.receivedMessageFromTarget', receive);
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const seq = ++next;
      const timeout = setTimeout(() => reject(Error('Popup command timed out ' + method)), 2200);
      pending.set(seq, answer => {
        clearTimeout(timeout);
        pending.delete(seq);
        if (answer.error) reject(Error(answer.error.message));
        else resolve(answer.result);
      });
      browser.send('Target.sendMessageToTarget', {
        sessionId, message: JSON.stringify({ id: seq, method, params }),
      }).catch(error => {
        clearTimeout(timeout);
        pending.delete(seq);
        reject(error);
      });
    });
  }
  try {
    // The toolbar target can still be on its initial blank document.
    // Reacquire the root and control together, never retry the click.
    const read = async fn => {
      try {
        const { root } = await command('DOM.getDocument');
        return await fn(root.nodeId);
      } catch (e) {
        if (!/Could not find node|No node with given id|Could not compute box model/.test(e.message)) throw e;
        return undefined;
      }
    };
    const html = async () => (await read(async nodeId =>
      (await command('DOM.getOuterHTML', { nodeId })).outerHTML)) ?? '';
    const box = await until(() => read(async nodeId => {
      const button = await command('DOM.querySelector', { nodeId, selector: selector + ':enabled:not([hidden])' });
      if (!button.nodeId) return;
      return (await command('DOM.getBoxModel', { nodeId: button.nodeId })).model.border;
    }), 'Popup control unavailable ' + selector);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await command('Input.dispatchMouseEvent', { type, x: (box[0] + box[2]) / 2,
        y: (box[1] + box[5]) / 2, button: 'left', clickCount: 1 }).catch(async error => {
        if ((await list('page')).some(t => t.targetId === target.targetId)) throw error;
      });
    }
    if (errorText) {
      await until(async () => (await html()).includes(errorText), 'Popup failed to show ' + errorText);
    } else {
      await delay(350);
      if ((await list('page')).some(t => t.targetId === target.targetId)) {
        // A successful connection closes the popup. It may disappear
        // between listing the target and getting its final document.
        const body = await html().catch(async error => {
          if ((await list('page')).some(t => t.targetId === target.targetId)) throw error;
          return '';
        });
        const msg = body.match(/<p role="alert" id="error">([^<]+)/);
        assert(!msg, msg?.[1]);
      }
    }
  } finally {
    browser.off('Target.receivedMessageFromTarget', receive);
    await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    await browser.send('Target.closeTarget', { targetId: target.targetId }).catch(() => {});
  }
}

async function run() {
  // Brave on macOS always reads the Chrome host directory, even with a
  // different user data directory. Both paths stay inside this fixture.
  const host = brave ? join(home, 'Library', 'Application Support', 'Google', 'Chrome') : profile;
  if (!values['missing-helper']) execFileSync(studio, ['--register-profile', host]);
  ctx = await chromium.launchPersistentContext(profile, {
    executablePath: values.browser, headless: true,
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
    viewport: { width: 1430, height: 1090 }, ignoreDefaultArgs: ['--disable-extensions'],
    serviceWorkers: values.showdown ? 'block' : 'allow',
    args: [...(values.showdown || values.team ? ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-quic'] : []),
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--enable-unsafe-extension-debugging',
      '--load-extension=' + extension, '--disable-extensions-except=' + extension],
  });
  ctx.setDefaultTimeout(10000);
  ctx.on('weberror', e => faults.push(e.error().message));
  ctx.on('console', message => { if (message.type() === 'error') faults.push(message.text().slice(0, 120)); });
  browser = await ctx.browser().newBrowserCDPSession();
  const version = (await browser.send('Browser.getVersion')).product;
  console.log('Testing', brave ? 'Brave ' + version : version);
  const blank = ctx.pages()[0];
  await blank.goto('about:blank');
  await until(async () => (await browser.send('Extensions.getExtensions')).extensions
    .some(item => item.id === id && item.enabled), 'Extension was not loaded');
  if (values.team) {
    await blank.goto('chrome-extension://' + id + '/team.html');
    await blank.click('#example');
    await blank.waitForSelector('#analysis:not([hidden])', {timeout:45000});
    assert.equal(await blank.locator('#matrix tbody tr').count(),18);
    assert.equal(await blank.locator('#members tbody tr').count(),6);
    assert.match(await blank.locator('#warnings').innerText(),/Fairy hits 3/);
    await blank.selectOption('#tera','4');
    await blank.locator('#members tbody tr[data-active=true]').waitFor({timeout:30000});
    assert.match(await blank.locator('#members tbody tr[data-active=true]').innerText(),/Kyurem.*25% → 6.25%/s);
    await blank.locator('#matrix button').filter({hasText:/^Water$/}).click();
    assert.match(await blank.locator('#findings').innerText(),/Water matchups/);
    if (values.capture) {
      await blank.screenshot({path:values.capture+'-team.png',fullPage:true});
      await blank.setViewportSize({width:390,height:844});
      await blank.screenshot({path:values.capture+'-team-small.png',fullPage:true});
      assert(await blank.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    assert(await blank.isDisabled('#evolution'));
    await blank.fill('#sets','');
    assert(await blank.isDisabled('#select'));
    await blank.click('#evolution');
    await blank.waitForSelector('#analysis:not([hidden])',{timeout:30000});
    assert.match(await blank.locator('#warnings').innerText(),/Fighting hits 4/);
    assert.match(await blank.inputValue('#sets'),/^Kyurem @ Choice Specs/);
    assert(await blank.isDisabled('#example'));
    assert(await blank.isDisabled('#evolution'));
    await blank.selectOption('#tera','3');
    await blank.locator('#members tbody tr[data-active=true]').waitFor({timeout:30000});
    assert.match(await blank.locator('#members tbody tr[data-active=true]').innerText(),/Kingambit.*Ghost/s);
    await blank.click('#select');
    assert(await blank.locator('#sets').evaluate(e=>e.selectionStart===0 && e.selectionEnd===e.value.length));
    if (values.capture) {
      assert(await blank.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await blank.setViewportSize({width:1430,height:1090});
      await blank.screenshot({path:values.capture+'-evolution.png',fullPage:true});
    }
    await blank.fill('#sets','Mewtwo @ Leftovers\\nAbility: Pressure\\n- Psychic');
    assert(await blank.isDisabled('#evolution'));
    await blank.click('#check');
    await blank.waitForSelector('#notice[data-error=true]',{timeout:30000});
    assert.equal(await blank.locator('#analysis').isVisible(),false);
    assert.deepEqual(faults,[]);
    console.log('Team analysis, Tera change, Kyurem offense, export selection and illegal OU import verified');
    return;
  }
  if (values.showdown) {
    const { checkShowdown } = await import('./check-showdown.mjs');
    return checkShowdown({ ctx, page: blank, values, popup, until, faults });
  }
  if (values['missing-helper']) {
    await popup(blank, '#start', 'install its helper');
    assert.equal(ctx.pages().length, 1);
    console.log('Missing helper offers setup instructions');
    return;
  }
  await popup(blank, '#start');
  const client = await until(() => ctx.pages().find(p => p !== blank), 'Start did not open a local tab', 20000);
  let forced = 0, tera = 0, clicked = 0;
  const latest = new Map();
  client.on('websocket', ws => {
    ws.on('framereceived', ({ payload }) => {
      const state = JSON.parse(payload.toString());
      if (state.op === 'state' && state.view) latest.set(state.room, state);
    });
    ws.on('framesent', ({ payload }) => {
      const input = JSON.parse(payload.toString());
      if (input.op === 'choose' && input.permit) {
        const state = latest.get(input.room);
        if (!state && !clicked && !latest.size) return; // First socket may predate the listener.
        if (!state || state.request !== input.request || !state.legal.includes(input.action)) {
          faults.push('Action did not correspond to a live request');
          return;
        }
        latest.delete(input.room);
        clicked++;
        if (state.view.request.forceSwitch) forced++;
        if (input.action.endsWith(' terastallize')) tera++;
      }
    });
  });
  const panel = client.locator('#battle');
  const buttons = client.locator('#actions button:visible');
  const request = () => panel.getAttribute('data-request');
  const ready = () => client.locator('#battle[data-phase=ready]').waitFor({ state: 'visible' });
  await ready();
  assert.match(client.url(), /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const base = client.url();
  const initial = await request();
  assert(await client.locator('#controller').isHidden());
  const data = await client.locator('#revision').innerText();
  const receipt = join(app, 'Resources/runtime/.showdown/verified.json');
  if (existsSync(receipt)) {
    const review = JSON.parse(readFileSync(receipt, 'utf8'));
    assert(data.includes(review.revision.slice(0, 9)));
    assert(data.includes(review.usage.month));
    assert(data.includes(review.checkedAt.slice(0, 10)));
  } else assert(data.includes('Offline pin'));
  const label = await client.locator('#strength').innerText();
  if (values['expected-engine']) assert(label.split(' · ').slice(1).join(' · ').startsWith(values['expected-engine']), label);
  console.log('Cold start successful. Control is off.', label, data);
  await popup(client, '#start');
  assert.equal(ctx.pages().length, 2);
  assert.equal(client.url(), base);
  console.log('Reused the local session');
  const control = async () => {
    await popup(client, '#control');
    await client.locator('#controller button[data-id=suggest]').waitFor();
  };
  const press = key => client.locator('#controller button[data-id=' + key + ']').click();
  const note = client.locator('#controller output');
  await control();
  await press('suggest');
  await until(async () => await note.innerText(), 'No recommendation');
  assert.equal(initial, await request());
  const ranked = note.locator('li');
  const search = existsSync(join(app, 'Resources/runtime/bin/search'));
  if (search && await buttons.count() > 1) {
    const labels = await buttons.evaluateAll(all => all.map(el => [
      el.querySelector('strong').textContent, el.querySelector('span')?.textContent,
    ].filter(Boolean).join(' · ')));
    const choices = await ranked.locator('span').allTextContents();
    assert.equal(choices.length, Math.min(3, labels.length));
    assert.equal(new Set(choices).size, choices.length);
    assert(choices.every(name => labels.includes(name)));
    assert((await note.innerText()).startsWith(choices[0]));
    const simulated = await note.locator('.simulated').innerText();
    const groups = /^Simulated replies · Move (\d+)% · Move with Tera (\d+)% · Switch (\d+)%$/.exec(simulated);
    assert(groups, simulated);
    assert.equal(groups.slice(1).reduce((total, value) => total + Number(value), 0), 100);
    console.log(simulated);
    for (const score of await ranked.locator('b').allTextContents()) {
      assert.match(score, /^(100|[0-9]{1,2})%$/);
    }
  } else assert.equal(await ranked.count(), 0);
  console.log('Suggestion made without playing, ranked actions', await ranked.count());
  if (values.capture) {
    mkdirSync(values.capture, { recursive: true });
    await client.screenshot({ path: join(values.capture, 'control.png'), fullPage: true });
  }
  await press('once');
  await until(async () => (await request()) !== initial, 'Single turn was not confirmed');
  await ready();
  const advanced = await request();
  await delay(1000);
  assert.equal(advanced, await request());
  assert.equal(await client.locator('#controller p').innerText(), 'Paused');
  assert.equal(await ranked.count(), 0);
  assert.equal(await note.locator('.simulated').count(), 0);
  console.log('One turn confirmed, then paused');
  const pending = search && !values.quick && await buttons.count() > 1;
  if (pending) {
    await client.locator('#controller select').selectOption('maximum');
    await press('once');
    await until(async () => (await client.locator('#controller p').innerText()) === 'Thinking…',
      'Expected a pending search');
    await delay(150);
  }
  await press('stop');
  await client.locator('#controller').waitFor({ state: 'hidden' });
  if (pending) {
    await delay(3400);
    assert.equal(advanced, await request());
    console.log('Stop cancelled an in-flight maximum search before it could play');
  }
  if (values.quick) return;
  await client.reload();
  await ready();
  const firstVisible = buttons.first();
  await firstVisible.evaluate(button => { button.dataset.action = 'move 99'; });
  await popup(client, '#control', 'controls changed');
  assert(await client.locator('#controller').isHidden());
  // The origin is local, but a page claiming a different WebSocket must
  // still fail selection. No request is made to the synthetic address.
  await panel.evaluate(el => { el.dataset.endpoint = 'wss://example.invalid/battle'; });
  await popup(client, '#control', 'Only the current local');
  assert(await client.locator('#controller').isHidden());
  await client.reload();
  await ready();
  await control();
  const secondPage = ctx.waitForEvent('page');
  await client.locator('#extra').click();
  const other = await secondPage;
  const second = other.locator('#battle[data-phase=ready]');
  await second.waitFor();
  const untouched = await second.getAttribute('data-request');
  assert(await other.locator('#controller').isHidden());
  await client.bringToFront();
  assert.equal(await request(), advanced);
  await press('auto');
  await until(async () => (await request()) !== advanced, 'Autoplay did not move');
  await ready();
  await buttons.first().click();
  await until(async () => (await client.locator('#controller p').innerText()) === 'Paused', 'Manual takeover failed');
  await ready();
  const afterManual = await request();
  await delay(1100);
  assert.equal(afterManual, await request());
  console.log('Manual action paused Autoplay');
  assert.equal(untouched, await second.getAttribute('data-request'));
  await other.bringToFront();
  await delay(700);
  assert.equal(untouched, await second.getAttribute('data-request'));
  assert(await other.locator('#controller').isHidden());
  await other.close();
  await client.bringToFront();
  console.log('Second tab received no actions. Remote endpoint was refused');
  await client.locator('#new').click();
  await client.locator('#seat').selectOption('p2');
  await client.locator('#rules').selectOption(values.format);
  assert.equal(await client.locator('#lineup').isVisible(), values.format === 'gen9ou');
  if (values.format === 'gen9ou') await client.locator('#selection').selectOption('p2');
  assert.equal(await client.locator('#timing').isVisible(),
    search && ['gen9ou', 'gen9randombattle'].includes(values.format));
  await client.locator('#create .primary').click();
  await client.locator('#battle[data-seat=p2]').waitFor();
  assert(await client.locator('#controller button').count() === 0);
  await control();
  const timed = search && ['gen9ou', 'gen9randombattle'].includes(values.format);
  const picker = client.locator('#controller select');
  assert.equal(await picker.isVisible(), timed);
  if (timed) {
    assert.deepEqual(await picker.locator('option').allTextContents(),
      ['Eco · 120 ms', 'Balanced · 750 ms', 'Maximum · 3 s']);
    await picker.selectOption('eco');
  }
  const seatLabel = await client.locator('#strength').innerText();
  if (!timed) assert.equal(seatLabel, 'Opponent · Tactical');
  else if (values['expected-engine']) assert(seatLabel.startsWith('Opponent · ' + values['expected-engine'] + ' · '), seatLabel);
  if (values.format === 'gen9ou') {
    assert((await client.locator('#left .preview').textContent()).includes('Ting-Lu'));
    assert.equal(await client.locator('#right .preview > div').count(), 6);
    assert.equal(await client.locator('#left .preview > div').count(), 6);
    assert.equal(await client.locator('#actions [data-action^=team]').count(), 6);
  }
  if (values.format.includes('doubles')) {
    assert(await client.locator('#first').isVisible());
    assert(await client.locator('#actions.joint').isVisible());
    assert((await buttons.first().getAttribute('data-action')).includes(', '));
  }
  if (values.capture) await client.screenshot({ path: join(values.capture, values.format + '.png'), fullPage: true });
  await press('auto');
  const over = client.locator('#battle[data-phase=ended]');
  await over.waitFor({ timeout: 200000 });
  console.log('Finished Player 2 game', values.format, await client.locator('#result').textContent());
  console.log('Confirmed extension choices', { clicked, forced, tera });
  assert(clicked > 0);
  await client.getByRole('button', { name: /Battle 1 / }).click();
  await ready();
  assert.equal(afterManual, await request());
  console.log('First room unchanged while Player 2 finished');
  await control();
  await client.reload();
  await ready();
  assert.equal(afterManual, await request());
  assert(await client.locator('#controller').isHidden());
  await client.locator('#new').click();
  await client.locator('#seat').selectOption('watch');
  await client.locator('#create .primary').click();
  await client.locator('#battle[data-seat=watch]').waitFor();
  await popup(client, '#control', 'Spectator rooms are read-only');
  assert.equal(await buttons.count(), 0);
  console.log('Reload revoked control and spectator selection was refused');
  await popup(client, '#quit');
  await client.locator('#battle[data-phase=disconnected]').waitFor();
  assert.deepEqual(faults, []);
  console.log('Session disconnected cleanly');
}

try {
  await run();
} catch (e) {
  console.error('Browser errors', faults);
  throw e;
} finally {
  await ctx?.close();
  rmSync(home, { force: true, recursive: true });
}
