'use strict';

// Firefox loads these as background scripts in the packaged manifest.
if (typeof importScripts === 'function') importScripts('showdown.js', 'records.js', 'site-worker.js');

const api = globalThis.browser ?? chrome;
const host = 'com.gavincouch.battlestudio';
const setup = 'Open the Battle Studio Mac app and install its helper for this browser. Then choose Retry.';
const requests = new Map();
let port, service, opening, home, selected, error, attaching;
let sequence = 0;

function tell(tab, message) {
  return api.tabs.sendMessage(tab, message, { frameId: 0 }).catch(() => null);
}
function status() {
  const problem = error ?? '';
  return {
    server: service?.server ?? (problem.includes('Showdown') ? 'failed' : 'off'),
    engine: selected?.site ? 'ready' : service?.engine ?? (problem.includes('Engine') ? 'failed' : 'off'),
    website: !!selected?.site,
    url: service?.url,
    selection: selected?.follow ? 'Queue · ' + selected.follow.format : selected && (selected.site ? selected.room + ' · ' + selected.mode :
      'Room ' + selected.room.slice(0, 6)) + ' · ' + selected.seat.toUpperCase(),
    error,
  };
}

function lost(reason) {
  const old = selected;
  selected = undefined;
  if (old) void tell(old.id, { op: old.site ? 'site-disable' : 'disable', binding: old.binding, reason });
  for (const r of requests.values()) r.reject(Error(reason || 'Disconnected'));
  requests.clear();
  service = undefined;
  home = undefined;
  port = undefined;
  error = reason;
}

function connect() {
  const instance = api.runtime.connectNative(host);
  port = instance;
  instance.onDisconnect.addListener(() => {
    const missing = instance.error?.message || api.runtime.lastError?.message;
    if (port === instance) lost(missing ? setup : 'Connection ended. Select the battle or open practice again.');
  });
  instance.onMessage.addListener(answer => {
    if (port !== instance) return;
    const item = requests.get(answer.id);
    if (!item) {
      if (!answer.id && answer.error) lost(answer.error);
      return;
    }
    requests.delete(answer.id);
    if (answer.error) item.reject(Error(answer.error));
    else item.resolve(answer);
  });
}

function rpc(message) {
  return new Promise((resolve, reject) => {
    if (!port) return reject(Error('Start the Mac companion first'));
    const id = ++sequence;
    const timer = setTimeout(() => {
      requests.delete(id);
      reject(Error('The companion did not answer in time. Retry or reopen the Mac app.'));
    }, 20_000);
    const finish = fn => value => { clearTimeout(timer); fn(value); };
    requests.set(id, { resolve: finish(resolve), reject: finish(reject) });
    try { port.postMessage({ ...message, id }); }
    catch { requests.delete(id); clearTimeout(timer); reject(Error(setup)); }
  });
}

async function launch() {
  if (!port) connect();
  const answer = await rpc({ op: 'start' });
  const url = new URL(answer.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      answer.url !== url.origin + '/' || !/^[a-zA-Z0-9_-]{32}$/.test(answer.ticket) ||
      answer.engine !== 'ready' || answer.server !== 'ready') throw Error('Invalid companion startup');
  service = answer;
  if (home !== undefined) {
    const tab = await api.tabs.get(home).catch(() => null);
    if (tab && (!tab.url || tab.url === answer.url)) {
      await api.tabs.update(home, { active: true });
      await api.windows.update(tab.windowId, { focused: true });
      return;
    }
  }
  const tab = await api.tabs.create({ url: answer.url + '#' + answer.ticket });
  home = tab.id;
}

const identity = c => ({ tab: c.tab, room: c.room, seat: c.seat, binding: c.binding, key: c.key });
async function release(reason = '') {
  const c = selected;
  selected = undefined;
  if (!c) return;
  c.epoch++;
  if (c.site) {
    await Promise.all([tell(c.id, { op: 'site-disable', reason, binding: c.binding }),
      c.key && rpc({ op: 'site-close', key: c.key }).catch(() => {})]);
    disconnectIdle();
    return;
  }
  await Promise.all([tell(c.id, { op: 'disable', reason }),
    rpc({ ...identity(c), op: 'release' }).catch(() => {})]);
}

