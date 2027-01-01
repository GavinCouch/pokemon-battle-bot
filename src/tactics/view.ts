import { firstGenMoves } from './rby';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { Dex, toID } from '#showdown';
import type { PlayerView } from '../players';
import type { Side } from '../battle';
import { FORMAT } from '../data';

type Stats = Record<string, number>;
type DexView = ReturnType<typeof Dex.forFormat>;
type Pool = { movepool: string[]; abilities?: string[] };
type Table = Record<string, { sets?: Pool[]; moves?: string[] }>;
type Profile = { lead: number; moves: [string, number][] };

export interface Mon {
  name: string;
  species: string;
  id: string;
  level: number;
  types: string[];
  hp: number;
  max: number;
  status: string;
  stats: Stats;
  boosts: Stats;
  ability: string;
  item: string;
  removed: boolean;
  tera: string;
  teraType: string;
  moves: string[];
  last: string;
  effects: Set<string>;
  entered: number;
  hits: number;
}

export interface Board {
  dex: DexView;
  format: string;
  doubles?: boolean;
  turn: number;
  us: Mon[];
  them: Mon[];
  active: Partial<Record<string, Mon>>;
  weather: string;
  terrain: string;
  field: Set<string>;
  screens: Record<Side, Stats>;
  me: Side;
  foe: Side;
  switches: number;
}

const root = dirname(findPackageJSON('./', __filename)!);
export const ou: { month: string; cutoff: number; profiles: Record<string, Profile> } =
  require(join(root, 'models/ou.json'));
export const championsOu: { month: string; cutoff: number; profiles: Record<string, Profile> } =
  require(join(root, 'models/champions-ou.json'));

// Smogon Champions OU stats list Mega users under their Mega species IDs
// (e.g. charizardmegay), whereas Team Preview and pre-Mega turns expose the
// base species ID (charizard). Merge matching Mega profiles as a fallback.
export function speciesProfile(format: string, id: string): Profile | undefined {
  const table = format === 'gen9championsou' ? championsOu : format === 'gen9ou' ? ou : undefined;
  if (!table) return undefined;
  const direct = table.profiles[id];
  if (direct || format !== 'gen9championsou') return direct;
  const megas = ['mega', 'megax', 'megay', 'megaz'].map(s => table.profiles[id + s]).filter(Boolean);
  if (!megas.length) return undefined;
  const lead = megas.reduce((sum, p) => sum + p.lead, 0) / megas.length;
  const moves = new Map<string, number>();
  for (const p of megas) {
    for (const [move, weight] of p.moves) moves.set(move, (moves.get(move) ?? 0) + weight / megas.length);
  }
  return { lead, moves: [...moves.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) };
}
const tables = new Map<string, Table>();
function pool(board: Board, id: string) {
  if (!/^gen[1-9](?:champions)?random(?:doubles)?battle$/.test(board.format)) return;
  const mod = board.dex.currentMod === 'base' ? 'gen9' : board.dex.currentMod;
  const file = mod === 'gen1' ? 'data' : board.format.includes('doubles') ? 'doubles-sets' : 'sets';
  const key = mod + '/' + file + '.json';
  if (!tables.has(key)) tables.set(key, require(join(root, '.showdown/dist/data/random-battles', key)));
  const entry = tables.get(key)![id];
  if (entry?.moves) return [{ movepool: entry.moves } as Pool];
  return entry?.sets;
}

function form(dex: DexView, mon: Mon, name: string) {
  const species = dex.species.get(name);
  if (!species.exists) return;
  mon.id = species.id;
  mon.species = species.name;
  mon.types = [...species.types];
  for (const [key, value] of Object.entries(species.baseStats)) {
    // Gen 1 and 2 Random Battle use 30 IVs and up to 255 EVs in
    // each stat. Substitute and Hidden Power may adjust particular stats.
    const investment = dex.gen <= 2 ? 93 : 52;
    const base = Math.floor((2 * value + investment) * mon.level / 100);
    if (key === 'hp') mon.max = base + mon.level + 10;
    else mon.stats[key] = base + 5;
  }
  if (Object.keys(species.abilities).length === 1 && !mon.ability) mon.ability = toID(species.abilities[0]);
}

function blank(dex: DexView, name: string, details: string): Mon {
  const mon: Mon = {
    name, species: '', id: '', level: Number(details.match(/, L(\d+)/)?.[1] ?? 100),
    types: [], hp: 1, max: 300, status: '', stats: {}, boosts: {}, ability: '', item: '',
    removed: false, tera: '', teraType: '', moves: [], last: '', effects: new Set(), entered: 0, hits: 0,
  };
  form(dex, mon, details.split(',')[0]);
  return mon;
}

