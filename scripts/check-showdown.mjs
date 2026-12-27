// Offline browser integration test. The client code comes from a local
// checkout. Nothing from its web application is shipped with the extension.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { match } = require('../dist/src/battle.js');
const { FORMATS } = require('../dist/src/formats.js');
const { layout } = require('../dist/src/companion/layout.js');
const { layoutMatch } = require('../dist/test/layout-match.js');
const { tactical } = require('../dist/src/tactics/rank.js');

export function socketFixture() {
  if (location.origin !== 'https://play.pokemonshowdown.com') return;
  const sent = [];
  window.fixture = { sent };
  class OfflineSocket {
    static OPEN = 1;
    constructor() {
      this.readyState = 0;
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.({});
      }, 60);
    }
    send(value) { sent.push(value); }
    close() { this.readyState = 3; }
  }
  window.WebSocket = window.SockJS = OfflineSocket;
  window.SharedWorker = window.Worker = undefined;
  window.Notification = undefined;
}

export function localResources(client, generation) {
  assert(['old', 'new'].includes(generation));
  const root = resolve(client, 'play.pokemonshowdown.com');
  const path = join(root, 'index-' + generation + '.html');
  for (const f of [path, 'js/battle-choices.js', 'js/oldclient/client-battle.js', 'js/battledata.js',
    'data/pokedex.js', 'data/text/en.js', 'data/graphics.js']) {
    assert(existsSync(resolve(root, f)), 'Build the official client locally (node build full --no-update). Missing ' + f);
  }
  return (url, method, kind) => {
    const file = resolve(root, '.' + url.pathname);
    if (url.origin === 'https://play.pokemonshowdown.com' && method === 'GET') {
      if (kind === 'document' && url.pathname.startsWith('/battle-')) {
        return { path, contentType: 'text/html; charset=utf-8', headers: {
          'Content-Security-Policy': "connect-src 'none'; worker-src 'none'; frame-src 'none'",
        } };
      }
      if (file.startsWith(root + sep) && /^\/(?:js|src|style|config|data)\//.test(url.pathname) &&
          /\.(?:css|js|woff2?)$/.test(file) && existsSync(file) && !file.includes('testclient-key')) {
        if (url.pathname.includes('sockjs-')) return { contentType: 'text/javascript', body: '' };
        const contentType = file.endsWith('.js') ? 'text/javascript; charset=utf-8' :
          file.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2';
        return { path: file, contentType };
      }
    }
    return { status: 200, body: '', contentType: kind === 'script' ? 'text/javascript' : 'text/plain' };
  };
}

export async function offlineClient(ctx, client, generation) {
  const resolveFile = localResources(client, generation);
  await ctx.setOffline(true);
  await ctx.routeWebSocket('**/*', socket => socket.close());
  await ctx.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'chrome-extension:' && url.host === 'hnkdneieeochebeomaimnfekbmmjpcgo') {
      return route.continue();
    }
    return route.fulfill(resolveFile(url, req.method(), req.resourceType()));
  });
  await ctx.addInitScript(socketFixture);
}

// Classic can expand a preview into the entire roster. Keep every selected
// lead for larger teams, including two in a Doubles Custom Game.
export function previewCount(offer) {
  const request = offer.view.request;
  if (request.maxChosenTeamSize) return request.maxChosenTeamSize;
  if (!offer.extended || !request.teamPreview) return 1;
  return Math.min(layout(offer.snapshot.gameType).width, request.side.pokemon.length);
}
export function decodeOrder(cmd, room, step, size = 1, roster = 6) {
  const response = /^(?:\/choose |\/(?=team ))(.+)\|(\d+)$/.exec(cmd.slice(room.length + 1));
  assert(response, 'Unexpected client command ' + cmd);
  assert.equal(Number(response[2]), step, 'Stale client order');
  if (response[1].startsWith('team ')) {
    const raw = response[1].slice(5);
    const team = raw.split(raw.includes(',') || roster >= 10 ? ',' : '').map(Number);
    assert(team.length >= size && team.every(n => Number.isInteger(n) && n > 0 && n <= roster) &&
      new Set(team).size === team.length, 'Invalid preview order');
    return 'team ' + team.slice(0, size).join(roster >= 10 ? ',' : '');
  }
  const normalized = response[1].split(',').map(v => v.trim().replace(/ max\b/, ' dynamax')
      .replace(/ (tera(?:stallize)?|zmove|dynamax|mega|megax|megay|ultra) ([+-]\d)$/, ' $2 $1')).join(', ');
  return normalized;
}

