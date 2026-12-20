'use strict';

const by = id => document.getElementById(id);
let busy = false;
const api = globalThis.browser ?? chrome;
const browserName = navigator.userAgent.includes('Firefox/') ? 'Firefox' : navigator.userAgent.includes('Edg/') ? 'Edge' : navigator.brave ? 'Brave' : 'Chrome / Chromium';
function show(state) {
  const ready = state.engine === 'ready' && state.server === 'ready';
  for (const id of ['engine', 'server']) {
    const status = state[id];
    by(id).textContent = status === 'ready' ? 'Ready' : status === 'failed' ? 'Failed' : 'Off';
    by(id).classList.toggle('ready', status === 'ready');
  }
  by('detail').textContent = ready ? browserName + ' · ' + new URL(state.url).host +
    (state.selection ? ' · ' + state.selection : ' · Choose an active local battle.') : 'Start both services on this Mac.';
  by('start').textContent = ready ? 'Open local battles' : state.error ? 'Retry' : 'Start Bot';
  by('control').disabled = !ready || busy;
  by('stop').hidden = !state.selection;
  by('quit').hidden = !ready;
  by('error').hidden = !state.error;
  by('error').textContent = state.error ?? '';
}
async function run(op) {
  if (busy) return;
  busy = true;
  if (op === 'start') {
    by('start').textContent = 'Starting…';
    by('engine').textContent = 'Checking';
    by('server').textContent = 'Checking';
  }
  try {
    const state = await api.runtime.sendMessage({ from: 'popup', op });
    busy = false;
    show(state);
    if (op === 'control' && !state.error) window.close();
  } catch {
    busy = false;
    show({ error: 'Reopen Battle Studio to reconnect.' });
  }
}
for (const id of ['start', 'control', 'stop', 'quit']) by(id).addEventListener('click', () => run(id));
run('status');