function condition(mon: Mon, value: string, exact = false) {
  const [health, status] = value.split(' ');
  const [hp, max] = health.split('/').map(Number);
  mon.hp = max ? hp / max : 0;
  if (exact && max) mon.max = max;
  mon.status = status === 'fnt' ? '' : status ?? '';
}

function reset(mon: Mon, turn: number) {
  mon.entered = turn;
  mon.last = '';
  mon.effects.clear();
  mon.boosts = {};
}

export function other(side: Side): Side {
  return side === 'p1' ? 'p2' : 'p1';
}

const effect = (name = '') => toID(name.replace(/^(move|ability|item): /, ''));

// Rebuild from one channel on each request. Nothing here points at the
// referee, its seed, either pending choice, or the other player's request.
export function observe(view: PlayerView, format = FORMAT): Board {
  const { request, events } = view;
  const me = request.side.id as Side;
  const foe = other(me);
  const dex = Dex.forFormat(format);
  const roster = new Map<string, Mon>();
  const board: Board = {
    dex, format, me, foe, turn: 0,
    doubles: !request.wait && !request.teamPreview && (request.forceSwitch ?? request.active).length === 2, switches: 0, us: [], them: [], active: {},
    weather: '', terrain: '', field: new Set(), screens: { p1: {}, p2: {} },
  };

  for (const line of events) {
    const [, event, who = '', what = '', value = '', ...extra] = line.split('|');
    const side = who.slice(0, 2) as Side;
    const slot = who.slice(0, 3);
    const name = who.split(': ')[1];
    const key = side + ':' + name;
    if (event === 'turn') { board.turn = Number(who); continue; }
    if (event === '-weather') { board.weather = who === 'none' ? '' : toID(who); continue; }
    if (event === '-fieldstart' || event === '-fieldend') {
      const id = effect(who);
      const start = event === '-fieldstart';
      if (id.endsWith('terrain')) board.terrain = start ? id : '';
      if (start) board.field.add(id);
      else board.field.delete(id);
      continue;
    }
    if (event === '-clearallboost') {
      for (const mon of Object.values(board.active)) if (mon) mon.boosts = {};
      continue;
    }
    if (event === '-swapsideconditions') {
      [board.screens.p1, board.screens.p2] = [board.screens.p2, board.screens.p1];
      continue;
    }
    if (side !== 'p1' && side !== 'p2') continue;
    if (event === '-sidestart' || event === '-sideend') {
      const conditions = board.screens[side];
      const id = effect(what);
      conditions[id] = event === '-sidestart' ? (conditions[id] ?? 0) + 1 : 0;
      continue;
    }
    if (event === 'poke' && side === foe) {
      const species = what.split(',')[0].replace(/-\*$/, '');
      roster.set(foe + ':' + species, blank(dex, species, what.replace(/-\*(?=,|$)/, '')));
      continue;
    }
    const previous = board.active[slot];
    if (event === 'switch' || event === 'drag' || event === 'replace') {
      const species = what.split(',')[0];
      const previewKey = side + ':' + species;
      let mon = roster.get(key);
      if (!mon && side === foe && !roster.has(previewKey)) {
        const base = side + ':' + dex.species.get(species).baseSpecies;
        mon = roster.get(base);
        if (mon) roster.delete(base);
      }
      if (!mon && roster.has(previewKey)) {
        mon = roster.get(previewKey);
        roster.delete(previewKey);
      }
      mon ??= blank(dex, name, what);
      mon.name = name;
      if (event === 'replace' && previous) {
        mon.boosts = previous.boosts;
        mon.effects = new Set(previous.effects);
        mon.entered = previous.entered;
        mon.last = previous.last;
      } else {
        if (side === me && previous?.hp && board.turn) board.switches++;
        reset(mon, board.turn);
      }
      // Switches restore changes such as Soak. Illusion can also change the shown level.
      mon.level = Number(what.match(/, L(\d+)/)?.[1] ?? 100);
      form(dex, mon, species);
      mon.tera = what.match(/, tera:([^,]+)/)?.[1] ?? mon.tera;
      condition(mon, value, side === me);
      roster.set(key, mon);
      board.active[slot] = mon;
      continue;
    }

    const mon = previous ?? roster.get(key);
    if (!mon) continue;
    switch (event) {
    case 'move':
      if (side === me) board.switches = 0;
      if (!extra.some(v => v.startsWith('[from]'))) {
        mon.last = toID(what);
        if (!mon.moves.includes(mon.last)) mon.moves.push(mon.last);
      }
      break;
    case '-damage': case '-heal': case '-sethp':
      condition(mon, what, side === me);
      if (event === '-damage' && !value.startsWith('[from]')) mon.hits++;
      break;
    case 'faint': mon.hp = 0; break;
    case '-curestatus': mon.status = ''; break;
    case '-status': mon.status = what; break;
    case '-terastallize': mon.tera = what; break;
    case '-mega':
      if (value) {
        mon.item = toID(value);
        mon.removed = false;
        mon.effects.delete('unburden');
      }
      break;
    case '-ability': case '-endability':
      mon.ability = event === '-ability' ? toID(what) : '';
      mon.effects.delete('unburden');
      break;
    case '-item':
      mon.item = toID(what); mon.removed = false;
      mon.effects.delete('unburden');
      break;
    case '-enditem':
      mon.item = ''; mon.removed = true;
      // The lost item stays lost across switches. Unburden ends on exit.
      mon.effects.add('unburden');
      break;
    case '-start': case '-singleturn':
      if (what === 'typechange') mon.types = value.split('/');
      else if (event === '-start') mon.effects.add(effect(what));
      break;
    case '-end': {
      const id = effect(what);
      mon.effects.delete(id);
      if (id === 'quarkdrive' || id === 'protosynthesis') {
        // Showdown appends the stat to -start but omits it on -end.
        for (const key of mon.effects) if (key.startsWith(id)) mon.effects.delete(key);
      }
      break;
    }
    case 'detailschange': case '-formechange': form(dex, mon, what.split(',')[0]); break;
    case '-boost': case '-unboost': case '-setboost': {
      const change = Number(value) * (event === '-unboost' ? -1 : 1);
      const old = event === '-setboost' ? 0 : mon.boosts[what] ?? 0;
      mon.boosts[what] = Math.min(6, Math.max(-6, old + change));
      break;
    }
    case '-clearboost': mon.boosts = {}; break;
    case '-clearnegativeboost': case '-clearpositiveboost':
      for (const key in mon.boosts) {
        if ((mon.boosts[key] < 0) === (event === '-clearnegativeboost')) mon.boosts[key] = 0;
      }
      break;
    }
    const args = [what, value, ...extra];
    const source = args.find(s => s.startsWith('[of] '));
    const target = source ? board.active[source.slice(5, 8)] : mon;
    if (!target) continue;
    for (const arg of args) {
      if (arg.startsWith('[from] ability: ')) target.ability = toID(arg.slice(16));
      if (arg.startsWith('[from] item: ') && !target.removed) target.item = toID(arg.slice(13));
    }
  }

  board.them = [...roster].filter(([k]) => k.startsWith(foe + ':')).map(([, mon]) => mon);
  board.us = request.side.pokemon.map((p, index) => {
    const name = p.ident.slice(4);
    const mon = roster.get(me + ':' + name) ?? blank(dex, name, p.details);
    if (!p.active) reset(mon, board.turn);
    condition(mon, p.condition, true);
    mon.stats = { ...p.stats };
    mon.ability = p.ability || p.baseAbility;
    mon.item = p.item;
    mon.tera = p.terastallized ?? '';
    mon.teraType = p.teraType ?? '';
    mon.moves = [...p.moves];
    if (p.active) board.active[me + (index ? 'b' : 'a')] = mon;
    return mon;
  });
  return board;
}