export async function checkShowdown({ ctx, page, values, popup, until, faults }) {
  const { format, capture, client, showdown } = values;
  const modern = showdown === 'new';
  const side = values.seat || 'p1';
  const otherLayout = values.supplied || !FORMATS.includes(format);
  if (format === 'gen9inheritance') globalThis.Dex = require('#showdown').Dex;
  assert(['p1', 'p2'].includes(side) || (otherLayout && ['p3', 'p4'].includes(side)));
  const room = 'battle-' + format + '-68001';
  const url = 'https://play.pokemonshowdown.com/' + room;
  const sim = otherLayout ? layoutMatch(Number(values.seed ?? 4281), format, !!values.supplied) :
    match(Number(values.seed ?? 4281), { p1: 'you', p2: 'opponent' }, format);
  let offers = sim.next();
  let step = 0, requestID = 0;
  function current() {
    return !offers.done && offers.value.find(o => o.side === side);
  }
  // Joining in progress must reconstruct the position from a single
  // snapshot, even when private request numbers are far from consecutive.
  if (values['join-turn']) {
    const start = Number(values['join-turn']);
    assert(!otherLayout && Number.isInteger(start) && start > 1 && start < 100);
    for (let i = 0; i < 350 && !offers.done; i++) {
      const seat = current();
      if (seat && seat.view.request.active && seat.legal.length > 1 &&
          seat.view.events.includes('|turn|' + start)) break;
      offers = sim.next(offers.value.map(o => tactical(o, format).action));
    }
    const after = current();
    assert(after && after.view.request.active && after.view.events.includes('|turn|' + start),
      'This fixture has no playable request at the selected turn');
    requestID = 100 + start * 2;
    console.log('Joining after', start - 1, 'turns with', after.view.events.length, 'prior events');
  }
  function nextRequest() {
    step++;
    requestID += values['join-turn'] ? 2 : 1;
    return requestID;
  }
  const orders = () => page.evaluate(room => window.fixture.sent.filter(line =>
    typeof line === 'string' && line.startsWith(room + '|/')), room);
  const readState = () => page.evaluate(({ room, modern }) => {
    const app = modern ? window.PS : window.app;
    const selected = app?.rooms?.[room];
    return {
      room: modern ? app?.room?.id : app?.curRoom?.id, site: location.pathname,
      server: modern ? app?.server?.id : window.Config?.server?.id,
      connected: modern ? app?.connection?.connected : app?.socket?.readyState,
      joined: selected?.connected, request: selected?.request?.rqid,
      player: modern ? app?.user?.userid : app?.user?.get('userid'),
      side: selected?.request?.side?.name, turn: selected?.battle?.turn,
      ready: selected?.battle?.atQueueEnd, stage: selected?.battle?.gameType,
      sent: window.fixture?.sent?.slice(-3),
    };
  }, { room, modern });
  async function send(frame) {
    await page.evaluate(({ frame, modern }) => {
      const app = modern ? window.PS : window.app;
      app.receive(frame);
    }, { frame, modern });
  }
  const panel = page.locator('#battle-studio-assistant');
  const btn = name => panel.locator('[data-action=' + name + ']');
  const status = panel.locator('.status');
  const click = key => btn(key).click();
  const waitReady = async () => {
    await panel.waitFor({ state: 'visible', timeout: 22000 });
    await until(() => btn('suggest').isEnabled(), 'No ready request', 20000);
  };
  try {
    const historyUrl = 'chrome-extension://hnkdneieeochebeomaimnfekbmmjpcgo/history.html';
    if (values.history) {
      await page.goto(historyUrl);
      await page.waitForSelector('#save:enabled');
      assert(!await page.isChecked('#save'));
      await page.check('#save');
      await page.waitForFunction(()=>document.getElementById('notice').innerText.includes('starts'));
    }
    await offlineClient(ctx, client, showdown);
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    const first = current();
    assert(first);
    const initialID = nextRequest();
    async function loadRoom(spectator) {
      await until(async () => {
        const current = await readState();
        return current.connected === true || current.connected === 1;
      }, 'The local client failed to initialize', 10000);
      await send('|updateuser| ' + side + '|1|1|{}');
      await send('>' + room + '\n|init|battle\n|title|p1 vs. p2\n' + first.view.events.join('\n'));
      await delay(200);
      if (spectator) {
        await page.evaluate(({ room, modern }) => {
          (modern ? window.PS : window.app).focusRoom(room);
        }, { room, modern });
        await popup(page, '#connect', 'Spectators cannot control');
        assert.equal(await panel.count(), 0);
      }
      await send('>' + room + '\n|request|' + JSON.stringify({ ...first.view.request, rqid: initialID }));
      await page.evaluate(({ room, modern }) => {
        const app = modern ? window.PS : window.app;
        app.focusRoom(room);
        app.rooms[room].battle.seekTurn(Infinity);
      }, { room, modern });
      await delay(700);
    }
    await loadRoom(values.guards);
    if (values.guards) {
      await popup(page, '#connect');
      await page.bringToFront();
      await waitReady();
      await page.reload({ waitUntil: 'load', timeout: 45000 });
      await loadRoom(false);
      assert.equal(await panel.count(), 0, 'Reload must revoke the selected seat');
      assert(!(await orders()).some(v => /\/(?:choose|team) /.test(v)));
      console.log('Reloaded the same battle. Control was released and no choices were sent.');
    }
    console.log('Client ready', await readState());
    await popup(page, '#connect');
    await page.bringToFront();
    await waitReady();
    console.log('Panel bounds', await panel.boundingBox(), 'focused', await page.evaluate(() => document.hasFocus()));
    console.log('Connected to website fixture without opening practice', await status.innerText());
    assert.equal(ctx.pages().length, 1);
    assert.equal(await panel.locator('select').inputValue(), 'maximum');
    assert.match(await panel.locator('.queue summary').innerText(), /Off/);
    if (await panel.locator('select').isVisible()) await panel.locator('select').selectOption('balanced');
    await click('suggest');
    await until(async () => (await panel.locator('h3').innerText()).length > 0, 'Missing advice', 15000);
    console.log('Suggestion', await panel.locator('h3').innerText());
    if (values['join-turn'] && ['gen9ou', 'gen9randombattle'].includes(format)) {
      assert.match(await panel.locator('section').innerText(), /Guided search/);
      assert(!/fallback/i.test(await panel.locator('section').innerText()));
      assert(await panel.locator('.row').count() >= 2, 'The search engine did not recover from the history');
    }
    assert.equal((await orders()).filter(v => /\/(?:choose|team) /.test(v)).length, 0);
    if (capture) {
      mkdirSync(capture, { recursive: true });
      await panel.screenshot({ path: join(capture, 'companion.png') });
    }
    const moves = async () => (await orders()).filter(v => /\/(?:choose|team) /.test(v));
    const recommended = await panel.locator('h3').innerText();
    await click('once');
    await until(async () => (await moves()).length, 'No order submitted', 18000);
    await until(async () => await status.innerText() === 'Paused', 'One turn did not pause');
    assert.equal(await panel.locator('h3').innerText(), recommended, 'One turn changed the displayed order');
    assert.equal((await moves()).length, 1);
    let forced = 0, tera = 0, switches = 0, targets = 0;
    let lastOrder, correctedOrders = 0;
    let last = first.view.events;
    // Decode the actual client wire order back into the referee vocabulary.
    // A classic preview submits all six slots; this runner exposes lead only.
    const apply = cmd => {
      const our = current();
      assert(our);
      const request = our.view.request;
      const roster = request.side.pokemon.length;
      const picks = previewCount(our);
      const normalized = decodeOrder(cmd, room, requestID, picks, roster);
      if (request.teamPreview && request.maxChosenTeamSize && !our.extended) {
        assert([...normalized.slice(5)].every(c => our.legal.includes('team ' + c)));
      } else {
        assert(our.legal.includes(normalized), 'Not offered to this player: ' + normalized);
      }
      if (request.update) {
        assert(lastOrder && lastOrder !== normalized, 'Repeated an order after a hidden restriction');
        correctedOrders++;
      }
      lastOrder = normalized;
      if (our.view.request.forceSwitch) forced++;
      if (normalized.includes('terastallize')) tera++;
      if (normalized.includes('switch ')) switches++;
      if (/[+-][123]/.test(normalized)) targets++;
      do {
        offers = sim.next(offers.value.map(o => o.side === side ? normalized : o.extended?.action ?? tactical(o, format).action));
      } while (!offers.done && !current());
    };
    apply((await moves())[0]);
    console.log('One order accepted by local Showdown, then paused');
    if (values.quick) {
      await click('stop');
      await panel.waitFor({ state: 'detached' });
      return;
    }
    const sendNext = async () => {
      const offer = current();
      assert(offer);
      const { request, events } = offer.view;
      assert.deepEqual(last, events.slice(0, last.length));
      const fresh = events.slice(last.length);
      last = events;
      if (fresh.length) await send('>' + room + '\n' + fresh.join('\n'));
      await send('>' + room + '\n|request|' + JSON.stringify({ ...request, rqid: nextRequest() }));
      await page.evaluate(({ room, modern }) => {
        const app = modern ? window.PS : window.app;
        app.rooms[room].battle.seekTurn(Infinity);
      }, { room, modern });
    };
    await sendNext();
    await waitReady();
    assert.equal((await moves()).length, 1);
    const picker = panel.locator('select');
    if (await picker.isVisible()) {
      await picker.selectOption('maximum');
      await click('once');
      await until(async () => (await status.innerText()) === 'Thinking…', 'Search did not start');
      await click('pause');
      await delay(3200);
      assert.equal((await moves()).length, 1, 'Paused order reached the client');
      if (values.guards) {
        const pending = async () => {
          await click('auto');
          await until(async () => (await status.innerText()) === 'Thinking…', 'Autoplay did not start');
        };
        const paused = async () => {
          await until(async () => (await status.innerText()) === 'Paused', 'Takeover did not pause');
          await delay(1000);
          assert.equal((await moves()).length, 1, 'Cancelled search reached Showdown');
        };
        await pending();
        await page.keyboard.press('Escape');
        await paused();
        await pending();
        const other = await ctx.newPage();
        await other.bringToFront();
        await delay(250);
        assert.equal(await other.locator('#battle-studio-assistant').count(), 0);
        await page.bringToFront();
        await other.close();
        await paused();
        await pending();
        await page.mouse.click(2, 2);
        await paused();
        await pending();
        await click('stop');
        await panel.waitFor({ state: 'detached' });
        await delay(3300);
        assert.equal((await moves()).length, 1);
        await popup(page, '#connect');
        await page.bringToFront();
        await waitReady();
        assert.equal(await btn('auto').getAttribute('aria-pressed'), 'false');
        assert.equal(await panel.locator('input').isChecked(), false);
        await delay(700);
        assert.equal((await moves()).length, 1);
        console.log('Spectator rejected. Escape, losing the tab, a manual click and Stop all cancelled Autoplay.');
      }
      await picker.selectOption('eco');
      console.log('Cancelled a pending maximum search');
    }
    if (values.guards) await panel.locator('input').check();
    else await click('suggest');
    await until(async () => (await panel.locator('h3').innerText()).length > 0, 'Missing turn analysis', 15000);
    assert.equal((await moves()).length, 1, 'Suggestion submitted a choice');
    if (capture) await panel.screenshot({ path: join(capture, 'turn.png') });
    if (values['expect-details']) {
      assert((await panel.locator('.comparison').innerText()).length > 15);
      const details = panel.locator('details.search');
      const summary = details.locator('summary');
      assert.match(await summary.innerText(), /Search details · .+ simulations/);
      const first = details.locator('.trial').first();
      assert(!await first.isVisible());
      await summary.click();
      assert(await first.isVisible());
      assert(await details.locator('.trial').count() <= 3);
      assert.match(await first.innerText(), /trials?/);
      assert.match(await details.innerText(), /possibilities/);
      const trialRows = details.locator('tbody tr');
      const labels = await panel.locator('.row span').allTextContents();
      assert(labels.length >= 2 && labels.length <= 3);
      assert.match(await panel.locator('.analysis').innerText(), /Estimated win chances/);
      const pct = (await panel.locator('.row b').allTextContents()).map(t => parseInt(t));
      assert.equal(await panel.locator('.rank').count(), Number(pct.some(n => n > pct[0])));
      assert.deepEqual(await trialRows.locator('th').allTextContents(), labels);
      for (let i = 0; i < labels.length; i++) {
        const [n, us, them] = await trialRows.nth(i).locator('td').allTextContents();
        assert(Number(n.replace(/\D/g, '')) > 0);
        for (const value of [us, them]) assert.match(value, /^(?:<1|>99|\d{1,2}|100)%$/);
      }
      assert(await details.evaluate(el => el.scrollWidth <= el.clientWidth));
      if (capture) await panel.screenshot({ path: join(capture, 'details.png') });
      await summary.click();
      const { closingPlan } = require('../dist/src/companion/closing.js');
      const goal = format === 'gen9ou' && closingPlan(current().view);
      const panelGoals = panel.locator('details.closing');
      assert.equal(await panelGoals.count(), Number(!!goal));
      if (goal) {
        const title = panelGoals.locator('summary');
        assert.match(await title.innerText(),new RegExp('Endgame plan · ' + goal.remaining + ' foe'));
        await title.click();
        const notes = await panelGoals.innerText();
        for (const text of [goal.line,goal.cover].filter(Boolean)) assert(notes.includes(text));
        assert(notes.includes('typing alone'));
        assert(await panelGoals.evaluate(el => el.scrollWidth <= el.clientWidth));
        if (capture) await panel.screenshot({ path: join(capture, 'endgame.png') });
        console.log('Checked OU finishing attack and cover against the public view.');
        await title.click();
      }
      await summary.click();
      const size = page.viewportSize();
      await page.setViewportSize({ width: 1170, height: 630 });
      // Resize may trigger history.replaceState on the selected URL.
      // Repeat the event even if the client no longer does this itself.
      await page.evaluate(() => history.replaceState(history.state, '', location.href));
      await delay(700);
      assert.equal(await panel.count(), 1, 'Lost the selected document while resizing');
      const scroll = panel.locator('.analysis');
      await until(() => scroll.evaluate(el => el.scrollHeight > el.clientHeight), 'Details should scroll');
      await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
      for (const selector of ['header', '.actions', 'footer']) {
        assert(await panel.locator(selector).evaluate(el => {
          const rect = el.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
        }), 'Keep ' + selector + ' in view');
      }
      if (capture) await panel.screenshot({ path: join(capture, 'short.png') });
      await page.setViewportSize(size);
      await summary.click();
      assert(!await first.isVisible());
      assert.equal((await moves()).length, 1);
      console.log('Opened simulated moves without submitting a choice');
    }
    await click('auto');
    while (!offers.done) {
      assert(step < 350);
      const responses = await until(async () => {
        const values = await moves();
        return values.length >= step && values;
      }, 'No battle order for request ' + step, 20000);
      assert.equal(responses.length, step, 'Multiple orders for one request');
      apply(responses.at(-1));
      if (!offers.done) await sendNext();
    }
    const result = offers.value;
    assert(correctedOrders <= result.unavailable);
    await send('>' + room + '\n' + (result.winner === 'tie' ? '|tie' : '|win|' + result.winner));
    await panel.waitFor({ state: 'detached', timeout: 15000 });
    assert.equal((await moves()).length, step);
    assert.equal(ctx.pages().length, 1);
    if (values.history) {
      await page.goto(historyUrl);
      await page.waitForSelector('#save:enabled');
      assert(await page.isChecked('#save'));
      await page.waitForFunction(async () => (await battleHistory.read()).games.length === 1);
      await page.click('#reload');
      await page.waitForSelector('#rows tr',{timeout:9000});
      const recorded = await page.evaluate(async()=> (await battleHistory.read()).games);
      assert.equal(recorded.length,1);
      const [g]=recorded;
      assert.equal(g.result,result.winner==='tie'?'tie':result.winner===side?'win':'loss');
      assert.equal(g.format,format);
      assert(g.turns>0 && g.played>0);
      assert(!JSON.stringify(recorded).includes('battle-'));
      if (capture) await page.screenshot({path:capture+'-history.png',fullPage:true});
      await page.selectOption('#mode','advice');
      assert.equal(await page.locator('#rows tr').count(),0);
      await page.selectOption('#mode','sent');
      assert.equal(await page.locator('#rows tr').count(),1);
      await page.uncheck('#save');
      await page.waitForFunction(()=>document.getElementById('notice').innerText.includes('off'));
      assert.equal(await page.locator('#rows tr').count(),1);
      const privacy = await page.evaluate(async () => {
        await battleHistory.reset(true);
        const {epoch} = await battleHistory.read();
        const pending = battleHistory.create(epoch,'gen9ou');
        battleHistory.note(pending, 1, true, 0.6);
        await battleHistory.reset(false);
        await battleHistory.reset(true);
        await battleHistory.finish(pending, {turns: 17, result:'loss'});
        await battleHistory.reset(false);
        return (await battleHistory.read()).games.length;
      });
      assert.equal(privacy, 1, 'An expired opt-in saved a result after recording was re-enabled');
      await page.click('#erase');
      await page.click('#delete');
      await page.waitForFunction(()=>document.getElementById('notice').innerText.includes('cleared'));
      await page.reload();
      await page.waitForSelector('#save:enabled');
      assert(!await page.isChecked('#save'));
      assert.equal(await page.locator('#rows tr').count(),0);
      console.log('History opt-in, score, filters, disabled state and erase all verified');
    }
    console.log('Completed local match through official client', {
      format, side, turns: result.turns, requests: step, forced, tera, switches, targets,
      correctedOrders, otherCorrections: result.unavailable - correctedOrders, unavailable: result.unavailable, result: result.winner,
    });
  } catch (e) {
    console.log('Client state', await readState().catch(() => null));
    console.log('Panel', (await panel.count()) && await panel.locator('section').innerText());
    console.log('First errors', faults.slice(0, 8));
    throw e;
  } finally {
    sim.return();
  }
}
