import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { match, type Offer, type Side } from '../src/battle';
import { engineFactory, type Factory } from '../src/companion/engine';
import { WebsiteBattle, websiteOffer, type Seat, type Snapshot } from '../src/companion/website';
import { FORMATS } from '../src/formats';
import { tactical } from '../src/tactics/rank';

const source = readFileSync('extension/showdown.js', 'utf8') + '\nshowdownPage';

function first(format = 'gen9randombattle', seat: Side = 'p1'): Offer {
  const sim = match(1678, { p1: 'me', p2: 'rival' }, format);
  const options = sim.next();
  assert(!options.done);
  sim.return(undefined as never);
  return options.value.find(v => v.side === seat)!;
}

function setup(format = 'gen9randombattle', seat: Side = 'p1', id = 98765) {
  const room = 'battle-' + format + '-' + id;
  const identity: Seat = { room, seat, format, gameType: format.includes('doubles') ? 'doubles' : 'singles' };
  const offer = first(format, seat);
  const events = offer.view.events.filter(s => s.length > 1);
  const snapshot: Snapshot = { ...identity, request: offer.view.request, events, rqid: 2 };
  return { identity, offer, snapshot };
}

for (const format of FORMATS) {
  test('website and benchmark choices agree in ' + format, async () => {
    for (const seat of ['p1', 'p2'] as const) {
      const { identity, offer, snapshot } = setup(format, seat);
      const engine = new WebsiteBattle(identity, engineFactory());
      try {
        const info = await engine.start();
        assert.equal(info.tested, true);
        assert.equal(info.mode, 'Tactical');
        assert.deepEqual(websiteOffer(identity, snapshot).legal, offer.legal);
        const expected = tactical(offer, format).action;
        for (const execute of [false, true]) {
          const reply = await engine.think(snapshot, 'eco', execute);
          assert.equal(reply.action, expected);
          assert(reply.label);
          assert.equal(reply.rqid, snapshot.rqid);
        }
      } finally { engine.close(); }
    }
  });
}

test('a new or unbenchmarked standard doubles format can request four at preview', async () => {
  const { snapshot } = setup('gen9ou');
  const seat: Seat = { room: 'battle-gen9vgc2024regg-123', seat: 'p1',
    format: 'gen9vgc2024regg', gameType: 'doubles' };
  assert(snapshot.request.teamPreview);
  snapshot.request.maxChosenTeamSize = 4;
  const session = new WebsiteBattle(seat, engineFactory());
  try {
    assert.equal((await session.start()).tested, false);
    const result = await session.think({ ...snapshot, ...seat,
      events: snapshot.events.map(e => e === '|gametype|singles' ? '|gametype|doubles' : e) }, 'eco', true);
    assert.match(result.action, /^team [1-6]{4}$/);
    assert.equal(new Set(result.action.slice(5)).size, 4);
  } finally { session.close(); }
});

test('one profile per room and seat, a stale request cannot replace the current view', async () => {
  const { identity, snapshot } = setup();
  const session = new WebsiteBattle(identity, engineFactory());
  try {
    assert.throws(() => new WebsiteBattle(identity, engineFactory()), /already connected/);
    await session.think(snapshot, 'eco', false);
    await assert.rejects(session.think({ ...snapshot, rqid: 1 }, 'eco', true), /History changed/);
    await assert.rejects(session.think({ ...snapshot, seat: 'p2' }, 'eco', true), /battle changed/);
    await assert.rejects(session.think({ ...snapshot, events: [...snapshot.events, '|win|p1'] }, 'eco', true));
    await assert.rejects(session.think({ ...snapshot, events: snapshot.events.slice(0, -1) }, 'eco', true));
    await assert.rejects(session.think({ ...snapshot, room: snapshot.room + '1' }, 'eco', false));
  } finally { session.close(); }
  new WebsiteBattle(identity, engineFactory()).close();
});

