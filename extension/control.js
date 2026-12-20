// Runs only after an explicit activeTab grant, in the extension's isolated world.
(() => {
  if (globalThis.battleStudioLoaded) return;
  globalThis.battleStudioLoaded = true;
  const api = globalThis.browser ?? chrome;
  const by = id => document.getElementById(id);
  const panel = by('battle'), toolbar = by('controller');
  if (!panel || !toolbar) return;
  const data = panel.dataset;
  const endpoint = 'ws://' + location.host + '/battle';
  const url = location.href;
  const visible = el => el && !el.disabled && !el.hidden && el.getClientRects().length &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  let scope, output, summary, level, run = 0, timer, automatic = false, awaiting = '', busy = false;

  function sameRoom() {
    return scope && data.tab === scope.tab && data.room === scope.room && data.binding === scope.binding &&
      data.seat === scope.seat && location.href === url && data.endpoint === endpoint &&
      by('battle') === panel && by('controller') === toolbar;
  }
  function read() {
    if (location.hostname !== '127.0.0.1' || location.protocol !== 'http:' || location.href !== url ||
        location.pathname !== '/' || location.search || location.hash || data.endpoint !== endpoint || !data.binding) {
      throw Error('Only the current local Showdown connection is supported.');
    }
    if (!['p1', 'p2'].includes(data.seat)) throw Error('Spectator rooms are read-only.');
    if (data.phase !== 'ready' || !data.request || !data.proof) throw Error('Wait for a playable turn.');
    if (document.visibilityState !== 'visible') throw Error('Return to the selected tab.');
    const proof = JSON.parse(data.proof);
    const buttons = [...by('actions').querySelectorAll('button[data-action]')];
    const order = buttons.map(button => button.dataset.action);
    if (proof.view.request.side.id !== data.seat || !buttons.length || !buttons.some(visible) ||
        buttons.some(b => b.disabled || !b.textContent) || new Set(order).size !== order.length ||
        JSON.stringify(proof.legal) !== JSON.stringify(order) ||
        proof.view.events.join('\n') !== by('raw').textContent) {
      throw Error('The battle controls changed. Check the room and select it again.');
    }
    const { tab, room, binding, seat, request } = data;
    return { tab, room, binding, seat, request, proof };
  }

  function send(op, body = {}) {
    if (!scope) return Promise.reject(Error('Control released'));
    return api.runtime.sendMessage({ from: 'controller', ...scope, op, ...body })
      .then(reply => {
        if (!reply || reply.error) throw Error(reply?.error ?? 'No connection');
        return reply;
      });
  }
  function pause(reason, inform = true) {
    if (!scope) return;
    run++;
    clearTimeout(timer);
    busy = false;
    awaiting = '';
    automatic = false;
    summary.textContent = 'Paused';
    output.textContent = reason || 'Choose a move yourself or resume when ready.';
    if (inform) void send('pause').catch(() => stop('Connection lost.', false));
  }
  function stop(reason, inform = true) {
    if (!scope) return;
    pause(reason, false);
    if (inform) void send('stop').catch(() => {});
    scope = undefined;
    toolbar.replaceChildren();
    toolbar.hidden = !reason;
    if (reason) {
      const message = document.createElement('p');
      message.textContent = reason;
      toolbar.append(message);
    }
  }

  function apply(action, permit) {
    if (!permit) throw Error('Missing local permission');
    if (action.includes(', ')) {
      const part = action.split(', ')[0];
      const first = [...by('first').children].find(node => node.dataset.first === part);
      if (!visible(first)) throw Error('First target unavailable.');
      first.click();
    }
    const matches = [...by('actions').querySelectorAll('button[data-action]')].filter(node => node.dataset.action === action);
    if (matches.length !== 1 || !visible(matches[0])) throw Error('Move or target unavailable.');
    matches[0].dataset.permit = permit;
    matches[0].click();
    delete matches[0].dataset.permit;
    if (data.phase !== 'waiting') throw Error('The client did not accept the click.');
  }

  function showAdvice(answer, mode) {
    const actions = new Map([...by('actions').querySelectorAll('button[data-action]')]
      .map(el => [el.dataset.action, el]));
    const label = el => [el.querySelector('strong').textContent, el.querySelector('span')?.textContent]
      .filter(Boolean).join(' · ');
    const name = action => {
      const first = action.includes(', ') ?
        [...by('first').children].find(el => el.dataset.first === action.split(', ')[0]) : undefined;
      return (first ? label(first) + ' + ' : '') + label(actions.get(action));
    };
    const chosen = name(answer.action);
    output.textContent = answer.reason.startsWith(chosen) ? answer.reason : chosen + ' — ' + answer.reason;
    if (mode !== 'suggest' || !answer.alternatives) return;
    const ranked = document.createElement('ol');
    ranked.ariaLabel = 'Ranked choices and estimated search scores';
    for (const { action, mean } of answer.alternatives) {
      const item = document.createElement('li');
      const text = document.createElement('span');
      text.textContent = name(action);
      const value = document.createElement('b');
      value.textContent = Math.round(100 * mean) + '%';
      item.append(text, value);
      ranked.append(item);
    }
    const note = document.createElement('small');
    note.textContent = 'Scores depend on hidden sets. Visits also affect the ranking.';
    output.append(ranked);
    if (answer.replyVisits) {
      const { move, tera, switch: changes } = answer.replyVisits;
      const total = move + tera + changes;
      const plain = Math.round(100 * move / total);
      const attacks = Math.round(100 * (move + tera) / total);
      const replies = document.createElement('small');
      replies.className = 'simulated';
      replies.textContent = 'Simulated replies · Move ' + plain + '% · Move with Tera ' +
        (attacks - plain) + '% · Switch ' + (100 - attacks) + '%';
      output.append(replies);
    }
    output.append(note);
  }

  async function decide(mode) {
    if (!scope || busy || awaiting) return;
    const epoch = ++run;
    busy = true;
    automatic = mode === 'auto';
    summary.textContent = automatic ? 'Autoplay' : 'Thinking…';
    if (!automatic) output.replaceChildren();
    try {
      const before = read();
      if (!sameRoom()) throw Error('Battle changed.');
      const markup = by('choices').innerHTML;
      const answer = await send('suggest', { request: before.request, proof: before.proof,
        strength: level.value, execute: mode !== 'suggest' });
      if (epoch !== run) return;
      const after = read();
      if (!sameRoom() || JSON.stringify(after) !== JSON.stringify(before) ||
          by('choices').innerHTML !== markup || !after.proof.legal.includes(answer.action)) {
        throw Error('Request or visible controls changed.');
      }
      showAdvice(answer, mode);
      if (mode === 'suggest') {
        summary.textContent = 'Suggestion';
      } else {
        awaiting = before.request;
        apply(answer.action, answer.permit);
        summary.textContent = automatic ? 'Autoplay' : 'Waiting for Showdown';
        timer = setTimeout(() => {
          if (scope && awaiting === before.request) pause('No confirmation. Check the last turn before resuming.');
        }, 12_000);
      }
    } catch (error) {
      if (epoch === run) pause(error.message);
    } finally {
      if (epoch === run) busy = false;
    }
  }

  function state() {
    if (!scope) return;
    if (!sameRoom() || data.phase === 'disconnected') {
      stop('Control ended. Select the current battle again.');
      return;
    }
    if (data.phase === 'ended') {
      stop('Battle over. Control released.');
      return;
    }
    if (awaiting && data.accepted === awaiting && data.request !== awaiting) {
      awaiting = '';
      clearTimeout(timer);
      if (!automatic) summary.textContent = 'Paused';
    }
    if (automatic && data.phase === 'ready' && !busy && !awaiting) {
      clearTimeout(timer);
      timer = setTimeout(() => { if (automatic) void decide('auto'); }, 550);
    }
  }

  function enable(message) {
    const observation = read();
    if (['request', 'room', 'binding', 'seat'].some(k => message[k] !== observation[k])) {
      throw Error('Battle selection changed.');
    }
    const { tab, room, binding, seat } = observation;
    scope = { tab, room, binding, seat };
    toolbar.replaceChildren();
    toolbar.hidden = false;
    const badge = document.createElement('strong');
    badge.textContent = 'Room ' + room.slice(0, 6) + ' · ' + seat.toUpperCase();
    summary = document.createElement('p');
    summary.textContent = 'Paused';
    const controls = document.createElement('div');
    level = document.createElement('select');
    level.ariaLabel = 'Your bot’s thinking time';
    for (const option of by('opponent').options) level.add(option.cloneNode(true));
    level.hidden = data.timed !== 'true';
    level.value = level.hidden ? 'eco' : 'balanced';
    level.title = level.ariaLabel;
    level.addEventListener('change', () => pause('Strength changed. Choose a mode to continue.'));
    controls.append(level);
    output = document.createElement('output');
    const labels = { suggest: 'Suggest', once: 'Play one turn', auto: 'Autoplay', pause: 'Pause', stop: 'Stop' };
    for (const [key, name] of Object.entries(labels)) {
      const button = document.createElement('button');
      button.dataset.id = key;
      button.textContent = name;
      if (key === 'auto') button.classList.add('primary');
      button.addEventListener('click', event => {
        if (!event.isTrusted || !scope) return;
        if (key === 'stop') stop('');
        else if (key === 'pause') pause();
        else if (busy || awaiting || automatic) pause('Paused. Choose the mode again when ready.');
        else void decide(key);
      });
      controls.append(button);
    }
    toolbar.append(badge, summary, controls, output);
  }

  document.addEventListener('studio:state', state);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') pause('Paused after switching tabs.');
  });
  for (const name of ['pointerdown', 'click', 'keydown']) {
    document.addEventListener(name, event => {
      if (!scope || !event.isTrusted || toolbar.contains(event.target)) return;
      if (event.target.closest('button, select') || (event.type === 'keydown' && event.key === 'Escape')) {
        pause('Manual control. No more automatic moves will be played.');
      }
    }, true);
  }
  window.addEventListener('pagehide', () => stop(''));
  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return false;
    try {
      if (message.op === 'probe') { reply(read()); return false; }
      if (message.op === 'enable') enable(message);
      if (message.op === 'disable') stop(message.reason, false);
      if (message.op === 'pause') pause(message.reason, false);
      reply({ ok: true });
    } catch (e) { reply({ error: e.message }); }
    return false;
  });
})();
