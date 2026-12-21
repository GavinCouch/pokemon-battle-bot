// The real add-on runs unchanged. WebDriver BiDi injects a memory socket
// and serves the official client build to a fresh offline Firefox profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { decodeOrder, localResources, socketFixture } from './check-showdown.mjs';

const require = createRequire(import.meta.url);
const { match } = require('../dist/src/battle.js');
const { tactical } = require('../dist/src/tactics/rank.js');

async function fixture(socket, resolveFile) {
  const calls = new Map();
  let id = 0;
  function send(method, params) {
    const seq = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(method + ' timed out')), 30000);
      calls.set(seq, event => {
        clearTimeout(timer);
        calls.delete(seq);
        if (event.type === 'error') reject(Error(method + ': ' + event.message));
        else resolve(event.result);
      });
      socket.send(JSON.stringify({ id: seq, method, params }));
    });
  }
  socket.on('message', raw => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'event') return calls.get(msg.id)?.(msg);
    if (msg.method !== 'network.beforeRequestSent' || !msg.params.isBlocked) return;
    const { request, navigation } = msg.params;
    const id = request.request;
    try {
      const url = new URL(request.url);
      const kind = navigation ? 'document' : request.destination;
      const resource = resolveFile(url, request.method, kind);
      const body = resource.path ? readFileSync(resource.path) : Buffer.from(resource.body || '');
      const headers = Object.entries({ 'Content-Type': resource.contentType, ...resource.headers })
        .map(([name, value]) => ({ name, value: { type: 'string', value } }));
      void send('network.provideResponse', {
        request: id, statusCode: 200, headers, body: { type: 'base64', value: body.toString('base64') },
      }).catch(e => console.error(e.message.slice(0, 150)));
    } catch {
      void send('network.failRequest', { request: id }).catch(() => {});
    }
  });
  await once(socket, 'open');
  const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
  assert.equal(contexts.length, 1);
  const context = contexts[0].context;
  await send('session.subscribe', { events: ['network.beforeRequestSent'], contexts: [context] });
  await send('network.addIntercept', {
    phases: ['beforeRequestSent'], contexts: [context],
    urlPatterns: ['http', 'https'].map(protocol => ({ type: 'pattern', protocol })),
  });
  await send('script.addPreloadScript', {
    contexts: [context], functionDeclaration: socketFixture.toString(),
  });
  return async (fn, ...args) => {
    const expression = 'JSON.stringify((' + fn + ')(...' + JSON.stringify(args) + ') ?? null)';
    const reply = await send('script.evaluate', {
      expression, target: { context }, awaitPromise: true,
    });
    if (reply.type === 'exception') throw Error(reply.exceptionDetails.text);
    return JSON.parse(reply.result.value);
  };
}