test('pause invalidates the worker result and closing invalidates the seat', async () => {
  const { identity, snapshot, offer } = setup();
  let finish!: () => void;
  const factory: Factory = () => ({
    decide: () => new Promise(resolve => { finish = () => resolve({ action: offer.legal[0] }); }),
    stop() {},
  });
  const session = new WebsiteBattle(identity, factory);
  try {
    const pending = session.think(snapshot, 'eco', true);
    await new Promise(resolve => setImmediate(resolve));
    session.pause();
    finish();
    await assert.rejects(pending, /cancelled/);
  } finally { session.close(); }
  await assert.rejects(session.think(snapshot, 'eco', true), /unavailable/);
});

test('website opens at Maximum, reuses it when omitted and honors explicit choices', async t => {
  const { identity, snapshot } = setup();
  const levels: string[] = [];
  const session = new WebsiteBattle(identity, (format, side, seed, strength) => {
    levels.push(strength);
    return engineFactory()(format, side, seed, strength);
  });
  t.after(() => session.close());
  await session.start();
  assert.deepEqual(levels, ['maximum']);
  for (const level of [undefined, 'eco', 'balanced', 'maximum'] as const) {
    await session.think(snapshot, level, false);
  }
  assert.deepEqual(levels, ['maximum', 'eco', 'balanced', 'maximum']);
  await assert.rejects(session.think(snapshot, null as any, false), /Invalid engine selection/);
});

test('play one turn uses the displayed recommendation while the request and budget match', async () => {
  const { identity, snapshot, offer } = setup();
  let calls = 0;
  const session = new WebsiteBattle(identity, () => ({
    async decide() { return { action: offer.legal[calls++] }; },
    stop() {},
  }));
  try {
    const recommended = await session.think(snapshot, 'balanced', false);
    const decision = await session.think(structuredClone(snapshot), 'balanced', true);
    assert.equal(decision.action, recommended.action);
    assert.equal(calls, 1);
    await session.think(snapshot, 'maximum', false);
    await session.think({ ...snapshot, rqid: 3 }, 'maximum', false);
    assert.equal(calls, 3);
  } finally { session.close(); }
});

function classic() {
  const { snapshot } = setup();
  const id = snapshot.room + '-privatepw';
  const order: string[] = [];
  const room = { id, side: 'p1', request: { ...snapshot.request, rqid: 22 },
    controlsShown: true, choice: { choices: [] as string[], waiting: false },
    battle: { stepQueue: [...snapshot.events,
      '|c|bot|/choose switch 5', '|pm|a|b|private', '|chat|secret|hello', '|html|private', '|request|private'],
    gameType: 'singles', atQueueEnd: true, turn: 1, ended: false },
    endTurn() { order.push(this.choice.choices.join(', ')); this.choice.waiting = true; },
    sendDecision() {},
  };
  const app = { rooms: { [id]: room }, curRoom: room,
    socket: { readyState: 1 }, user: { get: () => 'p1' } };
  const win: any = { app, performance: { timeOrigin: 42741 }, Config: { server: { id: 'showdown' } } };
  win.top = win;
  const location = { origin: 'https://play.pokemonshowdown.com', pathname: '/' + id, hash: '' };
  const doc = { visibilityState: 'visible', hasFocus: () => true };
  const client = runInNewContext(source, { location, window: win, document: doc });
  return { client, app, room, order, location, doc, win };
}

test('read only this seat. Ignore chat, arbitrary commands and private-room credentials', () => {
  const { client, room, order } = classic();
  Object.assign(room.request, { key: 'private', token: 'private', nickname: 'private' });
  const view = client().view;
  assert(view && !/private|secret|choose switch/.test(view));
  assert(client({ expected: view, action: 'move 1\n/join lobby' }).error);
  assert.deepEqual(order, []);
  assert(client({ expected: view, action: 'move 1' }).sent);
  assert.equal(client({ expected: view, action: 'move 1' }).state, 'waiting');
  assert.deepEqual(order, ['move 1']);
});