async function claim() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (!service || !tab?.id || tab.url !== service.url) throw Error('Select a local Battle Studio tab first.');
  await release();
  await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['control.js'] });
  const reply = await tell(tab.id, { op: 'probe' });
  if (!reply || reply.error) throw Error(reply?.error ?? 'Could not read the local battle');
  const { binding, room, seat, proof, request } = reply;
  const c = { id: tab.id, tab: reply.tab, room, binding, seat, epoch: 0 };
  const result = await rpc({ op: 'claim', ...identity(c), proof, request });
  c.key = result.key;
  selected = c;
  const activated = await tell(c.id, { op: 'enable', room, seat, binding, request });
  if (!activated?.ok) {
    await release();
    throw Error('The selected room changed. Choose it again.');
  }
}

async function fromPopup(op) {
  if (op !== 'status') error = undefined;
  try {
    if (op === 'connect') {
      attaching ??= connectSite().finally(() => { attaching = undefined; });
      await attaching;
    } else if (op === 'start') {
      opening ??= launch().finally(() => { opening = undefined; });
      await opening;
    } else if (op === 'control') await claim();
    else if (op === 'stop') await release();
    else if (op === 'quit') {
      await release();
      const old = port;
      lost();
      old?.disconnect();
    }
  } catch (e) {
    error = e.message;
    if ((op === 'start' || op === 'connect') && !service && !selected) {
      const old = port;
      lost(error);
      old?.disconnect();
    }
  }
  const tab = await foreground();
  return { ...status(), onSite: isShowdown(tab?.url), onLocal: !!service && tab?.url === service.url,
    here: !!selected && selected.id === tab?.id };
}

async function page(message, sender) {
  const c = selected;
  if (!c || c.site || !service || sender.frameId !== 0 || sender.tab?.id !== c.id || sender.url !== service.url ||
      message.binding !== c.binding || message.room !== c.room || message.seat !== c.seat) {
    throw Error('Select this tab and room again.');
  }
  if (message.op === 'stop') {
    await release();
    return { ok: true };
  }
  const epoch = ++c.epoch;
  if (message.op === 'pause') return rpc({ ...identity(c), op: 'pause' });
  if (message.op !== 'suggest' || !sender.tab.active) throw Error('Inactive battle');
  const { execute, request, proof, strength } = message;
  const result = await rpc({ ...identity(c), op: 'suggest', execute, request, proof, strength });
  const tab = await api.tabs.get(c.id);
  if (!tab.active || tab.url !== service?.url || selected !== c || c.epoch !== epoch) {
    throw Error('Selection changed.');
  }
  return result;
}

api.runtime.onMessage.addListener((message, sender, send) => {
  if (sender.id !== api.runtime.id) return false;
  if (sender.url === api.runtime.getURL('popup.html') && message.from === 'popup') {
    fromPopup(message.op).then(send, e => send({ error: e.message }));
  } else if (message.from === 'site') {
    siteMessage(message, sender).then(send, e => send({ error: e.message }));
  } else if (message.from === 'controller') {
    page(message, sender).then(send, e => send({ error: e.message }));
  } else return false;
  return true;
});

api.tabs.onRemoved.addListener(id => {
  if (id === home) home = undefined;
  if (id === selected?.id) void release();
});
api.tabs.onUpdated.addListener((id, change) => {
  const c = selected;
  if (id === c?.id) {
    if ((change.url && change.url !== c.url && !(c.follow && isShowdown(change.url))) || (!c.site && change.status === 'loading')) {
      void release();
    } else if (c.site && c.mounted && change.status) {
      // The official client can replace the current history entry on a
      // resize. Chromium then reports "loading" on the very same document.
      // Only the original isolated script can confirm this binding.
      void tell(id, { op: 'site-bound', binding: c.binding }).then(reply => {
        if (selected === c && !reply?.ok) void release();
      });
    }
  }
  if (id === home && change.url && change.url !== service?.url + '#' + service?.ticket &&
      change.url !== service?.url) home = undefined;
});
api.tabs.onActivated.addListener(({ tabId }) => {
  const c = selected;
  if (c && c.id !== tabId) {
    c.epoch++;
    if (c.site) {
      if (c.follow) c.follow.auto = false;
      else void rpc({ op: 'site-pause', key: c.key }).catch(() => {});
      void tell(c.id, { op: 'site-pause', binding: c.binding, reason: 'Paused after switching tabs.' });
    } else {
      void rpc({ op: 'pause', ...identity(c) }).catch(() => {});
      void tell(c.id, { op: 'pause', reason: 'Paused after switching tabs.' });
    }
  }
});
