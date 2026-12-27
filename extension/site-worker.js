'use strict';

// Runs in the extension worker. Never read a website tab until the user
// explicitly connects that tab through the toolbar.
function isShowdown(url) {
  try { return new URL(url).origin === 'https://play.pokemonshowdown.com'; }
  catch { return false; }
}

async function foreground() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function sameSeat(c, state) {
  return ['room', 'seat', 'format', 'gameType', 'client'].every(k => c[k] === state[k]);
}

async function inspectSite(tab, op, c) {
  if (!tab?.active || !isShowdown(tab.url)) throw Error('Select a battle on play.pokemonshowdown.com.');
  // A tab can be reloaded at the exact same address during analysis.
  // Keep every submission bound to the document that mounted the panel.
  const scope = c?.documentId ? { documentIds: [c.documentId] } : { frameIds: [0] };
  const [frame] = await api.scripting.executeScript({
    target: { tabId: tab.id, ...scope }, world: 'MAIN', func: showdownPage,
    args: [c ? { ...op, documentStart: c.documentStart } : op],
  });
  if (frame?.frameId !== 0 || (c?.documentId && c.documentId !== frame.documentId) || !frame.result) throw Error('Showdown is unavailable. Reconnect in the battle tab.');
  return frame.result;
}

function disconnectIdle() {
  if (service || selected || opening) return;
  const old = port;
  port = undefined;
  old?.disconnect();
}

async function connectSite() {
  const tab = await foreground();
  const probe = await inspectSite(tab, { brief: true });
  if (probe.error) throw Error(probe.error);
  await release();
  const { room, seat, format, gameType, client } = probe;
  const c = { id: tab.id, url: tab.url, room, seat, format, gameType, client,
    binding: crypto.randomUUID(), site: true, epoch: 0, documentStart: probe.documentStart };
  if (!port) connect();
  const result = await rpc({ op: 'site-open', seat: { room, seat, format, gameType } });
  c.key = result.key;
  c.mode = result.mode;
  if (!tab.incognito && ['singles','doubles','triples'].includes(gameType)) {
    try {
      c.stats = battleHistory.create((await battleHistory.read()).epoch, format);
    } catch { /* Local history is optional. */ }
  }
  if (selected) {
    await rpc({ op: 'site-close', key: c.key });
    throw Error('The selected tab changed.');
  }
  selected = c;
  try {
    const current = await foreground();
    if (current?.id !== c.id || current.url !== c.url ||
        !sameSeat(c, await inspectSite(current, { brief: true }, c))) throw Error('The selected room changed.');
    if (selected !== c) throw Error('Selection cancelled.');
    const [frame] = await api.scripting.executeScript({ target: { tabId: c.id, frameIds: [0] }, files: ['assistant.js'] });
    c.documentId = frame?.documentId;
    if (selected !== c) throw Error('Selection cancelled.');
    const response = await tell(c.id, { op: 'site-enable', binding: c.binding, room, seat,
      mode: result.mode, name: result.name, revision: result.revision, tested: result.tested });
    if (!response?.ok) throw Error('The battle changed. Select it again.');
    c.mounted = true;
  } catch (e) {
    if (selected === c) await release();
    throw e;
  }
}

