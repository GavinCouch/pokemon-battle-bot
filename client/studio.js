'use strict';

const by = id => document.getElementById(id);
const create = (tag, text, className) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
};
const title = value => value ? value[0].toUpperCase() + value.slice(1) : '';
const panel = by('battle');
const identity = location.hash.slice(1) || sessionStorage.getItem('studio.ticket');
history.replaceState(null, '', '/');
let socket, formats, engine, current, busy;
const formatName = format => formats.find(f => f.format === format)?.name.replace(/[[\]]/g, '') ?? format;
const send = payload => {
  if (socket?.readyState !== WebSocket.OPEN) throw Error('This battle is disconnected');
  socket.send(JSON.stringify(payload));
};
const problem = message => {
  by('error').textContent = message;
  by('error').hidden = !message;
};
const notify = () => document.dispatchEvent(new Event('studio:state'));

function board(target, side, ours, list, known) {
  const box = by(target);
  const heading = create('div', undefined, 'trainer');
  const tag = current.seat === 'watch' ? 'PLAYER ' + side[1] : ours ? 'YOUR SIDE' : 'OPPONENT';
  heading.append(create('strong', tag), create('span', side.toUpperCase()));
  const dots = create('div', undefined, 'dots');
  for (let i = 0; i < 6; i++) {
    const pip = create('span', '', known[i] ? known[i].hp ? 'up' : 'down' : '');
    pip.title = known[i]?.name ?? 'Unrevealed';
    dots.append(pip);
  }
  heading.append(dots);
  box.replaceChildren(heading);
  for (const member of current.view?.request.teamPreview ? [] : list) {
    const tile = create('article');
    const name = create('div', undefined, 'names');
    name.append(create('h2', member.name), create('span', 'Lv ' + member.level));
    const percent = create('strong', member.hp + '%');
    const meter = create('progress');
    meter.max = 100;
    meter.value = member.hp;
    meter.ariaLabel = member.name + ' HP';
    if (member.hp < 25) meter.className = 'low';
    const hp = create('div', undefined, 'hp');
    hp.append(meter, percent);
    const tags = create('div', undefined, 'types');
    for (const type of member.types) {
      const badge = create('span', (member.tera ? '✦ ' : '') + type);
      badge.dataset.type = type;
      tags.append(badge);
    }
    if (member.status) tags.append(create('span', member.status.toUpperCase(), 'condition'));
    for (const [stat, v] of Object.entries(member.boosts)) {
      if (v) tags.append(create('span', stat + (v > 0 ? ' +' : ' ') + v, v > 0 ? 'plus' : 'minus'));
    }
    tile.append(name, hp, tags);
    if (ours) {
      const own = current.display.team.find(m => m.active && m.name === member.name);
      const kit = own && [own.ability, own.item].filter(Boolean).join(' · ');
      if (kit) tile.append(create('p', kit, 'gear'));
    }
    box.append(tile);
  }
  if (current.view?.request.teamPreview) {
    const rows = create('div', undefined, 'preview');
    for (const member of known) {
      const info = create('div');
      if (ours) info.title = [member.ability, member.item, member.moves?.join(' · ')].filter(Boolean).join('\n');
      info.append(create('strong', member.name), create('small', member.types.join(' / ')));
      rows.append(info);
    }
    box.append(rows);
  } else if (!list.length) box.append(create('h2', 'Waiting…'));
}