test('a reload at the same address cannot inherit an order from the original document', () => {
  const { client, win, order } = classic();
  const { view, documentStart } = client();
  assert.equal(documentStart, 42741);
  assert(!view.includes('documentStart'));
  win.performance.timeOrigin++;
  assert.equal(client().view, view);
  assert.match(client({ expected: view, action: 'move 1', documentStart }).error, /reloaded/);
  assert.deepEqual(order, []);
});

test('changed room, tab, request, order, account, connection and history block submission', () => {
  for (const alter of [
    (x: ReturnType<typeof classic>) => { x.room.id += '-other'; },
    x => { x.location.origin = 'https://play.pokemonshowdown.com.example.org'; },
    x => { x.win.Config.server.id = 'custom'; },
    x => { x.location.pathname += 'x'; },
    x => { x.room.request.rqid++; },
    x => { x.room.choice.choices.push('move 2'); },
    x => { x.room.request.side.pokemon[0].condition = '10/205'; },
    x => { x.app.user.get = () => 'unrelated'; },
    x => { x.doc.visibilityState = 'hidden'; },
    x => { x.doc.hasFocus = () => false; },
    x => { x.app.socket.readyState = 3; },
    x => { x.room.battle.stepQueue.push('|turn|7'); },
    x => { x.room.battle.ended = true; },
    x => { x.room.side = ''; },
  ] as ((x: ReturnType<typeof classic>) => void)[]) {
    const x = classic();
    const expected = x.client().view;
    assert(expected);
    alter(x);
    assert(!x.client({ expected, action: 'move 1' }).sent);
    assert.deepEqual(x.order, []);
  }
});

test('a private trap correction survives a turn but expires when the field changes', async () => {
  const { identity, snapshot } = setup();
  const session = new WebsiteBattle(identity, () => ({
    decide: async ({ legal }) => ({ action: legal.find(a => a.startsWith('switch ')) ?? legal[0] }),
    stop() {},
  }));
  const q = snapshot.request;
  assert('active' in q);
  const base = q.active[0];
  const play = async (trapped: boolean, event: string) => {
    const active = { ...base, trapped, maybeTrapped: !trapped };
    snapshot.rqid++;
    snapshot.events = [...snapshot.events, event];
    snapshot.request = { ...q, update: trapped, active: [active] };
    const result = await session.think(snapshot, 'eco', true);
    assert.equal(active.trapped, trapped, 'do not mutate the actual Showdown request');
    assert.equal((await session.think(snapshot, 'eco', false)).action, result.action);
    return result.action;
  };
  try {
    assert.match(await play(false, '|turn|2'), /^switch /);
    assert.match(await play(true, '|upkeep'), /^move /);
    assert.match(await play(false, '|turn|3'), /^move /);
    assert.match(await play(false, '|-endability|p2a: Opponent|Arena Trap'), /^switch /);
    assert.match(await play(true, '|upkeep'), /^move /);
    assert.match(await play(false, '|switch|p2a: Other|Pikachu|100/100'), /^switch /);
  } finally { session.close(); }
});

test('selected two-player results never include names, URLs or chat', () => {
  const { client, room, app } = classic();
  const {room:id,seat,gameType}=client({brief:true});
  const op={finishFor:{room:id,seat,gameType}};
  room.battle.stepQueue=['|player|p1|P1|','|player|p2|Another user|','|turn|18','|chat|other|secret','|win|Another user'];
  assert(!client().outcome);
  const result=client(op);
  assert.equal(result.outcome.result,'loss');
  assert.equal(result.outcome.turns,18);
  assert(!/Another|secret|private|battle-gen/i.test(JSON.stringify(result)));
  assert(!client({finishFor:{...op.finishFor,seat:'p2'}}).outcome);
  assert(!client({finishFor:{...op.finishFor,room:id+'0'}}).outcome);
  room.battle.stepQueue.pop();
  for (const [line,want] of [['|tie|','tie'],['|tie','tie'],['|win|P1','win'],['|win|unrelated',undefined]]) {
    room.battle.stepQueue.push(line!);
    assert.equal(client(op).outcome?.result,want);
    room.battle.stepQueue.pop();
  }
  room.battle.stepQueue.push('|win|P1');
  app.user.get=()=> 'other';
  assert(!client(op).outcome);
});

