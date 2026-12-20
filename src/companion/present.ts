import type { Offer, Side } from '../battle';
import { observe, type Mon } from '../tactics/view';

export function present(format: string, seat: Side | 'watch', events: readonly string[], offer?: Offer) {
  const side = seat === 'watch' ? 'p1' : seat;
  // The scoreboard is built from the player channel or the public log alone.
  const board = observe(offer?.view ?? { events, request: {
    wait: true, side: { name: side, id: side, pokemon: [] },
  } }, format);
  const active = (id: Side) => ['a', 'b'].map(x => board.active[id + x])
    .filter((x): x is Mon => !!x);
  const card = (m: Mon) => ({
    name: m.species, hp: Math.round(100 * m.hp), types: m.tera && m.tera !== 'Stellar' ? [m.tera] : m.types,
    status: m.status, level: m.level, tera: m.tera, boosts: m.boosts,
  });
  const foes = active(board.foe);
  const own = active(board.me);
  const moves = offer && 'active' in offer.view.request ? offer.view.request.active.map(a =>
    a?.moves.map(m => {
      const move = board.dex.moves.get(m.id);
      return { name: m.move, type: move.type, power: move.basePower, pp: m.pp, maxpp: m.maxpp,
        accuracy: move.accuracy, category: move.category };
    }) ?? []) : [];
  return { turn: board.turn, weather: board.weather, terrain: board.terrain,
    me: board.me, foe: board.foe, own: own.map(card), foes: foes.map(card),
    revealed: board.them.map(card), team: board.us.map((m, i) => ({
      ...card(m), item: board.dex.items.get(m.item).name, ability: board.dex.abilities.get(m.ability).name,
      teraType: m.teraType, moves: m.moves.map(id => board.dex.moves.get(id).name),
      active: !!offer?.view.request.side.pokemon[i]?.active,
    })), moves };
}