function description(part, slot) {
  const board = current.display;
  if (part === 'pass') return { title: 'Pass', meta: 'No choice required', group: 'other' };
  const [kind, n, a, b] = part.split(' ');
  if (kind === 'switch' || kind === 'team') {
    const mon = board.team[n - 1];
    const verb = kind === 'team' ? 'Lead' : !mon.hp ? 'Revive' : 'Switch';
    return { title: mon.name, meta: [mon.hp + '%', mon.types.join(' / '), mon.status.toUpperCase()].filter(Boolean).join(' · '),
      group: 'bench', type: mon.types[0], verb,
      detail: [mon.ability, mon.item, mon.moves.join(' · ')].filter(Boolean).join('\n') };
  }
  const move = board.moves[slot][n - 1];
  const target = a && /^[+-]/.test(a) ? Number(a) : 0;
  const mechanic = target ? b : a;
  const tera = board.team[slot]?.teraType;
  const special = mechanic === 'terastallize' ? '✦ Tera ' + tera :
    ({ dynamax: 'Dynamax', mega: 'Mega', megax: 'Mega X', megay: 'Mega Y', ultra: 'Ultra', zmove: 'Z-Move' })[mechanic];
  const aim = target > 0 ? board.foes[target - 1]?.name ?? 'Foe ' + target :
    target < 0 ? board.own[-target - 1]?.name ?? 'Ally' : '';
  const meta = [move.type, move.power ? move.power + ' BP' : move.category, move.pp != null ? move.pp + ' PP' : ''];
  return { title: move.name + (aim ? ' → ' + aim : ''), meta: meta.filter(Boolean).join(' · '),
    group: 'moves', type: move.type, verb: special,
    detail: [move.category, typeof move.accuracy === 'number' ? move.accuracy + '% accurate' : ''].filter(Boolean).join(' · ') };
}

function button(part, index) {
  const info = description(part, index);
  const el = create('button', undefined, info.group);
  el.title = info.detail ?? '';
  el.dataset.type = info.type ?? '';
  const line = create('div');
  line.append(create('strong', info.title));
  if (info.verb) line.append(create('span', info.verb));
  el.append(line, create('small', info.meta));
  return el;
}

function propose(el) {
  if (busy || panel.dataset.phase !== 'ready' || el.hidden || !el.getClientRects().length) return;
  busy = true;
  panel.dataset.phase = 'waiting';
  const permit = el.dataset.permit;
  delete el.dataset.permit;
  send({ op: 'choose', request: current.request, room: current.room, action: el.dataset.action, permit });
  for (const item of by('choices').querySelectorAll('button')) item.disabled = true;
  by('prompt').textContent = 'Resolving the turn…';
  notify();
}

function engineFor(format) {
  if (engine === 'Tactical') return engine;
  if (format === 'gen9ou') return 'Search';
  return format === 'gen9randombattle' ? engine : 'Tactical';
}

function choices() {
  const first = by('first'), actions = by('actions'), prompt = by('prompt');
  const request = current.view?.request;
  first.replaceChildren();
  actions.replaceChildren();
  by('choices').hidden = !!current.done;
  const player = engineFor(current.format);
  const timed = player !== 'Tactical';
  panel.dataset.timed = String(timed);
  by('strength').textContent = (current.seat === 'watch' ? 'Spectating' : 'Opponent') + ' · ' +
    player + (timed ? ' · ' + title(current.opponent) : '');
  if (!request) {
    prompt.textContent = current.seat === 'watch' ? 'Spectator view' : 'Waiting for the opponent…';
    return;
  }
  const doubles = current.legal[0].includes(', ');
  const reviving = request.side.pokemon.some(m => m.reviving);
  prompt.textContent = request.teamPreview ? 'Select your lead' : reviving ? 'Revive a teammate' :
    request.forceSwitch ? 'Choose a replacement' : doubles ? 'Choose both actions' : 'Your move';
  const firsts = new Set();
  let selected = '';
  const groups = new Map();
  const reserves = create('div', undefined, 'reserves');
  for (const command of current.legal) {
    const parts = command.split(', ');
    if (doubles && !firsts.has(parts[0])) {
      firsts.add(parts[0]);
      selected ||= parts[0];
      const pick = button(parts[0], 0);
      pick.dataset.first = parts[0];
      pick.addEventListener('click', () => filter(parts[0]));
      first.append(pick);
    }
    const item = button(parts.at(-1), parts.length - 1);
    item.dataset.action = command;
    item.addEventListener('click', () => propose(item));
    if (doubles) {
      actions.append(item);
    } else if (command.startsWith('move ')) {
      const slot = parts[0].split(' ')[1];
      if (!groups.has(slot)) {
        const group = create('div', undefined, 'movegroup');
        groups.set(slot, group);
        actions.append(group);
      }
      const group = groups.get(slot);
      if (group.childElementCount) {
        item.classList.add('special');
        item.setAttribute('aria-label', description(command, 0).title + ' · ' + description(command, 0).verb);
      }
      group.append(item);
    } else reserves.append(item);
  }
  if (reserves.childElementCount) actions.append(reserves);
  function filter(choice) {
    for (const el of first.children) el.ariaPressed = String(el.dataset.first === choice);
    for (const el of actions.children) el.hidden = el.dataset.action.split(', ')[0] !== choice;
  }
  first.hidden = !doubles;
  actions.classList.toggle('joint', doubles);
  if (doubles) {
    first.scrollTop = actions.scrollTop = 0;
    const label = i => current.display.team[i]?.name || 'Slot ' + (i + 1);
    first.dataset.label = '1  ' + label(0);
    actions.dataset.label = '2  ' + label(1);
    first.setAttribute('aria-label', 'First action for ' + label(0));
    actions.setAttribute('aria-label', 'Second action for ' + label(1));
    filter(selected);
  } else {
    delete actions.dataset.label;
    actions.removeAttribute('aria-label');
  }
}