test('history counts unique requests and persists only a bounded summary', () => {
  const records=runInNewContext(readFileSync('extension/records.js','utf8')+'\nglobalThis.battleHistory',{});
  assert.equal(records.limit,200);
  assert(!records.create(null,'gen9ou'));
  assert(!records.create('yes','gen9ou?token'));
  const rec=records.create('one','gen9ou');
  const done={result:'win',turns:31,room:'private'};
  assert(!records.record(rec,done,100));
  records.note(rec,5,false,.67);
  records.note(rec,5,false,.66);
  records.note(rec,5,true,.66);
  records.note(rec,5,true,.66);
  records.note(rec,7,true,Infinity);
  records.note(rec,9,false,.84);
  const one=records.record(rec,done,100);
  assert.deepEqual(JSON.parse(JSON.stringify(one)),{
    date:100,format:'gen9ou',result:'win',turns:31,suggested:2,played:2,first:67,recent:84});
  assert(!records.record(rec,{...done,turns:-1},100));
  assert(!records.record(rec,{...done,result:'arbitrary'},100));
  const counts=records.summary([one,{...one,result:'loss'},{...one,result:'tie'}]);
  assert.deepEqual([counts.wins,counts.losses,counts.ties,counts.played,counts.score],[1,1,1,6,.5]);
  assert.equal(records.summary([]).score,null);
});

test('extension siteMessage tolerates stale SPA sender.url when tab url, documentId and binding match', async () => {
  const newUrl = 'https://play.pokemonshowdown.com/battle-gen9ou-222';
  const oldUrl = 'https://play.pokemonshowdown.com/battle-gen9ou-111';
  let released = 0;
  const sel = {
    id: 7, url: newUrl, room: 'battle-gen9ou-222', seat: 'p1', format: 'gen9ou',
    gameType: 'singles', client: 'Current', binding: 'bind-123', site: true, epoch: 0,
    documentId: 'doc-1', key: 'k-1', documentStart: 100,
  };
  const api = {
    tabs: {
      get: async () => ({ id: 7, active: true, url: newUrl }),
    },
    scripting: {
      executeScript: async () => [{
        frameId: 0,
        documentId: 'doc-1',
        result: {
          room: 'battle-gen9ou-222', seat: 'p1', format: 'gen9ou',
          gameType: 'singles', client: 'Current', rqid: 5, state: 'ready', turn: 1,
        },
      }],
    },
  };
  const ctx = runInNewContext(
    readFileSync('extension/site-worker.js', 'utf8') + '\n({ siteMessage, setSelected: v => { selected = v; } })',
    {
      api,
      URL,
      selected: sel,
      showdownPage: () => {},
      release: async () => { released++; },
      rpc: async () => ({}),
      battleHistory: { note() {}, async finish() {} },
    },
  );
  const okSender = {
    frameId: 0, url: oldUrl, documentId: 'doc-1', tab: { id: 7, active: true, url: newUrl },
  };
  const status = await ctx.siteMessage({ op: 'status', binding: 'bind-123' }, okSender);
  assert.deepEqual(JSON.parse(JSON.stringify(status)), { rqid: 5, state: 'ready', turn: 1 });
  assert.equal(released, 0);

  for (const bad of [
    { ...okSender, url: 'https://evil.example/battle-gen9ou-111' },
    { ...okSender, frameId: 1 },
    { ...okSender, documentId: 'doc-other' },
    { ...okSender, documentId: undefined },
    { ...okSender, tab: { id: 7, active: true } },
    { ...okSender, tab: { id: 8, active: true, url: newUrl } },
    { ...okSender, tab: { id: 7, active: true, url: oldUrl } },
  ]) {
    await assert.rejects(ctx.siteMessage({ op: 'status', binding: 'bind-123' }, bad), /Select this tab again/);
  }
  await assert.rejects(ctx.siteMessage({ op: 'status', binding: 'wrong' }, okSender), /Select this tab again/);

  const stopped = await ctx.siteMessage({ op: 'stop', binding: 'bind-123' }, { ...okSender, tab: { id: 7, active: true, url: oldUrl } });
  assert.deepEqual(JSON.parse(JSON.stringify(stopped)), { ok: true });
  assert.equal(released, 1);
});

