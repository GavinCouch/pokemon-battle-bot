'use strict';

// Serialized into the current tab with scripting.executeScript. This small
// function has no extension privileges, storage, secrets or network client.
// Keep all browser-side permissions and native messages in the service worker.
function showdownPage(operation = {}) {
  try {
    if (location.origin !== 'https://play.pokemonshowdown.com' || window.top !== window) {
      return { error: 'Select a battle on play.pokemonshowdown.com.' };
    }
    // Also cover clients that do not expose extension document IDs.
    // This value stays in the browser and is absent from the player view.
    const documentStart = window.performance?.timeOrigin;
    if (operation.documentStart !== undefined && operation.documentStart !== documentStart) {
      return { error: 'This tab was reloaded. Select the battle again.' };
    }
    const path = location.hash.startsWith('#battle-') ? location.hash.slice(1) :
      location.pathname.replace(/^\/(?:beta\/)?/, '').replace(/\/$/, '');
    const match = /^(battle-([a-z0-9]{1,64})-\d{1,16})(?:-[a-z0-9]+)?$/.exec(path);
    if (!match) return { error: 'Open a battle you are playing, then reconnect.' };
    const modern = window.PS?.room?.id === path;
    const app = modern ? window.PS : window.app;
    const room = modern ? app.room : app?.curRoom;
    const battle = room?.battle;
    if (!room || !battle || app.rooms?.[path] !== room || room.id !== path || battle.isReplay) {
      return { error: 'The selected battle is no longer active.' };
    }
    const server = modern ? app.server : window.Config?.server;
    if (server?.id !== 'showdown' || (modern ?
      !app.connection?.connected || room.connected !== true :
      app.isDisconnected || app.socket?.readyState !== 1)) {
      return { error: 'Connect to the official Showdown server first.' };
    }
    const log = battle.stepQueue;
    if (!Array.isArray(log)) return { error: 'No compatible Showdown battle log found.' };
    if (battle.ended || log.some(line => /^\|(?:win|tie)(?:\||$)/.test(line))) {
      const closed = { ended: true, error: 'Battle finished. Control released.' };
      // Never return names to the extension. Count only a terminal result
      // attributable to the connected seat in a two-player room.
      const track = operation.finishFor;
      if (!track || track.room !== match[1] || track.gameType !== battle.gameType ||
          !['singles','doubles','triples'].includes(battle.gameType) ||
          !['p1','p2'].includes(track.seat)) return closed;
      const id = name => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
      const account = id(modern ? app.user?.userid : app.user?.get?.('userid'));
      if (!account || room.request?.side?.id && room.request.side.id !== track.seat) return closed;
      const roster = {};
      let turns = 0;
      let ending;
      for (const line of log) {
        if (typeof line !== 'string' || /[\r\n\0]/.test(line)) continue;
        if (/^\|player\|p[12]\|/.test(line)) {
          const bits = line.split('|');
          const previous = roster[bits[2]], next = id(bits[3]);
          if (previous && next && previous !== next) return closed;
          if (next) roster[bits[2]] = next;
        } else if (/^\|turn\|\d+$/.test(line)) turns = Math.max(turns, Number(line.slice(6)));
        else if (/^\|(?:win\|[^|]+|tie\|?)$/.test(line)) {
          if (ending) return closed;
          ending = line;
        }
      }
      if (roster[track.seat] !== account || !roster.p1 || !roster.p2 || roster.p1 === roster.p2 || !ending) return closed;
      let result = 'tie';
      if (ending.startsWith('|win|')) {
        const winner = id(ending.slice(5));
        if (winner !== roster.p1 && winner !== roster.p2) return closed;
        result = winner === account ? 'win' : 'loss';
      }
      return { ...closed, outcome: { turns, result } };
    }
    const req = room.request;
    const side = req?.side;
    const seat = modern ? room.side?.id : room.side;
    const toID = str => String(str ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const user = modern ? app.user?.userid : app.user?.get?.('userid');
    if (!side || !['p1', 'p2', 'p3', 'p4'].includes(seat) || side.id !== seat || !user ||
        toID(side.name) !== toID(user) || !Array.isArray(side.pokemon)) {
      return { error: 'Select your own player seat. Spectators cannot control a battle.' };
    }
    const gameType = battle.gameType;
    const four = gameType === 'multi' || gameType === 'freeforall';
    if (!['singles', 'doubles', 'triples'].includes(gameType) && !four ||
        (!four && (seat === 'p3' || seat === 'p4')) || (req.ally && gameType !== 'multi')) {
      return { error: 'This battle has a different player or target layout.' };
    }
    const rqid = req.rqid;
    if (!Number.isSafeInteger(rqid) || rqid < 1) return { error: 'Waiting for a numbered Showdown request.' };
    const identity = { room: match[1], seat, format: match[2], gameType };
    const client = modern ? 'Current' : 'Classic';
    const turn = Math.max(0, Number(battle.turn) || 0);
    const choices = modern ? room.choices : room.choice;
    const waiting = req.wait || (modern ? choices?.isDone?.() : choices?.waiting);
    const partial = !waiting && !!choices && (modern ?
      !choices.isEmpty() || Object.entries(choices.current ?? {}).some(([k, v]) => k !== 'choiceType' && v) :
      choices.done || choices.choices?.some(v => v && v !== 'pass') || choices.type ||
      room.$controls?.[0]?.querySelector('input[type=checkbox]:checked'));
    const state = waiting ? 'waiting' : partial ? 'manual' :
      !choices || !battle.atQueueEnd || (!modern && !room.controlsShown) ? 'animating' : 'ready';
    const status = { ...identity, rqid, client, turn, state, documentStart };
    if (state !== 'ready' || operation.brief) return status;

    // Copy specific protocol fields. The client enriches its requests with
    // display objects. Do not hand those, arbitrary JS objects, account names,
    // passwords, chat, tickets or access to other rooms to the extension.
    const fields = (value, keys) => {
      const result = {};
      for (const key of keys.split(' ')) {
        const x = value?.[key];
        if (typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x)) result[key] = x;
      }
      return result;
    };
    const members = side.pokemon.map(m => ({
      ...fields(m, 'ident details condition active baseAbility ability item pokeball teraType terastallized commanding reviving fainted'),
      stats: fields(m.stats, 'atk def spa spd spe'),
      moves: m.moves.filter(v => typeof v === 'string'),
    }));
    const request = {
      ...fields(req, 'teamPreview maxChosenTeamSize update noCancel'),
      side: { id: seat, name: seat, pokemon: members },
    };
    const move = m => m && { ...fields(m, 'id pp maxpp target disabled'), move: String(m.move ?? m.name) };
    if (req.active) {
      request.active = req.active.map(active => {
        if (!active) return null;
        const a = fields(active, 'canMegaEvo canMegaEvoX canMegaEvoY canUltraBurst canTerastallize canDynamax trapped maybeTrapped maybeDisabled maybeLocked');
        a.moves = active.moves.map(move);
        if (active.canZMove) a.canZMove = active.canZMove.map(move);
        const max = active.maxMoves;
        if (max) a.maxMoves = { maxMoves: (Array.isArray(max) ? max : max.maxMoves).map(move),
          ...fields(Array.isArray(max) ? active : max, 'gigantamax') };
        return a;
      });
    }
    if (req.forceSwitch) request.forceSwitch = req.forceSwitch.map(Boolean);
    const events = [];
    for (const line of log) {
      if (typeof line !== 'string' || /[\r\n\0]/.test(line)) continue;
      if (/^\|player\|p[1-4]\|/.test(line)) {
        const id = line.split('|')[2];
        events.push('|player|' + id + '|' + id + '|');
      } else if (/^\|(?:gametype|gen|tier|rule|teampreview|teamsize|poke|clearpoke|start|turn|upkeep|switch|drag|replace|detailschange|swap|move|cant|faint|-(?!message)[a-z]+)(?:\||$)/.test(line)) {
        events.push(line);
      }
    }
    if (events.length > 30000) return { error: 'This battle exceeds the history limit.' };
    const snapshot = { ...identity, rqid, request, events };
    const view = JSON.stringify(snapshot);
    if (view.length > 1_000_000) return { error: 'This position is too large for local analysis.' };
    if (!operation.action) return { ...status, view };
    if (document.visibilityState !== 'visible' || !document.hasFocus() ||
        view !== operation.expected) {
      return { error: 'The decision changed or the tab lost focus. No order sent.' };
    }
    const action = operation.action;
    const orders = action.split(', ');
    const valid = /^(?:pass|switch (?:[1-9]|1[0-9]|2[0-4])|move (?:[1-9]|1[0-9]|2[0-4])(?: [+-][123])?(?: (?:terastallize|mega|megax|megay|ultra|zmove|dynamax))?)$/;
    const width = gameType === 'triples' ? 3 : gameType === 'doubles' ? 2 : 1;
    const team = side.pokemon.length;
    const picks = req.teamPreview ? action.slice(5).split(team >= 10 ? ',' : '').map(Number) : [];
    const previewOK = picks.length && picks.length <= team && new Set(picks).size === picks.length &&
      picks.every(i => Number.isInteger(i) && i > 0 && i <= team) &&
      action === 'team ' + picks.join(team >= 10 ? ',' : '');
    if (req.teamPreview ? !previewOK : orders.length !== width || !orders.every(v => valid.test(v))) {
      return { error: 'Unexpected battle order. Nothing submitted.' };
    }
    // Use only the selected room's own decision path. The site attaches
    // its request number and handles the response, undo and next request.
    if (modern) {
      const input = orders.filter(x => x !== 'pass').join(', ');
      const check = new choices.constructor(req);
      if (!input || check.addChoices(input) || !check.isDone()) {
        return { error: 'Showdown did not accept the order. Choose manually.' };
      }
      const canonical = v => v.replace(/ dynamax\b/g, ' max').split(' ').sort().join(' ');
      if (!req.teamPreview && (check.choices.length !== orders.length ||
          check.choices.some((v, i) => canonical(v) !== canonical(orders[i])))) {
        return { error: 'The client would submit different targets. Choose manually.' };
      }
      room.send('/choose ' + input);
      if (!room.choices?.isDone()) return { error: 'Check the selected battle before trying again.' };
    } else {
      if (typeof room.endTurn !== 'function' || typeof room.sendDecision !== 'function') {
        return { error: 'The client’s decision controls changed.' };
      }
      if (req.teamPreview) {
        choices.teamPreview = [...picks, ...choices.teamPreview.filter(i => !picks.includes(i))];
        choices.done = choices.count;
      } else {
        choices.choices = orders;
      }
      room.endTurn();
      if (!room.choice?.waiting) return { error: 'Check the selected battle before trying again.' };
    }
    return { sent: true, rqid };
  } catch {
    return { error: 'Showdown’s controls changed. Check the battle and reconnect.' };
  }
}