function renderLog(events) {
  const raw = events.join('\n');
  by('raw').textContent = raw;
  const history = [];
  if (current.view?.request.teamPreview) {
    history.push(create('h3', 'Team preview'));
    history.push(create('p', 'Choose one lead. Your other five teammates stay in reserve.', 'us'));
    history.push(create('p', 'Hover over one of your teammates to see its moves, ability and held item.', 'us'));
  }
  for (const line of events) {
    const [, type, who = '', what = '', details = ''] = line.split('|');
    const name = who.split(': ')[1] ?? '';
    const ours = who.startsWith(current.display.me);
    let text = '';
    if (type === 'turn') {
      history.push(create('h3', 'Turn ' + who));
      continue;
    }
    if (type === 'move') text = name + ' used ' + what;
    if (type === 'switch' || type === 'drag') text = what.split(',')[0] + ' entered at ' + details.split(' ')[0] + ' HP';
    if (type === 'faint') text = name + ' fainted';
    if (type === '-terastallize') text = name + ' changed to ' + what + ' Tera';
    if (type === '-status') text = name + ' · ' + what.toUpperCase();
    if (type === '-miss') text = name + ' missed';
    if (type === '-crit') text = 'Critical hit on ' + name;
    if (type === '-immune') text = name + ' was immune';
    if (type === '-supereffective') text = 'Super effective against ' + name;
    if (type === '-resisted') text = name + ' resisted';
    if (type === 'cant') text = name + ' could not move';
    if (type === 'win') text = who.toUpperCase() + ' won';
    if (type === 'error') text = who;
    if (text) history.push(create('p', text, (ours ? 'us' : 'them') + (type === 'move' ? ' used' : '')));
  }
  const log = by('events');
  log.replaceChildren(...history.slice(-100));
  log.scrollTop = log.scrollHeight;
}

function render(state) {
  const changed = current?.room !== state.room;
  current = state;
  busy = false;
  by('welcome').hidden = true;
  panel.hidden = false;
  problem(state.error ?? '');
  const tabs = by('tabs');
  tabs.replaceChildren();
  for (const [i, info] of state.rooms.entries()) {
    const active = info.room === state.room;
    const tab = create('button', 'Battle ' + (i + 1) + ' · ' + (info.seat === 'watch' ? 'Watch' : info.seat.toUpperCase()));
    tab.disabled = active;
    tab.ariaCurrent = active ? 'page' : 'false';
    tab.title = formatName(info.format);
    tab.addEventListener('click', () => send({ op: 'select', room: info.room }));
    tabs.append(tab);
  }
  const close = create('button', 'Close battle', 'quiet');
  close.addEventListener('click', () => send({ op: 'close', room: current.room }));
  tabs.append(close);
  const d = state.display;
  by('format').textContent = formatName(state.format);
  by('weather').textContent = [d.weather, d.terrain].filter(Boolean).join(' / ');
  by('turn').textContent = d.turn ? 'TURN ' + String(d.turn).padStart(2, '0') : 'PREVIEW';
  board('left', d.me, true, d.own, d.team.length ? d.team : d.own);
  board('right', d.foe, false, d.foes, d.revealed);
  by('result').hidden = !state.done;
  if (state.done) {
    const result = state.winner === 'tie' ? 'Draw' : state.seat === 'watch' ? state.winner.toUpperCase() + ' wins' :
      state.winner === state.seat ? 'You won' : 'Opponent won';
    by('result').textContent = result + ' · ' + state.turns + ' turns';
  }
  by('live').textContent = state.done ? 'COMPLETE' : 'LIVE';
  choices();
  if (changed) by('raw').parentElement.open = false;
  renderLog(state.view?.events ?? state.events ?? []);
  Object.assign(panel.dataset, { room: state.room, seat: state.seat, request: state.request, accepted: state.accepted,
    phase: state.done || state.error ? 'ended' : state.view ? 'ready' : 'waiting',
    proof: state.view ? JSON.stringify({ view: state.view, legal: state.legal }) : '' });
  notify();
}