function queueFixture() {
  const x = classic();
  const home = { searching: [] as string[], games: null as any };
  const rule = { id: 'gen9ou', searchShow: true, team: null };
  const entry = { name: 'Local team', format: rule.id, capacity: 6, team: 'private roster' };
  Object.assign(x.win, { BattleFormats: { [rule.id]: rule }, Storage: { teams: [entry] } });
  Object.assign(x.app.rooms, { '': home });
  const sent: string[] = [];
  const form = {
    querySelectorAll: (selector: string) => [selector.includes('name=format') ? format :
      selector.includes('name=team') ? team : submit],
    querySelector: () => null,
  };
  const title = { textContent: entry.name, lastChild: { textContent: entry.name } };
  const format = { value: rule.id, form };
  const team = { value: '0', form, querySelector: () => title };
  const submit = { form, disabled: false, isConnected: true, classList: { contains: () => false },
    click: () => sent.push(format.value) };
  Object.assign(x.app, { focusRoom() { Object.assign(x.app, { curRoom: home }); } });
  Object.assign(x.doc, { querySelectorAll: () => [form] });
  const { room, seat, gameType, client, documentStart, queue } = x.client({ brief: true, inspectQueue: true });
  assert.deepEqual({ ...queue }, { format: 'gen9ou', key: '0', label: 'Local team' });
  const operation = { documentStart, finishFor: { room, seat, gameType, client }, queueFor: queue };
  const finish = () => x.room.battle.stepQueue.push('|win|p1');
  return { ...x, home, rule, entry, format, team, submit, operation, finish, sent };
}

test('only a confirmed terminal player result can hand off an unchanged, available Home selection', () => {
  const x = queueFixture();
  assert(!x.client(x.operation).requested);
  x.finish();
  const first = x.client({ finishFor: x.operation.finishFor, inspectQueue: true });
  assert.equal(first.outcome.result, 'win');
  assert(!JSON.stringify(first).includes('private'));
  assert.deepEqual(x.sent, []);
  assert(x.client(x.operation).requested);
  assert.deepEqual(x.sent, ['gen9ou']);
  assert.deepEqual(x.order, []);
});

test('a finished game must clear from Home before its search is submitted', () => {
  const x = queueFixture();
  x.finish();
  x.home.games = { [x.room.id]: 'p1 vs p2*' };
  const probe = x.client({ finishFor: x.operation.finishFor, inspectQueue: true });
  assert(probe.queuePending && probe.queue);
  assert(!JSON.stringify(probe).includes('privatepw'));
  assert(!x.client(x.operation).requested);
  assert.deepEqual(x.sent, []);
  x.home.games = null;
  assert(x.client(x.operation).requested);
  assert.deepEqual(x.sent, ['gen9ou']);
});

