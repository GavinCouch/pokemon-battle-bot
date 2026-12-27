'use strict';

(() => {
  if (globalThis.battleStudioAttached) return;
  globalThis.battleStudioAttached = true;
  const api = globalThis.browser ?? chrome;
  let active;

  function mount(session) {
    active?.close();
    document.getElementById('battle-studio-assistant')?.remove();
    const host = document.createElement('aside');
    host.id = 'battle-studio-assistant';
    host.setAttribute('aria-label', 'Battle Studio');
    host.style.cssText = 'all: initial; display: block !important; position: fixed !important; z-index: 2147483646 !important;' +
      'right: 14px; bottom: 16px; max-width: calc(100vw - 16px);';
    const root = host.attachShadow({ mode: 'open' });
    const element = (parent, tag, text, cls) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      if (cls) el.className = cls;
      parent.append(el);
      return el;
    };
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      *{box-sizing:border-box} [hidden]{display:none!important}
      section{width:min(338px,calc(100vw - 16px));max-height:calc(100vh - 24px);overflow:auto;
        font:13px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#edf5fa;
        background:#101821;border:1px solid #344553;border-radius:16px;padding:14px;
        box-shadow:0 14px 46px #06142343,0 2px 5px #07101624;color-scheme:dark}
      header,.meta,.row,.actions,.reply,footer{display:flex;gap:7px;align-items:center}
      header{cursor:move;user-select:none;touch-action:none}
      header i{width:19px;height:19px;background:linear-gradient(135deg,#96f4ce 45%,transparent 45% 55%,#eef6ff 55%);transform:skew(-12deg);border-radius:3px}
      h2,h3,p{margin:0} h2{font-size:16px;letter-spacing:-.04em;flex:1}
      button,select{color:inherit;background:#1d2b39;border:1px solid #36495c;border-radius:8px;
        padding:8px 9px;font:600 12px/1.35 system-ui;cursor:pointer}
      button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #fff;outline-offset:2px}
      button:disabled{cursor:default;opacity:.5}button:enabled:hover,select:hover{filter:brightness(1.16)}
      header button{padding:5px 8px;font-weight:600}button[data-action=stop]{color:#ffb699}
      button[data-action=toggle]{color:#cddeea;font-weight:750;min-width:29px}
      .context{margin-top:13px;padding:10px 0;border-block:1px solid #2b3947}
      .meta{justify-content:space-between;font-weight:650}
      .status{display:flex;align-items:center;color:#a0efcf;font-weight:650;font-size:12px}
      .status:before{content:"";background:currentColor;width:7px;height:7px;border-radius:50%;margin-right:6px}
      .status[data-busy=true]{color:#ffcd85}
      .info{display:flex;justify-content:space-between;font-size:11.5px;color:#b5c2d1;margin-top:4px}
      h3{font-size:17px;line-height:1.23;color:#a2f6d5;letter-spacing:-.022em;overflow-wrap:anywhere}
      .analysis{padding:13px 0 4px}p{color:#c2cfda;overflow-wrap:anywhere}
      .analysis p{font-size:12px;margin:5px 0 0;line-height:1.52}
      .analysis .comparison{color:#e1eaf2;font-size:12px;line-height:1.48}
      .analysis .forecast{margin:10px 0 6px;display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:5px}
      .forecast span{color:#d4dfee;font-size:11px;font-variant-numeric:tabular-nums}
      .forecast span[data-direction=up]{color:#8ce7c2}.forecast span[data-direction=down]{color:#ffb18b}
      .row{margin-top:5px;font-size:12px;border-radius:8px;background:#1c2935;padding:7px 9px;justify-content:space-between}
      .row:first-of-type{background:#19332f;color:#adf4db} .row span{overflow-wrap:anywhere} .row b{font-variant-numeric:tabular-nums}
      .reply{font-size:11px;color:#b5c2d1;margin-top:9px;justify-content:space-between}
      .reply b{font-weight:600;color:#eff5f9}.bar{display:flex;overflow:hidden;height:4px;border-radius:4px;margin:6px 0}
      .bar i{background:#88e7c1}.bar i+i{background:#b6a1f7}.bar i+i+i{background:#ffb18b}
      details{margin-top:11px;font-size:11.5px;color:#d0dce5;border-top:1px solid #2b3947;padding-top:8px}
      summary{cursor:pointer;color:#b2d6fb;font-weight:600;outline-offset:2px}
      .trial{display:flex;justify-content:space-between;gap:8px;line-height:1.7;font-variant-numeric:tabular-nums}
      .trial:first-of-type{margin-top:6px}
      .trial b{color:#ecf4fb;font-weight:550}
      .analysis .rank,.analysis details p{color:#abbbca;font-size:11px}
      details table{width:100%;border-collapse:collapse;margin:8px 0 0;font-size:11px;line-height:1.35;
        font-variant-numeric:tabular-nums;text-align:right}
      details th,details td{padding:5px 0 5px 8px;border-top:1px solid #293747;white-space:nowrap}
      details th{font-weight:550;color:#aebfce}
      details tr>*:first-child{padding-left:0;text-align:left;overflow-wrap:anywhere;white-space:normal}
      details tbody tr:first-child{color:#a2f6d5}
      details h4{font-size:12px;color:#eef6ff;font-weight:600;margin:11px 0 4px}
      .actions{margin-top:10px}.actions button{flex:auto;padding:9px 5px}
      button[data-action=suggest],button[aria-pressed=true]{color:#09261d;background:#93f2cb;border-color:#96f4ce}
      .settings{margin:10px 0 0;display:flex;align-items:center;justify-content:space-between;gap:7px}
      label{display:flex;align-items:center;gap:4px;font-size:12px;color:#d7e0e7;cursor:pointer}
      input{accent-color:#7becc6;margin:0 2px 0 0}select{padding:5px;font-size:11px}
      footer{margin-top:11px;border-top:1px solid #303f4d;color:#f7bd9d;padding-top:9px;font-size:11px}
      section,section>div{display:flex;flex-direction:column;min-height:0}
      header,.context,.actions,.settings,.queue,footer{flex-shrink:0}
      .queue p{margin:5px 0}
      .queue button{padding:5px 10px}
      .queue label{margin:7px 0;color:#edf5fa;align-items:baseline}
      .queue[open] summary{color:#a0efcf}
      .queue summary{overflow-wrap:anywhere}
      .analysis{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:65px}
      .analysis:focus-visible{outline:1px solid #c2cfda;outline-offset:1px}
      @media(max-height:535px){section>div{display:block;overflow:auto}.analysis{overflow:visible}}
      .compact header i{background:#96f4ce;border-radius:50%;width:9px;height:9px;transform:none}
      .compact{width:min(298px,calc(100vw - 16px));padding:10px}
    `);
    root.adoptedStyleSheets = [sheet];
    const panel = element(root, 'section');
    const header = element(panel, 'header');
    header.title = 'Drag to reposition';
    element(header, 'i');
    const title = element(header, 'h2', 'Battle Studio');
    const button = (parent, key, text, act) => {
      const el = element(parent, 'button', text);
      el.type = 'button';
      el.dataset.action = key;
      el.addEventListener('click', e => { if (e.isTrusted && active?.session === session) act(); });
      return el;
    };
    const pause = button(header, 'pause', 'Pause', () => halt('Paused. Resume when ready.'));
    button(header, 'stop', 'Stop', () => close(true));
    const toggle = button(header, 'toggle', '−', () => {
      body.hidden = !body.hidden;
      panel.classList.toggle('compact', body.hidden);
      toggle.textContent = body.hidden ? '+' : '−';
      toggle.ariaLabel = body.hidden ? 'Expand' : 'Minimize';
      sync();
      fit();
    });
    toggle.ariaLabel = 'Minimize';
    const body = element(panel, 'div');
    const context = element(body, 'div', '', 'context');
    const meta = element(context, 'div', '', 'meta');
    element(meta, 'span', session.name + ' · ' + session.seat.toUpperCase()).title = session.room;
    const status = element(meta, 'span', 'Connected', 'status');
    const info = element(context, 'div', '', 'info');
    const engine = element(info, 'span', session.mode + (session.tested ? '' : ' · experimental'));
    engine.title = 'Running on this Mac · Showdown ' + session.revision.slice(0, 10);
    const turn = element(info, 'span', 'Reading turn…');
    const output = element(body, 'div', '', 'analysis');
    output.setAttribute('aria-live', 'polite');
    output.setAttribute('aria-label', 'Battle analysis');
    output.setAttribute('role', 'region');
    output.tabIndex = 0;
    const pick = element(output, 'h3');
    const reason = element(output, 'p', 'Choose Suggest for analysis. No moves will be played.');
    const options = element(output, 'div');
    const replies = element(output, 'div');
    const controls = element(body, 'div', '', 'actions');
    const suggest = button(controls, 'suggest', 'Suggest', () => decide('suggest'));
    const once = button(controls, 'once', 'Play one turn', () => decide('once'));
    function startAutoplay() {
      always.checked = false;
      paused = false;
      mode = 'auto';
      sync();
      // Refresh the actual request and any armed Home selection before
      // starting. The normal watcher owns the only automatic play path.
      void watch();
    }
    const auto = button(controls, 'auto', 'Autoplay', () => {
      if (mode === 'auto') return halt('Autoplay paused.');
      startAutoplay();
    });
    const settings = element(body, 'div', '', 'settings');
    const lab = element(settings, 'label');
    const always = element(lab, 'input');
    always.type = 'checkbox';
    lab.append('Suggest each turn');
    const strength = element(settings, 'select');
    strength.ariaLabel = 'Search strength';
    for (const [value, text] of [['eco', 'Eco · 120 ms'], ['balanced', 'Balanced · 750 ms'], ['maximum', 'Maximum · 3 s']]) {
      element(strength, 'option', text).value = value;
    }
    strength.value = 'maximum';
    strength.hidden = session.mode === 'Tactical';
    const queue = element(body, 'details', '', 'queue');
    const queueTitle = element(queue, 'summary', 'Auto queue · Off');
    const target = element(queue, 'p', 'Checking Showdown Home…');
    target.setAttribute('aria-live', 'polite');
    const consent = element(queue, 'p', 'I confirm this bot account is registered and authorized to queue in this format.');
    const withPlay = document.createElement('label');
    const startToo = element(withPlay, 'input');
    startToo.type = 'checkbox';
    startToo.checked = true;
    const playLabel = document.createTextNode('');
    withPlay.append(playLabel);
    let pending, nextSeat, playNext = false, allowNext = false;
    const join = button(body, 'join', 'Connect to next battle', async () => {
      if (!pending || !nextSeat || busy || reading || document.hidden || !document.hasFocus()) return;
      join.disabled = true;
      busy = true;
      try {
        const result = await ask('join', { ...nextSeat, autoplay: playNext });
        if (!result.joined) halt('The room changed. Check the new seat.');
      } catch { halt('Could not connect. Check the new seat.'); }
      finally { busy = false; }
    });
    join.hidden = join.disabled = true;
    let offered, armed, linkedPlay = false, includePlay = true;
    const confirm = button(queue, 'queue', 'Enable Auto queue', () => {
      if (armed) {
        if (pending) {
          halt('Auto queue off. Check Showdown Home for any active search.', false);
          void ask('cancel-queue').then(result => {
            if (paused && pending && result.cancelRequested) clear('Auto queue off. Cancel requested on Showdown Home.');
          }).catch(() => {});
          return;
        }
        if (linkedPlay) return halt('Auto queue and Autoplay off.');
        allowNext = false;
        armed = undefined;
      } else {
        if (pending || !offered || !queue.open || state === 'manual' || busy && mode !== 'auto' ||
            !document.hasFocus() || document.hidden) return;
        armed = { ...offered };
        // Arming an already playing seat must never toggle or restart it.
        allowNext = includePlay && startToo.checked && startToo.isConnected;
        linkedPlay = mode !== 'auto' && allowNext;
        if (linkedPlay) startAutoplay();
      }
      renderQueue();
      sync();
    });
    const matches = next => armed && next && ['format', 'key', 'label'].every(k => armed[k] === next[k]);
    function renderQueue() {
      queueTitle.textContent = 'Auto queue · ' + (armed ? armed.format + ' · On' : 'Off');
      const text = offered ? offered.format + ' · ' + offered.label +
        ' · Search after every battle until turned off.' : pending ? 'Auto queue off.' :
        'Select an available format and team on Showdown Home before connecting. Finish any other searches or games.';
      if (target.textContent !== text) target.textContent = text;
      consent.hidden = !offered || !!armed;
      confirm.textContent = linkedPlay ? 'Turn off queue & Autoplay' :
        armed ? 'Turn off Auto queue' : 'Enable Auto queue';
    }
    function confirmQueue(next) {
      if (closed || pending || !matches(next) || !host.isConnected || document.hidden || !document.hasFocus()) return false;
      waitOnHome(next.format);
      return true;
    }
    renderQueue();
    element(body, 'footer', 'Unauthorized automation risks a ban. Follow Showdown’s bot rules. Never use AI in tournaments.');
    document.documentElement.append(host);

    const controller = new AbortController();
    const on = (node, name, fn) => node.addEventListener(name, fn, { capture: true, signal: controller.signal });
    let drag;
    const move = (x, y) => {
      const w = host.offsetWidth, h = host.offsetHeight;
      host.style.right = host.style.bottom = 'auto';
      host.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
      host.style.top = Math.max(6, Math.min(y, innerHeight - h - 6)) + 'px';
    };
    const fit = () => {
      if (!host.style.top.endsWith('px')) return;
      const box = host.getBoundingClientRect();
      move(box.left, box.top);
    };
    on(window, 'resize', fit);
    const resize = new ResizeObserver(fit);
    resize.observe(panel);
    on(header, 'pointerdown', e => {
      if (e.target.closest('button') || !e.isTrusted) return;
      const pos = host.getBoundingClientRect();
      drag = [e.clientX - pos.left, e.clientY - pos.top];
      header.setPointerCapture(e.pointerId);
    });
    on(header, 'pointermove', e => { if (drag) move(e.clientX - drag[0], e.clientY - drag[1]); });
    on(header, 'lostpointercapture', () => { drag = undefined; });
    let version = 0, closed = false, busy = false, paused = false, reading = false;
    let mode = '', state = '', rqid = 0, submitted = -1, advised = -1;
    const ready = () => !closed && !busy && state === 'ready' && rqid > submitted &&
      document.visibilityState === 'visible';
    const ask = async (op, payload = {}) => {
      const answer = await api.runtime.sendMessage({ from: 'site', op, binding: session.binding, ...payload });
      if (answer?.error || !answer) throw Error(answer?.error || 'Reconnect to Showdown.');
      return answer;
    };
    function sync() {
      auto.setAttribute('aria-pressed', String(mode === 'auto'));
      if (pending) {
        confirm.disabled = !armed;
        pause.disabled = paused;
        if (paused) {
          status.textContent = 'Paused';
          turn.textContent = 'Auto queue off';
        }
        return;
      }
      const msg = busy ? 'Thinking…' : paused ? 'Paused' : mode === 'auto' ? 'Autoplay' :
        ready() ? 'Ready' : state === 'manual' ? 'Manual' : state === 'animating' ? 'Resolving' : 'Waiting';
      status.textContent = msg;
      status.dataset.busy = String(busy);
      title.textContent = body.hidden ? msg + (armed ? ' · Queue on' : '') : 'Battle Studio';
      suggest.disabled = once.disabled = !ready() || mode === 'auto';
      auto.disabled = (busy && mode !== 'auto') || state === 'manual';
      if (queue.open && offered && !armed) {
        playLabel.textContent = mode === 'auto' ? 'Keep Autoplay on for every matched battle' :
          'Start Autoplay too · This and following battles';
        if (!withPlay.isConnected) queue.insertBefore(withPlay, confirm);
      } else withPlay.remove();
      confirm.disabled = !offered || state === 'manual' || !armed && busy && mode !== 'auto';
      pause.disabled = paused && !busy && !armed;
      strength.disabled = always.disabled = busy;
    }
    function clear(message = '') {
      output.scrollTop = 0;
      pick.textContent = '';
      reason.textContent = message;
      options.replaceChildren();
      replies.replaceChildren();
    }
    function halt(message, notify = true) {
      version++;
      busy = false;
      mode = '';
      paused = true;
      linkedPlay = false;
      playNext = allowNext = false;
      join.disabled = true;
      nextSeat = undefined;
      armed = offered = undefined;
      renderQueue();
      always.checked = false;
      clear(message);
      sync();
      if (notify) void ask('pause').catch(() => close());
    }
    function close(notify = false) {
      if (closed) return;
      closed = true;
      version++;
      clearInterval(poller);
      controller.abort();
      resize.disconnect();
      host.remove();
      if (active?.session === session) active = undefined;
      if (notify) void ask('stop').catch(() => {});
    }
    function showDecision(result) {
      clear(result.explanation ? '' : result.reason);
      pick.textContent = result.label;
      const top = result.alternatives?.[0];
      if (result.explanation) {
        const { context, detail } = result.explanation;
        element(options, 'p', [context, detail].filter(Boolean).join(' '), 'comparison');
      }
      if (top) {
        const line = element(options, 'p', 'Estimated win chances', 'forecast');
        if (result.change) {
          const { turn, change } = result.change;
          const delta = element(line, 'span', (change > 0 ? '+' : '') + change + ' pts vs turn ' + turn);
          delta.dataset.direction = change > 0 ? 'up' : change < 0 ? 'down' : 'same';
          delta.title = 'Change since the previous turn you analyzed at this strength. Includes sampling variation.';
        }
      }
      for (const option of result.alternatives ?? []) {
        const row = element(options, 'div', '', 'row');
        element(row, 'span', option.label);
        element(row, 'b', Math.round(option.mean * 100) + '%');
        row.title = 'Search estimate for this position. Win estimates are approximate.';
      }
      if (result.alternatives?.some(a => Math.round(a.mean * 100) > Math.round(top.mean * 100))) {
        element(options, 'p', 'The top pick also weighs trial counts and performance across possible teams.', 'rank');
      }
      if (result.replyVisits) {
        const counts = result.replyVisits;
        const total = counts.move + counts.tera + counts.switch;
        const a = Math.round(counts.move * 100 / total);
        const b = Math.round((counts.move + counts.tera) * 100 / total);
        element(replies, 'p', 'Simulated replies');
        const bar = element(replies, 'div', '', 'bar');
        const names = element(replies, 'div', '', 'reply');
        for (const [label, n] of [['Move', a], ['With Tera', b - a], ['Switch', 100 - b]]) {
          element(bar, 'i').style.width = n + '%';
          const span = element(names, 'span', label + ' ');
          element(span, 'b', n + '%');
        }
        names.title = bar.title = 'Share of explored replies, including moves sampled to test the downside.';
        if (result.details) {
          const details = element(replies, 'details', '', 'search');
          const { simulations, moves } = result.details;
          element(details, 'summary', 'Search details · ' + simulations.toLocaleString() + ' simulations');
          if (result.explanation) element(details, 'p', result.reason);
          if (result.alternatives?.every(a => a.immediate)) {
            element(details, 'h4', 'Faints before the next choice');
            const table = element(details, 'table');
            table.setAttribute('aria-label', 'Simulations with at least one faint on each side');
            const headings = element(element(table, 'thead'), 'tr');
            for (const name of ['Choice', 'Trials', 'Our side', 'Foe']) {
              const head = element(headings, 'th', name);
              head.scope = 'col';
            }
            const tbody = element(table, 'tbody');
            for (const { label, immediate } of result.alternatives) {
              const { visits, ownFaints, foeFaints } = immediate;
              const row = element(tbody, 'tr');
              element(row, 'th', label).scope = 'row';
              element(row, 'td', visits.toLocaleString());
              for (const count of [ownFaints, foeFaints]) {
                const ratio = 100 * count / visits;
                const value = ratio > 0 && ratio < 1 ? '<1%' :
                  ratio > 99 && ratio < 100 ? '>99%' : Math.round(ratio) + '%';
                const cell = element(row, 'td', value);
                cell.title = count.toLocaleString() + ' of ' + visits.toLocaleString() + ' trials';
              }
            }
            element(details, 'p', 'Share of trials where a Pokémon fainted. Both sides can faint. Search tests some replies more often than others.');
            element(details, 'h4', 'Opposing moves tested');
          }
          for (const { name, visits } of moves) {
            const trial = element(details, 'div', '', 'trial');
            element(trial, 'b', name);
            element(trial, 'span', visits.toLocaleString() + (visits === 1 ? ' trial' : ' trials'));
          }
          element(details, 'p', 'These are possibilities, including Tera. Your opponent may have a different set.');
        }
      }
      if (result.closing) {
        const { remaining, line, cover } = result.closing;
        const plan = element(replies, 'details', '', 'closing');
        element(plan, 'summary', 'Endgame plan · ' + remaining + (remaining === 1 ? ' foe left' : ' foes left'));
        if (line) {
          element(plan, 'h4', 'Finishing attack');
          element(plan, 'p', line);
        }
        if (cover) {
          element(plan, 'h4', 'Defensive cover');
          element(plan, 'p', cover);
        }
        element(plan, 'p', 'Based on typing alone. Check HP, Speed, PP, abilities, items and possible Tera before committing.');
      }
    }
    async function decide(intent) {
      if (!ready() || !document.hasFocus()) return;
      const current = ++version;
      const id = rqid;
      paused = false;
      busy = true;
      if (intent !== 'auto') mode = '';
      if (intent === 'once') always.checked = false;
      sync();
      clear('Comparing legal choices on this Mac…');
      try {
        const result = await ask(intent === 'suggest' ? 'suggest' : 'play',
          { rqid: id, strength: strength.value });
        if (closed || version !== current) return;
        busy = false;
        if (result.ended) {
          state = 'waiting';
          clear('Checking the battle result…');
          return sync();
        }
        if (result.rqid !== id || result.state !== 'ready' || !result.label) {
          halt('The decision changed. Review the new turn.');
          return;
        }
        if (result.sent) {
          submitted = id;
          state = 'waiting';
          paused = intent === 'once';
          clear(paused ? 'One order sent. Paused.' : 'Order sent. Waiting for the next request.');
          pick.textContent = result.label;
        } else {
          advised = id;
          showDecision(result);
        }
        sync();
      } catch (e) {
        if (version === current && !closed) halt(e.message);
      }
    }
    function waitOnHome(format) {
      pending = format;
      playNext = allowNext && mode === 'auto';
      if (!playNext) mode = '';
      paused = false;
      state = 'waiting';
      controls.hidden = settings.hidden = true;
      join.hidden = false;
      join.disabled = true;
      title.textContent = 'Battle Studio';
      meta.firstChild.textContent = format;
      meta.firstChild.removeAttribute('title');
      engine.textContent = 'Battle finished';
      turn.textContent = playNext ? 'Autoplay on' : 'Queue only';
      status.dataset.busy = 'false';
      status.textContent = 'Search requested';
      clear('Turn off Auto queue to stop searching. Check Showdown Home if a match has already started.');
      sync();
    }
    function updateQueue(seen) {
      if (seen.joined) return;
      nextSeat = seen.queueState === 'ready' ?
        { room: seen.room, seat: seen.seat, rqid: seen.rqid, turn: seen.turn } : undefined;
      join.disabled = !nextSeat;
      join.textContent = playNext ? 'Connect & Autoplay' : 'Connect to next battle';
      if (nextSeat) {
        status.textContent = 'Player seat found';
        reason.textContent = nextSeat.room + ' · ' + seen.seat.toUpperCase() +
          '. Check this room before connecting. The search could not be linked automatically.';
      } else if (seen.queueState === 'paused') {
        if (!paused) halt('Automatic connection paused. Check Showdown Home for the search or use Cancel.');
      } else if (!paused) {
        status.textContent = seen.queueState === 'searching' ? 'Searching' : 'Search requested';
      }
    }
    async function watch() {
      if (reading || closed || busy || document.hidden) return;
      if (!host.isConnected) return close(true);
      if (pending && paused) return;
      const current = version;
      reading = true;
      try {
        if (pending) {
          join.disabled = true;
          const seen = await ask('queue-status');
          if (!closed && version === current) updateQueue(seen);
          return;
        }
        const inspectQueue = queue.open || !!armed;
        const seen = await ask('status', { inspectQueue });
        if (closed || version !== current) return;
        if (seen.queued) return;
        if (seen.settling) {
          state = 'waiting';
          clear('Battle finished. Waiting for Showdown Home to update…');
          return sync();
        }
        if (seen.inactive) {
          if (!paused || armed) halt('Paused after switching tabs.');
          return;
        }
        if (inspectQueue) {
          if (armed && !matches(seen.queue)) {
            if (linkedPlay) return halt('Home selection changed. Auto queue and Autoplay paused.');
            allowNext = false;
            armed = undefined;
          }
          offered = seen.queue;
          renderQueue();
        }
        if (session.first && mode === 'auto' && rqid === 0 &&
            (seen.rqid !== session.first.rqid || seen.turn !== session.first.turn)) {
          session.first = undefined;
          return halt('The first request changed. Review the new seat.');
        }
        const changed = seen.rqid !== rqid;
        if (changed && rqid && !paused) clear('New decision available.');
        rqid = seen.rqid;
        state = seen.state;
        turn.textContent = seen.turn > 0 ? 'Turn ' + seen.turn : 'Team preview';
        if (state === 'manual' && (!paused || armed)) return halt('Manual choice detected. Finish it or cancel it on Showdown.');
        if (state === 'ready' && submitted === rqid && !paused) {
          return halt('Check the last order. This request will not be played twice.');
        }
        if (ready() && !paused && document.hasFocus()) {
          if (mode === 'auto') void decide('auto');
          else if (always.checked && advised !== rqid) void decide('suggest');
        }
        sync();
      } catch {
        if (version === current && !closed) close(true);
      } finally { reading = false; }
    }
    on(queue, 'toggle', () => {
      if (!armed) {
        offered = undefined;
        renderQueue();
        sync();
      }
      if (queue.open) void watch();
    });
    on(startToo, 'click', e => {
      if (!e.isTrusted) return e.preventDefault();
      includePlay = startToo.checked;
    });
    on(always, 'change', e => {
      if (!e.isTrusted) return;
      linkedPlay = allowNext = false;
      renderQueue();
      mode = '';
      paused = false;
      advised = -1;
      sync();
      void watch();
    });
    on(strength, 'change', () => { advised = -1; clear('Search budget changed.'); });
    on(document, 'visibilitychange', () => {
      if (document.hidden) halt('Paused after switching tabs.');
      else void watch();
    });
    const takeOver = e => {
      if (!e.isTrusted || (e.composedPath().includes(host) && e.key !== 'Escape')) return;
      if (pending || busy || mode || always.checked || armed || e.key === 'Escape') halt('Manual control. Autoplay paused.');
    };
    on(window, 'pointerdown', takeOver);
    on(window, 'keydown', takeOver);
    on(window, 'pagehide', () => close(true));
    on(window, 'blur', e => { if (e.target === window && (pending || busy || mode || always.checked || armed)) halt('Window lost focus. Paused.'); });
    const poller = setInterval(watch, 550);
    active = { session, close, halt, confirmQueue,
      autoplay: () => allowNext && mode === 'auto',
      next(msg) {
        if (!pending || !host.isConnected || document.hidden || !document.hasFocus() ||
            (armed && !matches(msg.queue)) || (msg.autoplay && (!armed || !playNext || paused))) return false;
        // Keep the user's panel, position, disclosure and budget. Everything
        // that describes a decision belongs to exactly one player seat.
        version++;
        Object.assign(session, msg);
        pending = nextSeat = undefined;
        playNext = busy = paused = false;
        mode = msg.autoplay ? 'auto' : '';
        linkedPlay = allowNext = msg.autoplay;
        state = '';
        rqid = 0;
        submitted = advised = -1;
        always.checked = false;
        controls.hidden = settings.hidden = false;
        strength.hidden = session.mode === 'Tactical';
        join.hidden = join.disabled = true;
        meta.firstChild.textContent = session.name + ' · ' + session.seat.toUpperCase();
        meta.firstChild.title = session.room;
        engine.textContent = session.mode + (session.tested ? '' : ' · experimental');
        engine.title = 'Running on this Mac · Showdown ' + session.revision.slice(0, 10);
        turn.textContent = 'Reading turn…';
        clear(msg.autoplay ? 'Checking the opening request…' : 'Choose Suggest for analysis. No moves will be played.');
        renderQueue();
        sync();
        fit();
        // The worker installs the fresh binding after our acknowledgment.
        // Let the existing poller read the first request.
        return true;
      },
    };
    sync();
    queueMicrotask(() => { if (!closed) void watch(); });
  }

  api.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== api.runtime.id) return false;
    if (msg.op === 'site-enable') {
      mount(msg);
      respond({ ok: true });
    } else if (active && active.session.binding === msg.binding) {
      if (msg.op === 'site-confirm-queue') {
        respond({ ok: active.confirmQueue(msg.queue), autoplay: active.autoplay() });
        return false;
      }
      if (msg.op === 'site-next') {
        respond({ ok: active.next(msg.next) });
        return false;
      }
      if (msg.op === 'site-disable') active.close();
      else if (msg.op === 'site-pause') active.halt(msg.reason, false);
      else if (msg.op !== 'site-bound') return false;
      respond({ ok: true });
    }
    return false;
  });
})();