export function probableMoves(board: Board, target: Mon) {
  if (board.dex.gen === 1) return firstGenMoves(target);
  const known = target.moves;
  const choices = new Map(known.map(m => [m, 1]));
  if (target.last && target.item.startsWith('choice')) return new Map([[target.last, 1]]);
  if (known.length >= 4) return choices;
  if (board.format === 'gen9ou' || board.format === 'gen9championsou') {
    for (const [move, weight] of speciesProfile(board.format, target.id)?.moves ?? []) {
      if (!choices.has(move)) choices.set(move, weight);
    }
    return choices;
  }
  const raw = pool(board, target.id);
  if (raw) {
    let possible = raw.filter(s => known.every(m => s.movepool.some(v => toID(v) === m)));
    if (!possible.length) possible = raw;
    const abilities = new Set(possible.flatMap(s => (s.abilities ?? []).map(v => toID(v))));
    if (!target.ability && abilities.size === 1) target.ability = [...abilities][0];
    // This is a prior from the format's generator, distinct from a revealed item.
    if (board.dex.gen >= 5 && board.dex.currentMod !== 'champions' &&
        !target.item && !target.removed && target.id !== 'scyther' && board.dex.species.get(target.id).nfe) {
      target.item = 'eviolite';
    }
    for (const set of possible) {
      const p = Math.min(1, (4 - known.length) / Math.max(1, set.movepool.length - known.length));
      for (const move of set.movepool) {
        const id = toID(move);
        if (!known.includes(id)) choices.set(id, (choices.get(id) ?? 0) + p / possible.length);
      }
    }
  }
  return choices;
}