test('ambiguous results, stale selection, another game, in-flight search and lost control all block queue', () => {
  const changes: Array<(x: ReturnType<typeof queueFixture>) => void> = [
    x => { x.room.battle.stepQueue.push('|tie|'); },
    x => { x.room.battle.stepQueue.pop(); x.room.battle.ended = true; },
    x => { x.operation.finishFor.client = 'Current'; },
    x => { x.room.side = 'p2'; },
    x => { x.app.user.get = () => 'other'; },
    x => { x.app.socket.readyState = 3; },
    x => { x.doc.hasFocus = () => false; },
    x => { x.win.performance.timeOrigin++; },
    x => { x.format.value = 'gen9randombattle'; },
    x => { x.team.value = '1'; },
    x => { x.entry.name = 'Replaced'; },
    x => { x.entry.capacity = 24; },
    x => { Object.assign(x.entry, { iconCache: '!' }); },
    x => { Object.assign(x.entry, { teamid: 1, loaded: false }); },
    x => { x.rule.searchShow = false; },
    x => { x.submit.disabled = true; },
    x => { x.home.searching = ['gen9ou']; },
    x => { x.home.games = { 'battle-other-2': 'another game' }; },
    x => { Object.assign(x.app, { focusRoom() {} }); },
    x => { Object.assign(x.app, { focusRoom() { Object.assign(x.app, { curRoom: x.home }); x.submit.disabled = true; } }); },
  ];
  for (const change of changes) {
    const x = queueFixture();
    x.finish();
    change(x);
    assert(!x.client(x.operation).requested, String(change));
    assert.deepEqual(x.sent, []);
  }
});

test('each result needs panel authorization and permits only one search with history disabled', async () => {
  for (const control of ['off', 'decline', 'pause', 'stop', 'changed', 'confirm']) {
    const x = queueFixture();
    const url = x.location.origin + x.location.pathname;
    const sender = { url, frameId: 0, documentId: 'doc', tab: { active: true, id: 3, url } };
    const selected = { ...sender.tab, ...x.client({ brief: true }), site: true, binding: 'test', epoch: 0 };
    const message = { op: 'status', inspectQueue: control !== 'off', binding: selected.binding };
    const api = { tabs: { get: async () => sender.tab }, scripting: {
      executeScript: async ({ args }: any) => [{ ...sender, result: x.client(args[0]) }],
    } };
    let prompts = 0;
    const siteMessage = runInNewContext(readFileSync('extension/site-worker.js', 'utf8') + '\nsiteMessage', {
      api, URL, selected, showdownPage: x.client, release() {}, rpc() {},
      async tell(_id: number, msg: any) {
        prompts++;
        assert.equal(msg.op, 'site-confirm-queue');
        if (control === 'pause') selected.epoch++;
        if (control === 'stop') sender.tab.active = false;
        if (control === 'changed') x.format.value = 'other';
        return { ok: control !== 'decline' };
      },
    });
    x.finish();
    // Retain the selection in this test double to simulate a delayed second poll.
    if (control === 'confirm') assert.equal((await siteMessage(message, sender)).queued, 'gen9ou');
    else await assert.rejects(siteMessage(message, sender), /Battle finished/);
    sender.tab.active = true;
    x.app.curRoom = x.room;
    await assert.rejects(siteMessage(message, sender), /Battle finished|Waiting for a new seat/);
    assert.equal(prompts, control === 'off' ? 0 : 1);
    assert.deepEqual(x.sent, control === 'confirm' ? ['gen9ou'] : []);
    assert.deepEqual(x.order, []);
  }
});

