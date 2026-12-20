'use strict';

const by = id => document.getElementById(id);
const api = globalThis.browser ?? chrome;
const browserName = navigator.userAgent.includes('Firefox/') ? 'Firefox' :
  navigator.userAgent.includes('Edg/') ? 'Edge' : navigator.brave ? 'Brave' : 'Chrome / Chromium';
let busy = false;
function show(state) {
  const ready = state.server === 'ready';
  for (const id of ['engine', 'server']) {
    const status = state[id];
    by(id).textContent = status === 'ready' ? 'Ready' : status === 'failed' ? 'Failed' : 'Off';
    by(id).classList.toggle('ready', status === 'ready');
  }
  const attached = state.here && state.website;
  by('site').textContent = attached ? 'Connected' : state.onSite ? 'Selected tab' : 'Select a tab';
  by('site').classList.toggle('ready', state.onSite);
  by('local').hidden = !ready && state.server !== 'failed';
  by('detail').textContent = browserName + ' · ' + (state.selection ||
    (state.onSite ? 'Choose your player room. Connecting starts the AI on this Mac. Autoplay stays off.' :
      state.onLocal ? 'Local practice · ' + new URL(state.url).host :
      'Select a player battle on play.pokemonshowdown.com, then open the extension.'));
  by('start').textContent = ready ? 'Open local practice' : state.error && !state.onSite ? 'Retry' : 'Local practice';
  by('start').disabled = busy;
  by('control').hidden = !state.onLocal;
  by('control').disabled = !state.onLocal || !ready || busy;
  by('connect').hidden = state.onLocal || attached;
  by('connect').disabled = !state.onSite || busy;
  by('connect').textContent = state.error && state.onSite ? 'Retry connection' : 'Connect to battle';
  by('stop').hidden = !state.selection;
  by('quit').hidden = !ready;
  by('open').hidden = state.onSite || state.onLocal;
  by('error').hidden = !state.error;
  by('error').textContent = state.error ?? '';
}
async function run(op) {
  if (busy) return;
  busy = true;
  if (op !== 'status') by('error').hidden = true;
  if (op === 'start' || op === 'connect') {
    by(op).textContent = 'Starting…';
    by('engine').textContent = 'Checking';
    by('start').disabled = by('connect').disabled = true;
  }
  try {
    const state = await api.runtime.sendMessage({ from: 'popup', op });
    busy = false;
    show(state);
    if ((op === 'control' || op === 'connect') && !state.error) window.close();
  } catch {
    busy = false;
    show({ error: 'Reopen Battle Studio to reconnect.' });
  }
}
for (const id of ['connect', 'start', 'control', 'stop', 'quit']) by(id).addEventListener('click', () => run(id));
run('status');