if (identity && location.hostname === '127.0.0.1') {
  socket = new WebSocket('ws://' + location.host + '/battle');
  socket.addEventListener('open', () => send({ op: 'open', ticket: identity, tab: sessionStorage.getItem('studio.tab') }));
  socket.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.op === 'ready') {
      sessionStorage.setItem('studio.ticket', identity);
      sessionStorage.setItem('studio.tab', msg.tab);
      formats = msg.formats;
      engine = msg.engine;
      Object.assign(panel.dataset, { tab: msg.tab, binding: msg.binding, endpoint: socket.url, revision: msg.revision });
      by('connection').textContent = 'Local · Connected';
      by('connection').classList.add('online');
      const { month, checkedAt, stale } = msg.dataStatus;
      const check = checkedAt ? (stale ? 'Recheck due · ' : 'Checked ') + checkedAt.slice(0, 10) + ' UTC' : 'Offline pin';
      by('revision').textContent = 'Showdown ' + msg.revision.slice(0, 9) + ' · OU ' + month + ' · ' + check;
      by('new').disabled = by('extra').disabled = false;
      for (const f of formats) by('rules').add(new Option(formatName(f.format), f.format));
      for (const { level, threads, worlds, budgetMs } of msg.tuning) {
        const time = budgetMs >= 1000 ? budgetMs / 1000 + ' s' : budgetMs + ' ms';
        const opt = new Option(title(level) + ' · ' + time, level);
        opt.title = 'Up to ' + threads + (threads === 1 ? ' thread' : ' threads') + ' · ' + worlds + ' samples';
        by('opponent').add(opt);
      }
      setupFormat();
    } else if (msg.op === 'state') render(msg);
    else if (msg.op === 'error') {
      if (current) render(current);
      problem(msg.error);
    }
  });
  socket.addEventListener('close', () => {
    panel.dataset.phase = 'disconnected';
    panel.dataset.binding = '';
    by('connection').textContent = 'Disconnected';
    by('connection').classList.remove('online');
    for (const b of document.querySelectorAll('button')) b.disabled = true;
    problem('Connection lost. Choose Start Bot in the extension and select a battle again.');
    notify();
  });
} else by('connection').textContent = 'Offline';

by('extra').addEventListener('click', () => window.open('/#' + identity, '_blank', 'noopener'));
by('new').addEventListener('click', () => by('setup').showModal());
by('cancel').addEventListener('click', () => by('setup').close());
function setupFormat() {
  by('timing').hidden = engineFor(by('rules').value) === 'Tactical';
  by('fixed').hidden = !by('timing').hidden;
  by('lineup').hidden = by('rules').value !== 'gen9ou';
  if (by('lineup').hidden) by('selection').value = 'none';
}
by('rules').addEventListener('change', setupFormat);
by('create').addEventListener('submit', event => {
  event.preventDefault();
  send({ op: 'new', seat: by('seat').value, format: by('rules').value, strength: by('opponent').value,
    selectedTeam: by('selection').value });
  by('setup').close();
});
