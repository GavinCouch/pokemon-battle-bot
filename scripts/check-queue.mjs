// Offline extension and client integration. The local socket and native
// engine are faked, with real tabs, document IDs, messages and controls.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { ouTeam } from '../dist/src/formats.js';
import { match } from '../dist/src/battle.js';
import { offlineClient } from './check-showdown.mjs';

const [, , client, executablePath] = process.argv;
assert(client && executablePath, 'Pass a local Showdown client tree and Chromium executable');
const extension = resolve('extension');
const id = 'hnkdneieeochebeomaimnfekbmmjpcgo';
const room = 'battle-gen9ou-331';
const first = match(1234, { p1: 'you', p2: 'them' }, 'gen9ou').next().value[0].view;
const cases = ['manual', 'automatic'];
if (process.argv.includes('--guards')) cases.push('cancelled', 'wrong-format', 'expired', 'manual-takeover', 'no-consent', 'changed-request', 'tournament');
for (const mode of ['new', 'old']) for (const scenario of cases) {
  const format = scenario === 'manual' ? 'gen9randombattle' : 'gen9ou';
  const ctx = await chromium.launchPersistentContext('', {
    headless: true, executablePath, serviceWorkers: 'block', offline: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking', '--disable-quic',
      '--disable-component-update', '--disable-sync', '--enable-unsafe-extension-debugging',
      '--load-extension=' + extension, '--disable-extensions-except=' + extension],
  });
  try {
    await offlineClient(ctx, client, mode);
    const page = ctx.pages()[0];
    page.setDefaultTimeout(8000);
    await page.goto('https://play.pokemonshowdown.com/' + room);
    await page.waitForFunction(mode => mode === 'new' ? window.PS?.connection?.connected :
      window.app?.socket?.readyState === 1, mode);
    await page.evaluate(({ mode, room, first, format, team }) => {
      const app = window.clientFixture = mode === 'new' ? window.PS : window.app;
      app.receive('|updateuser| p1|1|1|{}');
      if (format === 'gen9ou') {
        const buffer = 'gen9ou]Offline team|' + team;
        if (mode === 'new') {
          app.teams.unpackAll(buffer);
        } else {
          window.Storage.teams = window.Storage.unpackAllTeams(buffer);
          app.rooms[''].curFormat = format;
        }
      }
      app.receive('|formats|,1|Singles|[Gen 9] Random Battle,f|[Gen 9] OU,e');
      if (format === 'gen9ou') {
        const picker = document.querySelector('#room- button[name=format]');
        picker.value = format;
        if (mode === 'new') picker.dispatchEvent(new Event('change', { bubbles: true }));
        else document.querySelector('#room- button[name=team]').value = '0';
      }
      app.receive('|updatesearch|' + JSON.stringify({ searching: [], games: { [room]: 'p1 vs p2' } }));
      app.receive('>' + room + '\n|init|battle\n|title|p1 vs. p2\n' + first.events.join('\n'));
      app.receive('>' + room + '\n|request|' + JSON.stringify({ ...first.request, rqid: 1 }));
      app.focusRoom(room);
      app.rooms[room].battle.seekTurn(Infinity);
    }, { mode, room, first, format, team: ouTeam(83) });
    // Exercise the real activeTab grant. Stub only the native host in
    // this disposable profile. No engine, account or external matches.
    const browser = await ctx.browser().newBrowserCDPSession();
    const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tab = targetInfos.find(t => t.url === page.url());
    assert(tab);
    await browser.send('Extensions.triggerAction', { id, targetId: tab.targetId });
    const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 5000 });
    assert.equal(worker.url(), 'chrome-extension://' + id + '/service.js');
    await worker.evaluate(async () => {
      globalThis.connect = () => {};
      globalThis.plays = 0;
      globalThis.opened = [];
      globalThis.rpc = async message => {
        if (message.op === 'site-open') {
          if (globalThis.changeRequest && message.seat.room.endsWith('-332')) {
            globalThis.changeRequest = false;
            const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
            await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:() => {
              const app = window.clientFixture;
              const room = app.rooms['battle-gen9ou-332'];
              room.request.rqid = room.request.rqid === 2 ? 3 : 2;
            }});
          }
          globalThis.opened.push(message.seat.room);
          return { mode: 'Search', name: message.seat.format, key: 'fixture-' + globalThis.opened.length, revision: 'offline' };
        }
        if (message.op === 'site-think' && message.execute) {
          globalThis.plays++;
          globalThis.lastPlay = { key: message.key, room: message.snapshot.room, strength: message.strength };
          // Release a held reply only after the panel cancels it.
          if (globalThis.hold) await new Promise(resolve => { globalThis.finish = resolve; });
          return { rqid: message.snapshot.rqid, action: 'team 1', label: 'Lead one' };
        }
        if (message.op === 'site-pause' || message.op === 'site-close') {
          globalThis.finish?.();
          globalThis.finish = null;
          return {};
        }
        globalThis.unexpectedRequest = message.op;
        throw Error('Unexpected native request');
      };
      await globalThis.connectSite();
    });
    await page.bringToFront();
    const panel = page.locator('#battle-studio-assistant');
    assert.equal(await panel.locator('select').inputValue(), 'maximum');
    const summary = panel.locator('details.queue summary');
    assert.match(await summary.innerText(), /Off/);
    await summary.click();
    const optIn = panel.locator('[data-action=queue]');
    await panel.locator('[data-action=queue]:enabled').waitFor();
    const offer = await panel.locator('.queue').innerText();
    assert(offer.includes(format) && offer.includes(format === 'gen9ou' ? 'Offline team' : 'Random team'), offer);
    const startToo = panel.locator('.queue input');
    const auto = panel.locator('[data-action=auto]');
    const playing = () => auto.getAttribute('aria-pressed');
    const plays = () => worker.evaluate(() => globalThis.plays);
    assert(await startToo.isChecked());
    assert.equal(await playing(), 'false');
    if (scenario === 'manual' || scenario === 'automatic') {
      await optIn.evaluate(el => el.click());
      assert.match(await summary.innerText(), /Off/, 'Synthetic clicks must not opt in');
      assert.equal(await plays(), 0);

      // Default starts Autoplay immediately. Cancelling both invalidates the
      // pending result even if the engine replies after cancellation.
      await worker.evaluate(() => { globalThis.hold = true; });
      await optIn.click();
      assert.match(await summary.innerText(), /On/);
      await panel.locator('.status[data-busy=true]').waitFor();
      assert.equal(await playing(), 'true');
      await optIn.click();
      assert.match(await summary.innerText(), /Off/);
      assert.equal(await playing(), 'false');
      await panel.locator('[data-action=queue]:enabled').waitFor();

      // An independently running Autoplay survives arming and cancelling
      // queue without starting a duplicate decision.
      await auto.click();
      await panel.locator('.status[data-busy=true]').waitFor();
      await optIn.click();
      assert.match(await summary.innerText(), /On/);
      await optIn.click();
      assert.equal(await playing(), 'true');
      await panel.locator('[data-action=pause]').click();
      await panel.locator('[data-action=queue]:enabled').waitFor();
      assert.equal(await plays(), 2);
      await worker.evaluate(() => { globalThis.hold = false; globalThis.plays = 0; });
      await startToo.uncheck();
      await optIn.click();
      assert.equal(await playing(), 'false');
      await optIn.click();
      assert(!await startToo.isChecked());
      for (const cancel of [
        () => page.keyboard.press('Escape'),
        () => panel.locator('[data-action=pause]').click(),
        () => page.mouse.click(2, 2),
        async () => {
          const other = await ctx.newPage();
          await other.bringToFront();
          assert.equal(await other.locator('#battle-studio-assistant').count(), 0);
          await page.bringToFront();
          await other.close();
        },
      ]) {
        await optIn.click();
        assert.match(await summary.innerText(), /On/);
        await cancel();
        assert.match(await summary.innerText(), /Off/);
      }
      await optIn.click();
      await panel.locator('[data-action=stop]').click();
      await panel.waitFor({ state: 'detached' });
      await worker.evaluate(() => globalThis.connectSite());
      assert.match(await summary.innerText(), /Off/);
      await summary.click();
      assert(await startToo.isChecked());
      await startToo.uncheck();
      // A changed selection and an existing search must revoke permission.
      for (const cause of ['changed', 'searching']) {
        await optIn.click();
        assert.match(await summary.innerText(), /On/);
        await page.evaluate(cause => {
          const home = window.clientFixture.rooms[''];
          if (cause === 'changed') document.querySelector('#room- button[name=format]').value = 'other';
          else (home.search?.searching ? home.search : home).searching = ['gen9ou'];
        }, cause);
        await panel.locator('[data-action=queue]:disabled').waitFor();
        assert.match(await summary.innerText(), /Off/);
        await page.evaluate(format => {
          const home = window.clientFixture.rooms[''];
          document.querySelector('#room- button[name=format]').value = format;
          (home.search?.searching ? home.search : home).searching = [];
        }, format);
        await panel.locator('[data-action=queue]:enabled').waitFor();
        assert.match(await summary.innerText(), /Off/);
      }
      assert.equal(await plays(), 0);
    }
    const openings = await worker.evaluate(() => globalThis.opened.length);
    const playNow = format === 'gen9ou';
    if (scenario === 'no-consent') await startToo.uncheck();
    else if (playNow) await startToo.check();
    await optIn.click();
    assert.match(await summary.innerText(), /On/);
    if (scenario === 'no-consent') {
      assert.equal(await playing(), 'false');
      await auto.click();
    }
    assert.equal(await playing(), String(playNow));
    if (playNow) {
      await page.waitForFunction(() => window.fixture.sent.some(line => /\/(?:choose|team) /.test(line)));
      await panel.locator('.status[data-busy=false]').waitFor();
    }
    await page.evaluate(() => {
      const app = window.clientFixture;
      app.receive('|updatesearch|{"searching":[],"games":null}');
      app.receive('>battle-gen9ou-331\n|win|p1');
    });
    const join = panel.locator('[data-action=join]');
    await join.waitFor({ state: 'visible' });
    assert(await join.isDisabled(), 'Home cannot be claimed as a player seat');
    await page.locator('#room- button[name=cancelSearch], #room- button[data-cmd="/cancelsearch"]').waitFor();
    await page.waitForFunction(() => window.fixture.sent.some(line => line.includes('/search ')));
    const sent = await page.evaluate(() => window.fixture.sent);
    if (format === 'gen9ou') assert(sent.includes('|/utm ' + ouTeam(83)), 'Different team from Home');
    assert.deepEqual(sent.filter(line => line.includes('/search ')), ['|/search ' + format]);
    assert.equal(sent.filter(line => /\/(?:choose|team) /.test(line)).length, Number(playNow));
    assert.equal(await plays(), Number(playNow));

    // An instant match may skip the searching state. In that case the
    // panel must wait for a trusted click and keep automatic orders off.
    if (scenario === 'expired') await worker.evaluate(() => { selected.follow.started -= 35000; });
    if (scenario === 'changed-request') await worker.evaluate(() => { globalThis.changeRequest = true; });
    if (scenario !== 'manual') {
      await page.evaluate(format => {
        window.clientFixture.receive('|updatesearch|' + JSON.stringify({ searching: [format], games: null }));
      }, format);
      await panel.locator('.status').filter({ hasText: 'Searching' }).waitFor();
      assert(await join.isDisabled());
    }
    if (scenario === 'manual-takeover') await page.keyboard.press('Escape');
    if (scenario === 'cancelled') {
      await panel.locator('[data-action=stop]').click();
      await panel.waitFor({ state: 'detached' });
    }
    const incoming = scenario === 'wrong-format' ? 'gen9randombattle' : format;
    const next = 'battle-' + incoming + '-332';
    const otherSide = mode === 'old';
    const nextView = match(1235, { p1: 'you', p2: 'them' }, incoming).next().value[Number(otherSide)].view;
    if (otherSide) {
      nextView.request.side.name = 'p1';
      nextView.events = nextView.events.map(line => line.replace('|player|p1|p1|', '|player|p1|p2|')
        .replace('|player|p2|p2|', '|player|p2|p1|'));
    }
    await page.evaluate(({ next, nextView, otherSide, scenario }) => {
      const app = window.clientFixture;
      app.receive('|updatesearch|' + JSON.stringify({ searching: [], games: { [next]: 'p1 vs p2*' } }));
      const events = nextView.events.filter(line => !line.startsWith('|rated|'));
      events.splice(events.findIndex(line => line.startsWith('|tier|')) + 1, 0, scenario === 'tournament' ? '|rated|Tournament battle' : '|rated|');
      app.receive('>' + next + '\n|init|battle\n|title|p1 vs. p2\n' + events.join('\n'));
      // The standard opening request numbers differ by seat.
      app.receive('>' + next + '\n|request|' + JSON.stringify({ ...nextView.request, rqid: otherSide ? 3 : 2 }));
      app.focusRoom(next);
    }, { next, nextView, otherSide, scenario });
    await page.waitForFunction(next=>!!window.clientFixture.rooms[next]?.battle, next);
    await page.evaluate(next=>window.clientFixture.rooms[next].battle.seekTurn(Infinity), next);
    const automatic = scenario === 'automatic';
    const manual = scenario === 'manual';
    if (automatic) {
      await page.waitForFunction(next => window.fixture.sent.some(line =>
        line.startsWith(next + '|/') && /\/(?:choose|team) /.test(line)), next);
      await panel.locator('.status[data-busy=false]').waitFor();
    } else if (manual) {
      await panel.locator('[data-action=join]:enabled').waitFor();
      assert.equal(await worker.evaluate(() => globalThis.opened.length), openings);
      assert.equal(await plays(), 0);
      await join.click();
      await panel.locator('[data-action=suggest]:enabled').waitFor();
    }
    // Allow two status polls for a duplicate decision or a stale claim.
    await page.waitForTimeout(1250);
    const opened = await worker.evaluate(() => globalThis.opened);
    assert.deepEqual(opened.slice(openings), automatic || manual || scenario === 'changed-request' ? [next] : []);
    if (automatic || manual) {
      assert.equal(await panel.locator('select').inputValue(), 'maximum');
      assert.match(await summary.innerText(), /Off/);
      assert.equal(await playing(), String(automatic));
    }
    if (automatic) {
      assert.deepEqual(await worker.evaluate(() => globalThis.lastPlay), {
        room: next, key: 'fixture-' + opened.length, strength: 'maximum',
      });
    }
    const final = await page.evaluate(() => window.fixture.sent);
    assert.equal(final.filter(line => line.startsWith(next + '|/') && /\/(?:choose|team) /.test(line)).length,
      Number(automatic));
    assert.equal(final.filter(line => /\/(?:choose|team) /.test(line)).length, Number(playNow) + Number(automatic));
    assert.equal(await plays(), Number(playNow) + Number(automatic));
    assert.deepEqual(final.filter(line => line.includes('/search ')), ['|/search ' + format]);
    assert.equal(await worker.evaluate(() => globalThis.unexpectedRequest), undefined);
    console.log(mode, scenario, 'one search and', await plays(), 'authorized orders in the offline fixture');
  } finally { await ctx.close(); }
}
