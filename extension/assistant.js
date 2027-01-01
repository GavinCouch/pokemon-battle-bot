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
      header,.context,.actions,.settings,footer{flex-shrink:0}
      .analysis{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:65px}
      .analysis:focus-visible{outline:1px solid #c2cfda;outline-offset:1px}
      @media(max-height:400px){section>div{display:block;overflow:auto}.analysis{overflow:visible}}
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
    const auto = button(controls, 'auto', 'Autoplay', () => {
      if (mode === 'auto') return halt('Autoplay paused.');
      always.checked = false;
      mode = 'auto';
      sync();
      if (ready()) decide('auto');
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
    strength.value = 'balanced';
    strength.hidden = session.mode === 'Tactical';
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
    let version = 0, closed = false, busy = false, playing = false, paused = false, reading = false;
    let mode = '', state = '', rqid = 0, submitted = -1, advised = -1;
    const ready = () => !closed && !busy && state === 'ready' && rqid > submitted &&
      document.visibilityState === 'visible';
    const ask = async (op, payload = {}) => {
      const answer = await api.runtime.sendMessage({ from: 'site', op, binding: session.binding, ...payload });
      if (answer?.error || !answer) throw Error(answer?.error || 'Reconnect to Showdown.');
      return answer;
    };
    function sync() {
      const msg = busy ? 'Thinking…' : paused ? 'Paused' : mode === 'auto' ? 'Autoplay' :
        ready() ? 'Ready' : state === 'manual' ? 'Manual' : state === 'animating' ? 'Resolving' : 'Waiting';
      status.textContent = msg;
      status.dataset.busy = String(busy);
      title.textContent = body.hidden ? msg : 'Battle Studio';
      suggest.disabled = once.disabled = !ready() || mode === 'auto';
      auto.disabled = (busy && mode !== 'auto') || state === 'manual';
      auto.setAttribute('aria-pressed', String(mode === 'auto'));
      pause.disabled = paused && !busy;
      strength.disabled = always.disabled = busy;
    }
    function clear(message = '') {
      output.scrollTop = 0;
      pick.textContent = '';
      reason.textContent = message;
      options.replaceChildren();
      replies.replaceChildren();
    }
    function halt(message, notify = true, keepSuggest = false) {
      version++;
      busy = false;
      playing = false;
      mode = '';
      paused = !keepSuggest;
      if (!keepSuggest) always.checked = false;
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
        const gimmickLabel = session.name?.includes('Champions') ? 'With Mega' : 'With Tera';
        for (const [label, n] of [['Move', a], [gimmickLabel, b - a], ['Switch', 100 - b]]) {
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
      playing = intent !== 'suggest';
      if (intent !== 'auto') mode = '';
      if (intent === 'once') always.checked = false;
      sync();
      clear('Comparing legal choices…');
      try {
        const result = await ask(intent === 'suggest' ? 'suggest' : 'play',
          { rqid: id, strength: strength.value });
        if (closed || version !== current) return;
        busy = false;
        playing = false;
        if (result.rqid !== id || result.state !== 'ready' || !result.label) {
          halt('The decision changed. Review the new turn.', true, !playing && always.checked);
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
    async function watch() {
      if (reading || closed || busy || document.hidden) return;
      if (!host.isConnected) return close(true);
      const current = version;
      reading = true;
      try {
        const seen = await ask('status');
        if (closed || version !== current) return;
        if (seen.inactive) {
          if (!paused && (mode || playing)) halt('Paused after switching tabs.');
          return;
        }
        const changed = seen.rqid !== rqid;
        if (changed && rqid && !paused) clear('New decision available.');
        rqid = seen.rqid;
        state = seen.state;
        turn.textContent = seen.turn > 0 ? 'Turn ' + seen.turn : 'Team preview';
        if (state === 'manual' && !paused && (mode || playing)) {
          return halt('Manual choice detected. Finish it or cancel it on Showdown.');
        }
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
    on(always, 'change', e => {
      if (!e.isTrusted) return;
      mode = '';
      paused = false;
      advised = -1;
      sync();
      void watch();
    });
    on(strength, 'change', () => { advised = -1; clear('Search budget changed.'); });
    on(document, 'visibilitychange', () => {
      if (document.hidden && (mode || playing)) halt('Paused after switching tabs.');
      else if (!document.hidden) void watch();
    });
    const takeOver = e => {
      if (!e.isTrusted || (e.composedPath().includes(host) && e.key !== 'Escape')) return;
      if (e.key === 'Escape') halt('Paused.');
      else if (mode || playing) halt('Manual control. Autoplay paused.');
    };
    on(window, 'pointerdown', takeOver);
    on(window, 'keydown', takeOver);
    on(window, 'pagehide', () => close(true));
    on(window, 'blur', e => { if (e.target === window && (mode || playing)) halt('Window lost focus. Paused.'); });
    const poller = setInterval(watch, 550);
    active = { session, close, halt };
    sync();
    queueMicrotask(() => { if (!closed) void watch(); });
  }

  api.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== api.runtime.id) return false;
    if (msg.op === 'site-enable') {
      mount(msg);
      respond({ ok: true });
    } else if (active && active.session.binding === msg.binding) {
      if (msg.op === 'site-disable') active.close();
      else if (msg.op === 'site-pause') active.halt(msg.reason, false);
      else if (msg.op !== 'site-bound') return false;
      respond({ ok: true });
    }
    return false;
  });
})();