// Keep the isolated panel alive while the old native seat is closed.
// Never retry the search or carry a request number, key or advice forward.
async function followQueue(c, message) {
  const q = c.follow;
  // Keep a continuously observed search alive. Bound both a missing
  // acknowledgment and the gap between search removal and room setup.
  const live = () => {
    const now = Date.now();
    const observed = q.observed ?? q.started;
    return now >= observed && now - observed < 30_000 &&
      (q.matching === undefined || now - q.matching < 8_000);
  };
  const matches = state => state.queue && ['format', 'key', 'label'].every(k => q.selection[k] === state.queue[k]);
  const sameRequest = (a, b) => a && ['room', 'seat', 'rqid', 'turn'].every(k => a[k] === b[k]);
  const epoch = c.epoch;
  if (message.op === 'pause' || message.op === 'cancel-queue') {
    const cancel = message.op === 'cancel-queue' && !q.blocked && !q.candidate && q.matching === undefined && live();
    q.auto = false;
    q.blocked = true;
    q.shown = undefined;
    const stopped = ++c.epoch;
    if (cancel) {
      const tab = await foreground();
      if (tab?.id === c.id && selected === c && c.epoch === stopped) {
        return inspectSite(tab, { follow: {
          room: c.room, seat: c.seat, client: c.client, format: q.format, cancel: true,
        } }, c);
      }
    }
    return { ok: true };
  }
  if (!['queue-status', 'join'].includes(message.op) || q.opening) throw Error('Waiting for a new seat.');
  const check = async () => {
    const tab = await foreground();
    if (tab?.id !== c.id || !tab.active || selected !== c || epoch !== c.epoch) return;
    const state = await inspectSite(tab, { brief: true, follow: {
      room: c.room, seat: c.seat, client: c.client, format: q.format,
    } }, c);
    if (selected === c && epoch === c.epoch) return { state, tab };
  };
  const paused = () => {
    q.auto = false;
    q.shown = undefined;
    q.blocked = true;
    return { queueState: 'paused' };
  };
  if (q.blocked) return { queueState: 'paused' };
  const found = await check();
  if (!found) return paused();
  const { state, tab } = found;
  if (!live()) q.auto = false;
  if (state.queueState === 'searching') {
    if (q.matching !== undefined || q.candidate) return paused();
    q.shown = undefined;
    q.ack = true;
    q.observed = Date.now();
    return { queueState: 'searching' };
  }
  if (state.room) {
    if (state.room === c.room || c.visited?.has(state.room) || q.candidate && q.candidate !== state.room) return paused();
    q.candidate = state.room;
  } else if (q.candidate) return paused();
  if (state.queueState === 'waiting' && live() && !q.shown) {
    if (q.ack || q.candidate) q.matching ??= Date.now();
    return { queueState: 'waiting' };
  }
  if (state.queueState !== 'ready' || !matches(state)) return paused();
  const manual = message.op === 'join';
  if (!manual && !(q.auto && q.ack && state.queuedLadder)) {
    q.auto = false;
    q.shown = { room: state.room, seat: state.seat, turn: state.turn, rqid: state.rqid };
    return { queueState: 'ready', ...q.shown };
  }
  if (manual && (!sameRequest(q.shown, state) || !sameRequest(message, state))) return paused();
  const { room, seat, format, client, gameType } = state;
  const autoplay = manual ? message.autoplay === true : true;
  q.auto = false;
  q.opening = true;
  let key;
  try {
    const result = await rpc({ op: 'site-open', seat: { room, seat, format, gameType } });
    key = result.key;
    let stats;
    if (!tab.incognito) {
      try { stats = battleHistory.create((await battleHistory.read()).epoch, format); }
      catch { /* Recording remains optional. */ }
    }
    const next = await check();
    if (!next || next.tab.url !== tab.url || !sameSeat(state, next.state) ||
        !sameRequest(state, next.state) || !matches(next.state) || next.state.queueState !== 'ready' ||
        (!manual && (!next.state.queuedLadder || !live()))) return paused();
    const binding = crypto.randomUUID();
    const response = await tell(c.id, { op: 'site-next', binding: c.binding, next: {
      binding, room, seat, mode: result.mode, name: result.name, revision: result.revision,
      tested: result.tested, autoplay, queue: q.selection, first: { rqid: state.rqid, turn: state.turn },
    } });
    if (!response?.ok || selected !== c || epoch !== c.epoch) {
      if (response?.ok) void tell(c.id, { op: 'site-disable', binding });
      return paused();
    }
    const visited = c.visited ?? new Set();
    visited.add(c.room);
    selected = { id: c.id, url: tab.url, visited, room, seat, format, gameType, client, binding, key,
      documentId: c.documentId, documentStart: c.documentStart, site: true, mounted: true,
      epoch: 0, mode: result.mode, stats };
    key = undefined;
    return { joined: true };
  } finally {
    q.opening = false;
    if (key) await rpc({ op: 'site-close', key }).catch(() => {});
  }
}

