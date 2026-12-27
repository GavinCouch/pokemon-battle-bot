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
    // The queue can outlive this seat, never this document. Home reports
    // account-wide search state, not a signed link between two rooms. Only
    // consider the same account's sole new player room in the agreed format.
    // Keep account labels and the contents of the team in the page.
    let queuedLadder = false;
    if (operation.follow) {
      const { client, room: old, seat: prior, format } = operation.follow;
      const current = client === 'Current';
      const ui = current ? window.PS : window.app;
      const home = ui?.rooms?.[''];
      const now = current ? ui?.room : ui?.curRoom;
      const search = current ? home?.search : home;
      const source = Object.keys(ui?.rooms ?? {}).filter(k => k === old || k.startsWith(old + '-'));
      const original = source.length === 1 && ui.rooms[source[0]].battle;
      const id = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const account = id(current ? ui?.user?.userid : ui?.user?.get?.('userid'));
      const previous = original?.stepQueue?.find(line => line.startsWith('|player|' + prior + '|'));
      const fail = { queueState: 'paused' };
      if (!home || !account || id(previous?.split('|')[3]) !== account ||
          document.hidden || !document.hasFocus() || !Array.isArray(search?.searching) ||
          (current ? ui.server?.id !== 'showdown' || !ui.connection?.connected || ui.isOffline || ui.down :
            window.Config?.server?.id !== 'showdown' || ui.isDisconnected || ui.socket?.readyState !== 1)) return fail;
      if (search.games !== null && (!search.games || typeof search.games !== 'object' || Array.isArray(search.games))) return fail;
      const ids = Object.keys(search.games || {});
      if (operation.follow.cancel) {
        // An explicit panel click may cancel only the same single search
        // on Home. Never send an account-wide command or retry a click.
        if (now !== home || ids.length || search.searching.length > 1 ||
            search.searching.length && search.searching[0] !== format) return fail;
        const buttons = document.querySelectorAll(current ?
          '#room- form.menugroup button[data-cmd="/cancelsearch"]' :
          '#room- form.battleform[data-search="1"] button[name=cancelSearch]');
        const button = buttons[0];
        if (buttons.length !== 1 || button.disabled || !button.getClientRects().length ||
            button.form?.querySelector('button[name=format]')?.value !== format ||
            (current ? home.searchingFormat?.() !== format : !home.searchDelay)) return fail;
        button.click();
        return { cancelRequested: true };
      }
      if (search.searching.length) {
        return now === home && !ids.length && search.searching.length === 1 && search.searching[0] === format ?
          { queueState: 'searching' } : fail;
      }
      // A match can clear the search before Home lists the new game,
      // then populate the room and opening request in separate updates.
      if (!ids.length && now === home) return { queueState: 'waiting' };
      const candidate = /^(battle-([a-z0-9]{1,64})-\d{1,16})(?:-[a-z0-9]+)?$/.exec(ids[0]);
      if (ids.length !== 1 || !candidate || candidate[2] !== format || candidate[1] === old) return fail;
      const loading = { queueState: 'waiting', room: candidate[1] };
      if (now === home) return loading;
      if (!match || now?.id !== path || ids[0] !== path || now.tournament || now.battle?.tournament) return fail;
      if (!now.battle || !now.request?.side || !Array.isArray(now.battle.stepQueue)) return loading;
      if (now.battle.stepQueue.some(line => /^\|rated\|.+/.test(line))) return fail;
      queuedLadder = now.battle.stepQueue.includes('|rated|') &&
        typeof search.games[path] === 'string' && search.games[path].endsWith('*');
    }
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
    // Read the site's own Home search form, even when the selected battle
    // covers it. Never construct a search command, choose a team, open a
    // challenge, change matchmaking preferences or bypass client validation.
    const client = modern ? 'Current' : 'Classic';
    function searchForm() {
      if (!['singles', 'doubles', 'triples'].includes(battle.gameType) ||
          room.tournament || battle.tournament || /tour/i.test(String(battle.rated)) ||
          document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const home = app.rooms[''];
      if (!home || typeof app.focusRoom !== 'function') return;
      if (modern) {
        if (home !== app.mainmenu || !app.user?.named || app.down || app.isOffline ||
            home.teamSent || home.searchCountdown) return;
      } else if (!app.user?.get?.('named')) return;
      const search = modern ? home.search : home;
      if (!Array.isArray(search?.searching) || search.searching.length) return;
      const games = search.games;
      if (games !== null && (!games || typeof games !== 'object' || Array.isArray(games) ||
          Object.keys(games).some(id => id !== path))) return;
      const forms = document.querySelectorAll(modern ?
        '#room- form.menugroup:has(button[name=format][data-selecttype=search])' :
        '#room- form.battleform[data-search="1"]');
      if (forms.length !== 1) return;
      const form = forms[0];
      const unique = selector => {
        const matches = form.querySelectorAll(selector);
        if (matches.length === 1 && matches[0].form === form) return matches[0];
      };
      const picker = unique('button[name=format]');
      const team = unique('button[name=team]');
      const submit = unique(modern ? 'button.mainmenu1.big[type=submit]' : 'button.mainmenu1.big[name=search]');
      if (!picker || picker.disabled || !team || !submit || submit.disabled ||
          submit.classList.contains('disabled') || form.querySelector('.cancel, [name=cancelSearch], [data-cmd="/cancelsearch"]')) return;
      const format = picker.value, key = team.value;
      const rule = window.BattleFormats?.[format];
      if (!/^[a-z0-9]{1,64}$/.test(format) || rule?.id !== format || rule.searchShow !== true || rule.partner) return;
      const title = team.querySelector('strong');
      if (rule.team === 'preset') {
        if (key !== 'random') return;
      } else {
        if (rule.team || team.disabled || !(modern ? /^t[0-9]{1,10}$/ : /^[0-9]{1,10}$/).test(key)) return;
        const entry = modern ? app.teams?.byKey?.[key] : window.Storage?.teams?.[key];
        if (!entry || entry.isBox || entry.format !== (rule.teambuilderFormat || format) ||
            !entry.name || title?.lastChild?.textContent.trim() !== entry.name.trim()) return;
        // A deferred team download could outlive Cancel and even replace
        // the selection. Only hand off an already loaded local team.
        if (modern) {
          if (!entry.packedTeam || entry.uploaded && (!entry.uploadedPackedTeam || entry.uploaded.notLoaded)) return;
        } else if (!entry.team?.length || entry.teamid && !entry.loaded ||
            entry.capacity !== 6 || entry.iconCache === '!') return;
      }
      // Only the selector and its visible label travel to the panel. No
      // packed team, team list or account identifier is needed.
      const label = title?.textContent.trim();
      if (!label || label.length > 150 || /[\r\n\0]/.test(label)) return;
      return { submit, selection: { format, key, label } };
    }
    if (battle.ended || log.some(line => /^\|(?:win|tie)(?:\||$)/.test(line))) {
      const closed = { ended: true, error: 'Battle finished. Control released.' };
      // Never return player names to the extension. Count only a terminal result
      // attributable to the connected seat in a two-player room.
      const track = operation.finishFor;
      if (!track || track.room !== match[1] || track.gameType !== battle.gameType ||
          !['singles','doubles','triples'].includes(battle.gameType) ||
          !['p1','p2'].includes(track.seat)) return closed;
      const id = name => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
      const account = id(modern ? app.user?.userid : app.user?.get?.('userid'));
      const currentSeat = modern ? room.side?.id : room.side;
      if (!account || currentSeat && currentSeat !== track.seat ||
          room.request?.side?.id && room.request.side.id !== track.seat) return closed;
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
      const finished = { ...closed, outcome: { turns, result } };
      if (track.client !== client || !(operation.inspectQueue || operation.queueFor)) return finished;
      const menu = searchForm();
      if (!menu) return finished;
      // Classic may still be removing the old room from the game list.
      // Wait before clicking so this update cannot cancel the new search.
      const home = app.rooms[''];
      if ((modern ? home.search : home).games?.[path] !== undefined) {
        return { ...finished, queuePending: true, queue: menu.selection };
      }
      if (!operation.queueFor) return { ...finished, queue: menu.selection };
      const matches = selection => ['format', 'key', 'label'].every(k => selection[k] === operation.queueFor[k]);
      if (!matches(menu.selection)) return finished;
      // Focus Home first. A click on a hidden search form can leave the
      // current client on the battle with no visible Cancel button.
      app.focusRoom('');
      const shown = searchForm();
      if ((modern ? app.room : app.curRoom) === app.rooms[''] && shown?.submit === menu.submit &&
          menu.submit.isConnected && matches(shown.selection)) {
        menu.submit.click();
        finished.requested = true;
      }
      return finished;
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
    if (operation.follow) {
      // The server increments rqid for each side. The two opening
      // requests may be numbered 2 and 3. Also check the actual phase.
      const opening = req.teamPreview ? turn === 0 : turn === 1 && !!req.active;
      if (client !== operation.follow.client || four || partial || waiting || req.forceSwitch ||
          req.update || rqid > 3 || log.some(line => /^\|(?:move|drag|faint)\|/.test(line))) {
        return { queueState: 'paused' };
      }
      // A private request can precede both the public log and the
      // controls. Do not treat a loading ladder game as an instant match.
      const announced = req.teamPreview ? log.some(line => /^\|teampreview(?:\||$)/.test(line)) : log.includes('|turn|1');
      if (turn <= 1 && (!announced || state === 'animating' || turn === 0 && !req.teamPreview && req.active)) {
        return { queueState: 'waiting', room: identity.room };
      }
      if (!opening) return { queueState: 'paused' };
      return { ...status, queueState: 'ready', queuedLadder, queue: searchForm()?.selection };
    }
    if (operation.inspectQueue) status.queue = searchForm()?.selection;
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