export async function offlineFirefox({ values, ws, wd, script, popup, until, windows }) {
  const endpoint = new URL(ws);
  assert(endpoint.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname));
  const { format, client, showdown } = values;
  const modern = showdown === 'new';
  const side = values.seat || 'p1';
  assert(['p1', 'p2'].includes(side));
  const resources = localResources(client, showdown);
  const room = 'battle-' + format + '-68001';
  const url = 'https://play.pokemonshowdown.com/' + room;
  const sim = match(Number(values.seed ?? 4281), { p1: 'you', p2: 'opponent' }, format);
  const socket = new WebSocket(endpoint);
  const panel = 'document.querySelector("#battle-studio-assistant")?.shadowRoot';
  const press = async key => {
    const el = await until(() => script('return ' + panel + '?.querySelector(arguments[0])',
      '[data-action=' + key + ']:enabled'), 'Missing ' + key, 25000);
    await wd('element/' + el['element-6066-11e4-a52e-4f735466cecf'] + '/click', {});
  };
  let snapshot;
  try {
    const js = await fixture(socket, resources);
    snapshot = () => js((room, modern) => {
      const app = modern ? window.PS : window.app;
      const active = app?.rooms?.[room];
      return {
        path: location.pathname, focused: document.hasFocus(), fixture: !!window.fixture,
        connected: modern ? app?.connection?.connected : app?.socket?.readyState === 1,
        rqid: active?.request?.rqid, room: modern ? app?.room?.id : app?.curRoom?.id,
        status: document.querySelector('#battle-studio-assistant')?.shadowRoot?.querySelector('.status')?.textContent,
        orders: window.fixture?.sent.filter(s => s.startsWith(room + '|/choose ') || s.startsWith(room + '|/team ')),
      };
    }, room, modern);
    let historyUrl;
    if (values.history) {
      historyUrl = new URL('history.html', await popup(null)).href;
      await wd('url', { url: historyUrl });
      await until(() => script("return !!document.querySelector('#save:enabled')"), 'History disabled');
      assert.equal(await script("return document.getElementById('save').checked"), false);
      await script("document.getElementById('save').click()");
      await until(() => script("return document.getElementById('notice').innerText.includes('starts')"), 'History opt-in failed');
    }
    await wd('url', { url });
    await until(async () => (await snapshot()).connected, 'Client not connected to offline socket', 18000);
    const send = frame => js((modern, line) => { (modern ? window.PS : window.app).receive(line); }, modern, frame);
    await send('|updateuser| ' + side + '|1|1|{}');
    let offers = sim.next(), last = [], step = 0, replacements = 0;
    let lastOrder, correctedOrders = 0;
    while (!offers.done) {
      const our = offers.value.find(o => o.side === side);
      let decision;
      if (our) {
        const { events, request } = our.view;
        assert.deepEqual(events.slice(0, last.length), last);
        const update = events.slice(last.length);
        last = events;
        if (update.length) await send('>' + room + '\n' +
          (step === 0 ? '|init|battle\n|title|p1 vs. p2\n' : '') + update.join('\n'));
        if (!step) await delay(200);
        await send('>' + room + '\n|request|' + JSON.stringify({ ...request, rqid: ++step }));
        await js((room, modern) => {
          const app = modern ? window.PS : window.app;
          app.focusRoom(room);
          app.rooms[room].battle.seekTurn(Infinity);
        }, room, modern);
        if (step === 1) {
          await delay(700);
          console.log('Offline client initialized', await snapshot());
          await popup(1);
          await press('suggest');
          await until(() => script('return ' + panel + '?.querySelector("h3")?.innerText'),
            'No recommendation', 16000);
          assert.deepEqual((await snapshot()).orders, []);
          assert.equal((await windows()).length, 1);
          await press('once');
        } else if (step === 2) {
          await until(() => script('return !!' + panel + '?.querySelector("[data-action=once]:enabled")'),
            'One turn did not pause');
          assert.equal((await snapshot()).status, 'Paused');
          await press('auto');
        }
        const orders = await until(async () => {
          const { orders } = await snapshot();
          return orders.length >= step && orders;
        }, 'No client order at step ' + step, 20000);
        assert.equal(orders.length, step);
        decision = decodeOrder(orders.at(-1), room, step);
        assert(our.legal.includes(decision), 'Unrecognized order ' + decision);
        if (request.update) {
          assert(lastOrder && lastOrder !== decision, 'Repeated an order after a hidden restriction');
          correctedOrders++;
        }
        lastOrder = decision;
        if (request.forceSwitch) replacements++;
        if (values.quick) {
          await press('stop');
          await until(async () => !(await snapshot()).status, 'Stop failed');
          console.log('Applied exactly one legal choice', decision);
          return;
        }
      }
      offers = sim.next(offers.value.map(o => o.side === side ? decision : tactical(o, format).action));
      assert(step < 400);
    }
    const result = offers.value;
    assert(correctedOrders <= result.unavailable);
    await send('>' + room + '\n' + (result.winner === 'tie' ? '|tie' : '|win|' + result.winner));
    await until(async () => !(await snapshot()).status, 'No release after game end');
    assert.equal((await snapshot()).orders.length, step);
    assert.equal((await windows()).length, 1);
    if (values.history) {
      await wd('url', { url: historyUrl });
      await until(() => script("return !!document.querySelector('#save:enabled')"), 'History unavailable at game end');
      await script("document.getElementById('reload').click()");
      const cells = await until(() => script("return document.querySelectorAll('#rows tr').length === 1 && Array.from(document.querySelectorAll('#rows td'), c => c.innerText)"), 'Missing match');
      assert.equal(cells[1], format);
      assert.equal(cells[2], result.winner === 'tie' ? 'Tie' : result.winner === side ? 'Win' : 'Loss');
      assert(+cells[3] > 0 && +cells[5] > 0);
      console.log('Verified history in profile', cells.slice(1, 6));
    }
    console.log('Verified Firefox match', { format, side, turns: result.turns, requests: step, replacements,
      correctedOrders, otherCorrections: result.unavailable - correctedOrders, unavailable: result.unavailable, winner: result.winner });
  } catch (e) {
    if (snapshot) console.error('Offline state', await snapshot().catch(() => null));
    throw e;
  } finally {
    socket.close();
    sim.return();
  }
}
