'use strict';

// Runs only in extension contexts. This is deliberately separate from
// the page bridge, and never saves a URL, room, player, action or team.
globalThis.battleHistory = (() => {
  const limit = 200;
  const empty = () => ({ epoch: null, games: [] });
  const open = () => new Promise((resolve, reject) => {
    const db = indexedDB.open('battle-studio-local', 1);
    db.onupgradeneeded = () => db.result.createObjectStore('summaries');
    db.onsuccess = () => resolve(db.result);
    db.onerror = db.onblocked = () => reject(Error('Local history is unavailable.'));
  });
  // Check the opt-in and append in the same transaction. Clearing or
  // disabling invalidates the recording token of an in-flight connection.
  async function transaction(edit) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('summaries', edit ? 'readwrite' : 'readonly');
        const store = tx.objectStore('summaries');
        const read = store.get('profile');
        let value;
        read.onsuccess = () => {
          value = read.result ?? empty();
          if (edit && edit(value)) store.put(value, 'profile');
        };
        tx.oncomplete = () => resolve(value);
        tx.onabort = tx.onerror = () => reject(Error('Could not access local history.'));
      });
    } finally { db.close(); }
  }
  const reset = (enabled, purge = false) => transaction(s => {
    s.epoch = enabled ? crypto.randomUUID() : null;
    if (purge) s.games = [];
    return true;
  });
  function create(epoch, format) {
    if (!epoch || !/^[a-z0-9]{1,64}$/.test(format)) return null;
    return { epoch, format, suggested: 0, played: 0, last: 0, lastPlay: 0, first: null, recent: null };
  }
  function note(rec, request, execute, probability) {
    if (!rec || !Number.isSafeInteger(request) || request < 1) return;
    if (execute && request > rec.lastPlay) {
      rec.played++;
      rec.lastPlay = request;
    } else if (!execute && request > rec.last) {
      rec.suggested++;
      rec.last = request;
    }
    if (Number.isFinite(probability) && probability >= 0 && probability <= 1) {
      const pct = Math.round(probability * 100);
      rec.first ??= pct;
      rec.recent = pct;
    }
  }
  function record(rec, terminal, date) {
    if (!rec || !terminal || !['win','loss','tie'].includes(terminal.result) ||
        !Number.isSafeInteger(terminal.turns) || terminal.turns < 1 || terminal.turns > 10000 ||
        !rec.played && !rec.suggested) return;
    const {format, first, recent, suggested, played} = rec;
    return {date,format,result:terminal.result,turns:terminal.turns,suggested,played,first,recent};
  }
  function finish(rec, terminal) {
    const game = record(rec, terminal, Date.now());
    if (!game) return;
    return transaction(s => {
      if (!s.epoch || s.epoch !== rec.epoch) return false;
      s.games.unshift(game);
      s.games = s.games.slice(0, limit);
      return true;
    });
  }
  function summary(games) {
    const n = games.length;
    const wins = games.filter(g=>g.result==='win').length;
    const ties = games.filter(g=>g.result==='tie').length;
    const total = key => games.reduce((a,g)=>a+g[key],0);
    return {n,wins,ties,losses:n-wins-ties,turns:total('turns'),played:total('played'),
      suggested:total('suggested'),score:n?(wins+ties/2)/n:null};
  }
  return { read: () => transaction(), reset, create, note, record, finish, summary, limit };
})();