// Exercise the actual extension worker through its public panel messages.
// Advance a private clock between observations, never sleep or submit a move.
function queueWorker(changeDuringOpen = false) {
  let now = 1_000_000;
  const format = 'gen9ou';
  const queue = { format, key: 't4', label: 'Local team' };
  const room = (n: number) => 'battle-' + format + '-' + n;
  const origin = 'https://play.pokemonshowdown.com/';
  const tab = { id: 7, active: true, incognito: true, url: origin + room(1) };
  const sender = { tab, frameId: 0, documentId: 'doc', url: tab.url };
  const initial = { ...tab, room: room(1), seat: 'p1', format, gameType: 'singles', client: 'Current',
    documentId: sender.documentId, documentStart: 100, site: true, binding: 'panel-1', key: 'engine-1', epoch: 0 };
  let page: any, searches = 0;
  const opened: string[] = [], closed: string[] = [], handed: string[] = [];
  const adapter = ({ args: [op] }: any) => {
    assert.equal(op.documentStart, initial.documentStart);
    if (op.queueFor) {
      assert.deepEqual({ ...op.queueFor }, queue);
      searches++;
      tab.url = origin;
      return { ...page, requested: true };
    }
    return page;
  };
  const api = { tabs: { query: async () => [{ ...tab }], get: async () => ({ ...tab }) }, scripting: {
    executeScript: async (call: any) => [{ ...sender, result: adapter(call) }],
  } };
  const worker = runInNewContext(readFileSync('extension/site-worker.js', 'utf8') +
    '\n({ siteMessage, current: () => selected })', {
    api, URL, selected: initial, showdownPage: adapter, Date: { now: () => now },
    crypto: { randomUUID: () => 'panel-' + (opened.length + 1) },
    async rpc(msg: any) {
      if (msg.op === 'site-close') { closed.push(msg.key); return {}; }
      assert.equal(msg.op, 'site-open');
      assert.deepEqual(Object.keys(msg.seat).sort(), ['format', 'gameType', 'room', 'seat']);
      opened.push(msg.seat.room);
      if (changeDuringOpen) page = { ...page, queue: { ...queue, key: 't5' } };
      return { key: 'engine-' + (opened.length + 1), mode: 'Search', name: format, tested: true, revision: 'local' };
    },
    async tell(id: number, msg: any) {
      assert.equal(id, tab.id);
      assert.equal(msg.binding, 'panel-' + (handed.length + 1));
      if (msg.op === 'site-confirm-queue') return { ok: true, autoplay: true };
      assert.equal(msg.op, 'site-next');
      assert.equal(msg.next.autoplay, true);
      assert.deepEqual({ ...msg.next.queue }, queue);
      handed.push(msg.next.binding);
      return { ok: true };
    },
  });
  const send = (op: string, data = {}) =>
    worker.siteMessage({ op, binding: worker.current().binding, ...data }, sender);
  const finish = async (settle = false) => {
    page = { ended: true, error: 'Finished', outcome: { turns: 5, result: 'win' }, queue };
    if (settle) {
      page.queuePending = true;
      assert((await send('status', { inspectQueue: true })).settling);
      assert.equal(searches, 0);
      assert.deepEqual(closed, []);
      delete page.queuePending;
    }
    assert.equal((await send('status', { inspectQueue: true })).queued, format);
  };
  const poll = (queueState: string, ms: number, extra = {}) => {
    now += ms;
    page = { queueState, ...extra };
    return send('queue-status');
  };
  const next = (n: number, ms = 100, selection = queue) => {
    tab.url = origin + room(n);
    return poll('ready', ms, { client: initial.client, gameType: 'singles', format, room: room(n),
      seat: n % 2 ? 'p1' : 'p2', turn: 0, rqid: n % 2 ? 2 : 3, state: 'ready', queue: selection, queuedLadder: true });
  };
  return { finish, send, poll, next, room, queue, opened, closed, handed, current: worker.current, searches: () => searches };
}