async function siteMessage(message, sender) {
  const c = selected;
  if (!c?.site || sender.frameId !== 0 || sender.tab?.id !== c.id || !isShowdown(sender.url) ||
      (c.documentId && sender.documentId && c.documentId !== sender.documentId) ||
      message.binding !== c.binding) throw Error('Select this tab again.');
  if (message.op === 'stop') {
    await release();
    return { ok: true };
  }
  if (c.follow) return followQueue(c, message);
  // A single-page navigation can leave the frame URL stale. Only
  // accept that case with independent live-tab and document evidence.
  if ((sender.tab.url && sender.tab.url !== c.url) ||
      (sender.url !== c.url && (!c.documentId || sender.documentId !== c.documentId || sender.tab.url !== c.url))) {
    throw Error('Select this tab again.');
  }
  if (message.op === 'pause' || message.op === 'cancel-queue') {
    c.epoch++;
    return rpc({ op: 'site-pause', key: c.key });
  }
  if (!['status', 'suggest', 'play'].includes(message.op)) throw Error('Unknown panel control.');
  if (!sender.tab.active) {
    if (message.op === 'status') return { inactive: true };
    throw Error('Inactive battle tab.');
  }
  const epoch = message.op === 'status' ? c.epoch : ++c.epoch;
  const present = async () => {
    const tab = await api.tabs.get(c.id);
    if (selected !== c || c.epoch !== epoch || !tab.active || tab.url !== c.url) throw Error('Selection changed.');
    return tab;
  };
  const initial = await api.tabs.get(c.id);
  if (selected !== c || initial.url !== c.url) throw Error('Selection changed.');
  if (!initial.active || c.epoch !== epoch) {
    if (message.op === 'status') return { inactive: true };
    throw Error('Inactive battle tab.');
  }
  const status = message.op === 'status';
  const inspectQueue = status && message.inspectQueue === true;
  const finishFor = (c.stats || inspectQueue) && { room: c.room, seat: c.seat, gameType: c.gameType, client: c.client };
  const first = await inspectSite(initial, { brief: status, finishFor, inspectQueue }, c);
  // A forfeit may arrive while an order is being prepared. Only the
  // next status poll can verify the result, record it and request a search.
  if (first.ended && !status) return { ended: true };
  if (first.error || !sameSeat(c, first)) {
    const reason = first.ended ? 'Battle finished.' : 'Room, seat or connection changed.';
    if (selected === c) {
      const terminal = first.ended && first.outcome;
      const eligible = inspectQueue && terminal && first.queue && !c.queueAttempted && c.epoch === epoch;
      if (eligible && first.queuePending) {
        c.settling ??= Date.now();
        if (Date.now() - c.settling < 8_000) return { settling: true };
      }
      const stats = c.stats;
      c.stats = null;
      // Only the original isolated panel can authorize another search.
      // At most one attempt per verified room, even across repeated polls.
      if (eligible && !first.queuePending) {
        c.queueAttempted = true;
        try {
          const reply = await tell(c.id, { op: 'site-confirm-queue', binding: c.binding, queue: first.queue });
          if (reply?.ok) {
            const tab = await present();
            // Home can update the tab URL synchronously during the click.
            // The document binding remains mandatory throughout this change.
            c.follow = { started: Date.now(), format: first.queue.format, selection: first.queue, auto: reply.autoplay === true };
            const sent = await inspectSite(tab, { finishFor, queueFor: first.queue }, c);
            if (sent.requested && selected === c) {
              const key = c.key;
              c.key = undefined;
              await rpc({ op: 'site-close', key });
              if (stats) {
                try { await battleHistory.finish(stats, terminal); }
                catch { /* Keep the panel available after a storage failure. */ }
              }
              return { queued: first.queue.format };
            }
          }
        } catch { /* Never retry a missing or uncertain search. */ }
      }
      c.follow = undefined;
      const done = selected === c && release(reason);
      if (stats && terminal) {
        try { await battleHistory.finish(stats, terminal); }
        catch { /* A storage error never prevents release. */ }
      }
      await done;
    }
    throw Error(reason);
  }
  const { rqid, state, turn } = first;
  if (status || state !== 'ready') return { rqid, state, turn, ...(first.queue && { queue: first.queue }) };
  const execute = message.op === 'play';
  if (execute && rqid <= (c.submitted ?? 0)) throw Error('Already submitted. Check the battle or choose manually.');
  if (message.rqid !== rqid) throw Error('The request changed. Review the new turn.');
  await present();
  const result = await rpc({ op: 'site-think', key: c.key, execute,
    strength: message.strength, snapshot: JSON.parse(first.view) });
  if (result.rqid !== rqid) throw Error('Stale engine reply.');
  const tab = await present();
  if (execute) {
    // Never retry an uncertain submission for this request, even on timeout.
    c.submitted = rqid;
    const sent = await inspectSite(tab, { expected: first.view, action: result.action }, c);
    if (sent.ended) return { ended: true };
    if (!sent.sent || sent.rqid !== rqid) throw Error(sent.error ?? 'Order was not confirmed. Check the battle.');
  } else {
    const after = await inspectSite(tab, {}, c);
    if (after.ended) return { ended: true };
    if (after.view !== first.view) throw Error('The position changed. Ask for a new suggestion.');
  }
  await present();
  battleHistory.note(c.stats, rqid, execute, result.probability);
  return { ...result, turn, state, sent: execute };
}
