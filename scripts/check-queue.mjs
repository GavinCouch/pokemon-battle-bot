// Offline extension and client integration. The local socket and native
// engine are faked, with real tabs, document IDs, messages and controls.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { ouTeam } from '../dist/src/formats.js';
import { match } from '../dist/src/battle.js';
import { decodeOrder, offlineClient } from './check-showdown.mjs';

const [, , client, executablePath] = process.argv;
assert(client && executablePath, 'Pass a local Showdown client tree and Chromium executable');
const extension = resolve('extension');
const id = 'hnkdneieeochebeomaimnfekbmmjpcgo';

// These are opening-decision fixtures with synthetic results, never training
// games. Alternate seats, reuse request numbers and change the expected lead
// in every room so stale requests and stale engine results are detectable.
function opening(index, format) {
  const swapped = index % 2 === 1;
  const seat = swapped ? 'p2' : 'p1';
  const room = 'battle-' + format + '-' + (331 + index);
  const rqid = swapped ? 3 : 2;
  const teams = swapped ? [400 + index, 83] : [83, 400 + index];
  const sim = match(1234 + index, { p1: 'you', p2: 'them' }, format, format === 'gen9ou' ? teams : undefined);
  const offers = sim.next().value;
  const view = structuredClone(offers.find(x => x.side === seat).view);
  if (swapped) {
    view.request.side.name = 'p1';
    view.events = view.events.map(line => line.replace('|player|p1|p1|', '|player|p1|p2|')
      .replace('|player|p2|p2|', '|player|p2|p1|'));
  }
  return {
    room, seat, rqid, view,
    accept(wire) {
      const action = decodeOrder(wire, room, rqid);
      assert.equal(action, 'team ' + (index + 1), 'Wrong lead for this room');
      const played = sim.next(offers.map(o => o.side === seat ? action : o.legal[0]));
      assert(!played.done && played.value.length, 'Local referee failed to advance');
    },
    close() { sim.return(); },
  };
}
const cases = ['manual', 'automatic'];
if (process.argv.includes('--guards')) cases.push(
  'off-countdown', 'off-searching', 'cancelled', 'wrong-format', 'expired', 'manual-takeover',
  'no-consent', 'changed-request', 'tournament', 'wrong-team', 'duplicate-games',
);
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
    const initial = opening(0, 'gen9ou');
    const { room, view: first, rqid } = initial;
    await offlineClient(ctx, client, mode);
    const page = ctx.pages()[0];
    page.setDefaultTimeout(8000);
    await page.goto('https://play.pokemonshowdown.com/' + room);
    await page.waitForFunction(mode => mode === 'new' ? window.PS?.connection?.connected :
      window.app?.socket?.readyState === 1, mode);
    await page.evaluate(({ mode, room, first, format, team, alternative, rqid }) => {
      const app = window.clientFixture = mode === 'new' ? window.PS : window.app;
      app.receive('|updateuser| p1|1|1|{}');
      if (format === 'gen9ou') {
        const buffer = 'gen9ou]Offline team|' + team + '\ngen9ou]Other team|' + alternative;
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
      app.receive('>' + room + '\n|request|' + JSON.stringify({ ...first.request, rqid }));
      app.focusRoom(room);
      app.rooms[room].battle.seekTurn(Infinity);
    }, { mode, room, first, format, team: ouTeam(83), alternative: ouTeam(84), rqid });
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
      globalThis.closedKeys = [];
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
          const { room, seat, rqid } = message.snapshot;
          globalThis.lastPlay = { key: message.key, room, seat, rqid, strength: message.strength };
          // Release a held reply only after the panel cancels it.
          if (globalThis.hold) await new Promise(resolve => { globalThis.finish = resolve; });
          const lead = Number(room.split('-').at(-1)) - 330;
          return { rqid, action: 'team ' + lead, label: 'Lead ' + lead };
        }
        if (message.op === 'site-pause' || message.op === 'site-close') {
          if (message.op === 'site-close') globalThis.closedKeys.push(message.key);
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
    const automatic = scenario === 'automatic';
    const manual = scenario === 'manual';
    const countdown = scenario === 'off-countdown';
    const cancelling = countdown || scenario === 'off-searching';
    const host = await panel.elementHandle();
    const samePanel = async () => {
      assert(await host.evaluate(el => el.isConnected && el === document.getElementById('battle-studio-assistant')),
        'A queued connection replaced the panel');
      assert(await panel.isVisible());
    };
    const queueIsOpen = async () => {
      assert(await panel.locator('details.queue').evaluate(el => el.open), 'Queue settings collapsed during handoff');
      assert(await optIn.isVisible());
      assert.match(await summary.innerText(), /On/);
      if (automatic) assert.equal(await playing(), 'true', 'Autoplay turned off while the queue was active');
    };
    const join = panel.locator('[data-action=join]');
    const admitted = [];
    const decisions = [];
    let searches = 0, cancelled = false;
    const verifyWire = async () => {
      const sent = await page.evaluate(() => window.fixture.sent);
      assert.deepEqual(sent.filter(line => /\/(?:choose|team) /.test(line)), decisions);
      assert.equal(await plays(), decisions.length);
      assert.deepEqual(sent.filter(line => line.includes('/search ')), Array(searches).fill('|/search ' + format));
      if (format === 'gen9ou') {
        const uploads = sent.filter(line => line.startsWith('|/utm '));
        // Classic sends the team before its delay. Current sends it only
        // after the countdown expires and a search is ready to send.
        assert.equal(uploads.length, searches + Number(cancelled && countdown && mode === 'old'));
        assert(uploads.every(line => line === '|/utm ' + ouTeam(83)), 'Different team from Home');
      }
      if (cancelled) {
        assert.equal(sent.filter(line => line === '|/cancelsearch').length, Number(!countdown || mode === 'old'));
        await samePanel();
        assert.match(await summary.innerText(), /Off/);
        assert.equal(await playing(), 'false');
        assert(await join.isDisabled());
      }
      assert.equal(await worker.evaluate(() => globalThis.unexpectedRequest), undefined);
    };
    const turnOffOnHome = async () => {
      await optIn.click();
      cancelled = true;
      if (!countdown || mode === 'old') {
        await page.waitForFunction(() => window.fixture.sent.includes('|/cancelsearch'));
      }
      if (countdown) await page.waitForTimeout(3500);
      await verifyWire();
    };
    const checkGame = async (game, playingNow) => {
      if (playingNow) {
        await page.waitForFunction(room => window.fixture.sent.some(line =>
          line.startsWith(room + '|/') && /\/(?:choose|team) /.test(line)), game.room);
        await panel.locator('.status[data-busy=false]').waitFor();
        const orders = await page.evaluate(room => window.fixture.sent.filter(line =>
          line.startsWith(room + '|/') && /\/(?:choose|team) /.test(line)), game.room);
        assert.equal(orders.length, 1);
        game.accept(orders[0]);
        decisions.push(orders[0]);
        assert.deepEqual(await worker.evaluate(() => globalThis.lastPlay), {
          room: game.room, seat: game.seat, rqid: game.rqid, key: 'fixture-' + (openings + admitted.length),
          strength: 'maximum',
        });
      }
      game.close();
      await samePanel();
      assert.equal(await panel.locator('select').inputValue(), 'maximum');
      await queueIsOpen();
      assert.equal(await playing(), String(playingNow));
      assert.deepEqual(await worker.evaluate(n => globalThis.opened.slice(n), openings), admitted);
      await verifyWire();
    };
    const finish = async room => {
      await page.evaluate(room => {
        const app = window.clientFixture;
        app.receive('|updatesearch|{"searching":[],"games":null}');
        app.receive('>' + room + '\n|win|p1');
      }, room);
    };
    const playNow = !manual;
    if (scenario === 'no-consent') await startToo.uncheck();
    else if (playNow) await startToo.check();
    await optIn.click();
    assert.match(await summary.innerText(), /On/);
    if (scenario === 'no-consent') {
      assert.equal(await playing(), 'false');
      await auto.click();
    }
    await checkGame(initial, playNow);
    let current = initial;
    // With Autoplay enabled, no clicks between the initial opt-in and
    // the fourth active game. Queue-only users confirm each instant match.
    const length = automatic ? 3 : manual ? 2 : 1;
    for (let i = 1; i <= length; i++) {
      await finish(current.room);
      await join.waitFor({ state: 'visible' });
      await samePanel();
      await queueIsOpen();
      assert(await join.isDisabled(), 'Home cannot be claimed as a player seat');
      await page.locator('#room- button[name=cancelSearch], #room- button[data-cmd="/cancelsearch"]').waitFor();
      if (countdown) {
        await turnOffOnHome();
      } else {
        await page.waitForFunction(n => window.fixture.sent.filter(line => line.includes('/search ')).length >= n, i);
        searches++;
        await verifyWire();
      }
      const lastKey = 'fixture-' + (openings + admitted.length);
      assert.equal(await worker.evaluate(key => globalThis.closedKeys.filter(k => k === key).length, lastKey), 1,
        'Close the previous player exactly once before opening its successor');

      if (scenario === 'expired') await worker.evaluate(() => { selected.follow.started -= 35000; });
      if (scenario === 'changed-request') await worker.evaluate(() => { globalThis.changeRequest = true; });
      if (!manual && !countdown) {
        await page.evaluate(format => {
          window.clientFixture.receive('|updatesearch|' + JSON.stringify({ searching: [format], games: null }));
        }, format);
        await panel.locator('.status').filter({ hasText: 'Searching' }).waitFor();
        await queueIsOpen();
        assert(await join.isDisabled());
        if (cancelling) await turnOffOnHome();
      }
      if (scenario === 'manual-takeover') await page.keyboard.press('Escape');
      if (scenario === 'cancelled') {
        await panel.locator('[data-action=stop]').click();
        await panel.waitFor({ state: 'detached' });
      }
      const next = opening(i, scenario === 'wrong-format' ? 'gen9randombattle' : format);
      const delayed = automatic && i === 2;
      const games = { [next.room]: 'p1 vs p2*' };
      if (scenario === 'duplicate-games') games['battle-gen9ou-999'] = 'p1 vs p3*';
      if (delayed) {
        // The client may see the search disappear before the new game and
        // receive the games list before that room's initial player request.
        for (const update of [null, games]) {
          await page.evaluate(games => {
            window.clientFixture.receive('|updatesearch|' + JSON.stringify({ searching: [], games }));
          }, update);
          await page.waitForTimeout(1050);
          await samePanel();
          await queueIsOpen();
          assert(await join.isDisabled());
          assert.deepEqual(await worker.evaluate(n => globalThis.opened.slice(n), openings), admitted);
          await verifyWire();
        }
      }
      await page.evaluate(({ next, nextView, rqid, scenario, games, delayed }) => {
        const app = window.clientFixture;
        if (!delayed) app.receive('|updatesearch|' + JSON.stringify({ searching: [], games }));
        const events = nextView.events.filter(line => !line.startsWith('|rated|'));
        events.splice(events.findIndex(line => line.startsWith('|tier|')) + 1, 0,
          scenario === 'tournament' ? '|rated|Tournament battle' : '|rated|');
        app.receive('>' + next + '\n|init|battle\n|title|p1 vs. p2\n' + events.join('\n'));
        app.receive('>' + next + '\n|request|' + JSON.stringify({ ...nextView.request, rqid }));
        app.focusRoom(next);
      }, { next: next.room, nextView: next.view, rqid: next.rqid, scenario, games, delayed });
      await page.waitForFunction(id => !!window.clientFixture.rooms[id]?.battle, next.room);
      await page.evaluate(id => window.clientFixture.rooms[id].battle.seekTurn(Infinity), next.room);
      if (manual) {
        await panel.locator('[data-action=join]:enabled').waitFor();
        assert.deepEqual(await worker.evaluate(n => globalThis.opened.slice(n), openings), admitted);
        assert.equal(await plays(), 0);
        await join.click();
        await panel.locator('[data-action=suggest]:enabled').waitFor();
      }
      if (automatic || manual || scenario === 'wrong-team') {
        admitted.push(next.room);
        await checkGame(next, !manual);
        current = next;
      } else {
        next.close();
        // A changed request was detected during startup. The other guards
        // must reject the room before starting a native player at all.
        await page.waitForTimeout(1250);
        assert.deepEqual(await worker.evaluate(n => globalThis.opened.slice(n), openings),
          scenario === 'changed-request' ? [next.room] : []);
        await verifyWire();
      }
    }
    if (automatic || manual || scenario === 'wrong-team') {
      // A new team on the same format must not inherit the consent for the
      // previous lineup. Otherwise explicitly turn queue off in the room.
      if (scenario === 'wrong-team') {
        await page.evaluate(mode => {
          const button = document.querySelector('#room- button[name=team]');
          button.value = mode === 'new' ? window.clientFixture.teams.list[1].key : '1';
          if (mode === 'new') button.dispatchEvent(new Event('change', { bubbles: true }));
          else button.querySelector('strong').textContent = 'Other team';
        }, mode);
        await summary.filter({ hasText: /Off/ }).waitFor();
      } else {
        await optIn.click();
        assert.match(await summary.innerText(), /Off/);
      }
      await finish(current.room);
      // Include the client's three-second countdown and two status polls.
      await page.waitForTimeout(4400);
      await verifyWire();
      assert.deepEqual(await worker.evaluate(n => globalThis.opened.slice(n), openings), admitted);
    }
    console.log(mode, scenario, searches, 'searches and', decisions.length, 'authorized orders in the offline fixture');
  } finally { await ctx.close(); }
}