test('continuous search renews its evidence and each automatic handoff uses a fresh binding', async () => {
  const x = queueWorker();
  for (const n of [2, 3]) {
    await x.finish(n === 2);
    assert(!x.current().follow.ack);
    // A slow search can exceed five minutes without losing its connection.
    for (let i = 0; i < 600; i++) assert.equal((await x.poll('searching', 550)).queueState, 'searching');
    assert(x.current().follow.ack);
    await x.poll('waiting', 500);
    await x.poll('waiting', n === 2 ? 500 : 7400, { room: x.room(n) });
    assert((await x.next(n)).joined);
    assert.equal(x.current().key, 'engine-' + n);
    assert.equal(x.current().room, x.room(n));
    assert.equal(x.current().submitted, undefined);
    await assert.rejects(x.send('status', { binding: 'panel-' + (n - 1) }), /Select this tab again/);
  }
  assert.equal(x.searches(), 2);
  assert.deepEqual(x.opened, [x.room(2), x.room(3)]);
  assert.deepEqual(x.closed, ['engine-1', 'engine-2']);
  assert.deepEqual(x.handed, ['panel-2', 'panel-3']);

  // Even an apparently fresh opening in an earlier room is not a new game.
  await x.finish();
  await x.poll('searching', 3000);
  assert.equal((await x.next(1)).queueState, 'paused');
  assert.deepEqual(x.opened, [x.room(2), x.room(3)]);
});

test('a team change during native startup closes the new seat without handing it control', async () => {
  const x = queueWorker(true);
  await x.finish();
  await x.poll('searching', 3000);
  assert.equal((await x.next(2)).queueState, 'paused');
  assert.deepEqual(x.opened, [x.room(2)]);
  assert.deepEqual(x.closed, ['engine-1', 'engine-2']);
  assert.deepEqual(x.handed, []);
});

test('a stale search, a different room or a changed Home team cannot inherit automatic play', async () => {
  for (const reason of ['late acknowledgment', 'expired gap', 'late arrival', 'room', 'key', 'label']) {
    const x = queueWorker();
    await x.finish();
    await x.poll('searching', reason === 'late acknowledgment' ? 30_001 : 3000);
    if (reason === 'expired gap') {
      await x.poll('waiting', 500);
      await x.poll('waiting', 5000);
      await x.poll('waiting', 3100);
    }
    if (reason === 'late arrival') await x.poll('waiting', 500);
    if (reason === 'room') await x.poll('waiting', 500, { room: x.room(8) });
    const changed = reason === 'key' || reason === 'label' ? { ...x.queue, [reason]: 'other' } : x.queue;
    assert(!(await x.next(2, reason === 'late arrival' ? 8001 : 100, changed)).joined, reason);
    assert.deepEqual(x.opened, [], reason);
    assert.deepEqual(x.handed, [], reason);
    assert.equal(x.current().follow.auto, false, reason);
  }
});

test('a forfeit during a decision defers the verified result to status without sending the old order', async () => {
  for (const op of ['play', 'suggest']) {
    const x = queueFixture();
    const url = x.location.origin + x.location.pathname;
    const sender = { url, frameId: 0, documentId: 'doc', tab: { active: true, id: 3, url } };
    const selected = { ...sender.tab, ...x.client({ brief: true }), site: true, binding: 'panel', epoch: 0 };
    const api = { tabs: { get: async () => sender.tab }, scripting: {
      executeScript: async ({ args }: any) => [{ ...sender, result: x.client(args[0]) }],
    } };
    const call = runInNewContext(readFileSync('extension/site-worker.js', 'utf8') + '\nsiteMessage', {
      api, URL, selected, showdownPage: x.client, tell: () => ({ ok: true, autoplay: true }),
      rpc(msg: any) {
        if (msg.op === 'site-think') x.finish();
        return { rqid: selected.rqid, action: 'move 1' };
      },
    });
    const message = { op, binding: selected.binding, rqid: selected.rqid };
    assert((await call(message, sender)).ended);
    assert((await call(message, sender)).ended);
    assert.deepEqual(x.order, []);
    assert.deepEqual(x.sent, []);
    assert.equal((await call({ ...message, op: 'status', inspectQueue: true }, sender)).queued, 'gen9ou');
    assert.deepEqual(x.sent, ['gen9ou']);
  }
});
