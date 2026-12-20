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
    return route.fulfill(resolveFile(new URL(req.url()), req.method(), req.resourceType()));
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
  let step = 0;
  function current() {
    return !offers.done && offers.value.find(o => o.side === side);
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
    await offlineClient(ctx, client, showdown);
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await until(async () => {
      const current = await readState();
      return current.connected === true || current.connected === 1;
    }, 'The local client failed to initialize', 10000);
    await send('|updateuser| ' + side + '|1|1|{}');
    const first = current();
    assert(first);
    await send('>' + room + '\n|init|battle\n|title|p1 vs. p2\n' + first.view.events.join('\n'));
    await delay(200);
    if (values.guards) {
      await page.evaluate(({ room, modern }) => {
        (modern ? window.PS : window.app).focusRoom(room);
      }, { room, modern });
      await popup(page, '#connect', 'Spectators cannot control');
      assert.equal(await panel.count(), 0);
    }
    await send('>' + room + '\n|request|' + JSON.stringify({ ...first.view.request, rqid: ++step }));
    await page.evaluate(({ room, modern }) => {
      const app = modern ? window.PS : window.app;
      app.focusRoom(room);
      app.rooms[room].battle.seekTurn(Infinity);
    }, { room, modern });
    await delay(700);
    console.log('Client ready', await readState());
    await popup(page, '#connect');
    await page.bringToFront();
    await waitReady();
    console.log('Panel bounds', await panel.boundingBox(), 'focused', await page.evaluate(() => document.hasFocus()));
    console.log('Connected to website fixture without opening practice', await status.innerText());
    assert.equal(ctx.pages().length, 1);
    await click('suggest');
    await until(async () => (await panel.locator('h3').innerText()).length > 0, 'Missing advice', 15000);
    console.log('Suggestion', await panel.locator('h3').innerText());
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
      const normalized = decodeOrder(cmd, room, step, picks, roster);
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
      await send('>' + room + '\n|request|' + JSON.stringify({ ...request, rqid: ++step }));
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
      const details = panel.locator('details');
      const summary = details.locator('summary');
      assert.match(await summary.innerText(), /Search details · .+ simulations/);
      const first = details.locator('.trial').first();
      assert(!await first.isVisible());
      await summary.click();
      assert(await first.isVisible());
      assert(await details.locator('.trial').count() <= 3);
      assert.match(await first.innerText(), /trials?/);
      assert.match(await details.innerText(), /possibilities/);
      if (capture) await panel.screenshot({ path: join(capture, 'details.png') });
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
