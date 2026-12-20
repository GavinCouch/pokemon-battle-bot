import { firstGenHit } from './rby';
import type { Board, Mon } from './view';

type Move = ReturnType<Board['dex']['moves']['get']>;
export interface Hit {
  move: Move;
  damage: number; // Expected fraction of the target's full HP, conditional on hitting.
  accuracy: number;
  ko: number;
  priority: number;
  blocked: boolean;
}

export function types(mon: Mon) {
  return mon.tera && mon.tera !== 'Stellar' ? [mon.tera] : mon.types;
}

export function grounded(mon: Mon) {
  return !types(mon).includes('Flying') && mon.ability !== 'levitate' && mon.item !== 'airballoon';
}

function stage(n: number) { return n > 0 ? 1 + n / 2 : 2 / (2 - n); }

export function stat(mon: Mon, name: string, ignore = false) {
  let n = mon.stats[name] || 180;
  if (!ignore) n *= stage(mon.boosts[name] || 0);
  if (name === 'atk') {
    if (['hugepower', 'purepower'].includes(mon.ability)) n *= 2;
    if (mon.ability === 'guts' && mon.status) n *= 1.5;
    if (mon.item === 'choiceband' || mon.ability === 'gorillatactics') n *= 1.5;
  }
  if (name === 'spa' && mon.item === 'choicespecs') n *= 1.5;
  if (name === 'spd' && mon.item === 'assaultvest') n *= 1.5;
  if ((name === 'spd' || name === 'def') && mon.item === 'eviolite') n *= 1.5;
  if (name === 'def' && mon.ability === 'furcoat') n *= 2;
  if (name === 'def' && mon.ability === 'marvelscale' && mon.status) n *= 1.5;
  return n;
}

export function speed(board: Board, mon: Mon, ours: boolean) {
  let n = stat(mon, 'spe');
  if (mon.status === 'par' && mon.ability !== 'quickfeet') n *= board.dex.gen < 7 ? .25 : .5;
  if (mon.item === 'choicescarf' || (mon.status && mon.ability === 'quickfeet')) n *= 1.5;
  if (board.screens[ours ? board.me : board.foe].tailwind) n *= 2;
  if ((board.weather === 'sunnyday' && mon.ability === 'chlorophyll') ||
      (board.weather === 'raindance' && mon.ability === 'swiftswim') ||
      (board.weather === 'snowscape' && mon.ability === 'slushrush') ||
      (board.weather === 'sandstorm' && mon.ability === 'sandrush') ||
      (board.terrain === 'electricterrain' && mon.ability === 'surgesurfer') ||
      (mon.removed && mon.ability === 'unburden')) n *= 2;
  if (mon.effects.has('protosynthesisspe') || mon.effects.has('quarkdrivespe')) n *= 1.5;
  return Math.floor(n);
}

export function moveType(board: Board, m: Move, a: Mon) {
  if (m.id === 'terablast' && a.tera) return a.tera;
  if (m.id === 'ivycudgel') {
    if (a.id.includes('cornerstone')) return 'Rock';
    if (a.id.includes('hearthflame')) return 'Fire';
    if (a.id.includes('wellspring')) return 'Water';
  }
  if (m.id === 'weatherball') {
    if (board.weather === 'sunnyday') return 'Fire';
    if (board.weather === 'raindance') return 'Water';
    if (board.weather === 'sandstorm') return 'Rock';
    if (board.weather === 'snowscape') return 'Ice';
  }
  if (m.type === 'Normal') {
    if (a.ability === 'pixilate') return 'Fairy';
    if (a.ability === 'galvanize') return 'Electric';
    if (a.ability === 'aerilate') return 'Flying';
    if (a.ability === 'refrigerate') return 'Ice';
  }
  return m.type;
}

function power(board: Board, m: Move, a: Mon, d: Mon, ours: boolean) {
  const p = m.basePower;
  switch (m.id) {
  case 'acrobatics': return a.item ? p : 2 * p;
  case 'knockoff': return d.item || (!d.removed && ours) ? 1.5 * p : p;
  case 'facade': return a.status ? 2 * p : p;
  case 'venoshock': return ['psn', 'tox'].includes(d.status) ? p * 2 : p;
  case 'brine': return d.hp <= .5 ? p * 2 : p;
  case 'hex': case 'infernalparade': return d.status ? p * 2 : p;
  case 'lashout': return p;
  case 'storedpower': case 'powertrip':
    return 20 * (1 + Object.values(a.boosts).reduce((s, n) => s + Math.max(n, 0), 0));
  case 'waterspout': case 'eruption': case 'dragonenergy': return Math.max(1, p * a.hp);
  case 'hardpress': case 'wringout': return Math.max(1, 100 * d.hp);
  case 'gyroball': return Math.min(150, 1 + 25 * speed(board, d, !ours) / Math.max(speed(board, a, ours), 1));
  case 'electroball': {
    const n = speed(board, a, ours) / Math.max(speed(board, d, !ours), 1);
    return n >= 4 ? 150 : n >= 3 ? 120 : n >= 2 ? 80 : n >= 1 ? 60 : 40;
  }
  case 'lowkick': case 'grassknot': {
    const kg = board.dex.species.get(d.id).weightkg;
    return kg >= 200 ? 120 : kg >= 100 ? 100 : kg >= 50 ? 80 : kg >= 25 ? 60 : kg >= 10 ? 40 : 20;
  }
  case 'heavyslam': case 'heatcrash': {
    const ratio = board.dex.species.get(a.id).weightkg / Math.max(.1, board.dex.species.get(d.id).weightkg);
    return ratio >= 5 ? 120 : ratio >= 4 ? 100 : ratio >= 3 ? 80 : ratio >= 2 ? 60 : 40;
  }
  case 'ragefist': return Math.min(350, 50 + a.hits * 50);
  case 'lastrespects': return 50 + (ours ? board.us : board.them).filter(mon => !mon.hp).length * 50;
  case 'weatherball': return board.weather ? 100 : 50;
  case 'flail': case 'reversal':
    return a.hp < .05 ? 200 : a.hp < .1 ? 150 : a.hp < .2 ? 100 : a.hp < .35 ? 80 : a.hp < .7 ? 40 : 20;
  case 'boltbeak': case 'fishiousrend': return speed(board, a, ours) > speed(board, d, !ours) ? p * 2 : p;
  default: return p;
  }
}

const absorbers: Record<string, string[]> = {
  Water: ['dryskin', 'stormdrain', 'waterabsorb'],
  Grass: ['sapsipper'], Fire: ['flashfire', 'wellbakedbody'],
  Electric: ['voltabsorb', 'motordrive', 'lightningrod'], Ground: ['eartheater', 'levitate'],
};

export function hit(board: Board, a: Mon, d: Mon, id: string, ours: boolean, burst = ''): Hit {
  const base = board.dex.moves.get(id);
  const boost = burst === 'dynamax' ? base.maxMove : burst === 'zmove' ? base.zMove : undefined;
  const m = boost?.basePower && base.category !== 'Status' ? {
    ...base, basePower: boost.basePower, accuracy: true, priority: 0, multihit: undefined,
    recoil: undefined, selfSwitch: undefined, secondaries: [], self: undefined, flags: {},
  } as Move : base;
  const type = moveType(board, m, a);
  const def = types(d);
  const ability = m.ignoreAbility || ['moldbreaker', 'teravolt', 'turboblaze'].includes(a.ability) ? '' : d.ability;
  let priority = m.priority || 0;
  if (m.id === 'grassyglide' && board.terrain === 'grassyterrain' && grounded(a)) priority++;
  if (m.type === 'Flying' && a.hp === 1 && a.ability === 'galewings') priority++;
  if (m.category === 'Status' && a.ability === 'prankster') priority++;
  const zero = { move: m, damage: 0, accuracy: 0, ko: 0, priority, blocked: true };
  const targetsFoe = !['self', 'allySide', 'all', 'allies'].includes(m.target);
  if (priority > 0 && targetsFoe && (['armortail', 'dazzling', 'queenlymajesty'].includes(ability) ||
    (board.terrain === 'psychicterrain' && grounded(d)) ||
    (a.ability === 'prankster' && m.category === 'Status' && def.includes('Dark')))) return zero;
  if (d.removed && id === 'poltergeist') return zero;
  if (m.flags.powder && ((board.dex.gen >= 6 && def.includes('Grass')) || d.item === 'safetygoggles' || ability === 'overcoat')) return zero;
  if (m.flags.sound && ability === 'soundproof' && targetsFoe) return zero;
  if (m.flags.bullet && ability === 'bulletproof') return zero;
  if (m.flags.wind && ability === 'windrider') return zero;
  if (m.id === 'fakeout' || m.id === 'firstimpression') {
    if (a.last || board.turn > a.entered + 1) return zero;
  }
  let accuracy = typeof m.accuracy === 'number' ? m.accuracy / 100 : 1;
  if (a.ability === 'compoundeyes') accuracy *= 1.3;
  if (a.item === 'widelens') accuracy *= 1.1;
  if (m.accuracy !== true) accuracy *= stage((a.boosts.accuracy || 0) - (d.boosts.evasion || 0));
  if (a.ability === 'noguard' || ability === 'noguard' ||
      (['thunder', 'hurricane'].includes(id) && board.weather === 'raindance') ||
      (m.id === 'blizzard' && board.weather === 'snowscape')) accuracy = 1;
  accuracy = Math.min(1, accuracy);
  if (board.dex.gen === 1 && m.accuracy !== true) accuracy = Math.floor(accuracy * 255) / 256;
  if (m.category === 'Status') {
    if (targetsFoe && m.flags.reflectable && ['magicbounce', 'goodasgold'].includes(ability)) return zero;
    return { ...zero, accuracy, blocked: false };
  }
  if (!board.dex.getImmunity(type, def) &&
    !(m.ignoreImmunity === true || (a.ability === 'scrappy' && ['Fighting', 'Normal'].includes(type)) ||
      (type === 'Ground' && m.id === 'thousandarrows'))) return zero;
  if (type === 'Ground' && id !== 'thousandarrows' && d.item === 'airballoon') return zero;
  if (absorbers[type]?.includes(ability) && id !== 'thousandarrows') return zero;
  if (board.dex.gen === 1) return firstGenHit(board, a, d, m, accuracy, priority);
  let effectiveness = 2 ** board.dex.getEffectiveness(type, def);
  if (id === 'freezedry' && def.includes('Water')) effectiveness *= 4;
  if (id === 'flyingpress') effectiveness *= 2 ** board.dex.getEffectiveness('Flying', def);
  if (type === 'Stellar') effectiveness = d.tera ? 2 : 1;
  if (effectiveness <= 1 && ability === 'wonderguard') return zero;

  let bp = m !== base ? m.basePower : power(board, m, a, d, ours);
  if (a.ability === 'technician' && bp <= 60) bp *= 1.5;
  if (a.ability === 'sharpness' && m.flags.slicing) bp *= 1.5;
  if (a.ability === 'strongjaw' && m.flags.bite) bp *= 1.5;
  if (a.ability === 'toughclaws' && m.flags.contact) bp *= 1.3;
  if (a.ability === 'sheerforce' && m.secondaries) bp *= 1.3;
  if (a.ability === 'ironfist' && m.flags.punch) bp *= 1.2;
  if (a.ability === 'punkrock' && m.flags.sound) bp *= 1.3;
  if (m.type === 'Normal' && type !== m.type && m.id !== 'terablast') bp *= 1.2;
  if (m.id === 'solarbeam' && board.weather !== 'sunnyday' && a.item !== 'powerherb') bp *= .47;
  const physical = m.id === 'terablast' && a.tera ? stat(a, 'atk') > stat(a, 'spa') : m.category === 'Physical';
  const defKey = physical || m.overrideDefensiveStat === 'def' ? 'def' : 'spd';
  let attack = stat(a, physical ? 'atk' : 'spa', ability === 'unaware');
  if (m.id === 'bodypress') attack = stat(a, 'def', ability === 'unaware');
  if (m.id === 'foulplay') attack = stat(d, 'atk');
  let defense = stat(d, defKey, a.ability === 'unaware' || !!m.ignoreDefensive);
  if (defKey === 'def' && board.weather === 'snowscape' && def.includes('Ice')) defense *= 1.5;
  if (defKey === 'spd' && board.weather === 'sandstorm' && def.includes('Rock')) defense *= 1.5;
  let mult = .925 * effectiveness;
  const original = a.types.includes(type);
  mult *= 1 + (original ? .5 : 0) + (a.tera === type ? .5 : 0);
  if (a.ability === 'adaptability' && types(a).includes(type)) mult *= 4 / 3;
  if (physical && a.status === 'brn' && id !== 'facade' && a.ability !== 'guts') mult *= .5;
  if (a.item === 'lifeorb') mult *= 1.3;
  if (a.item === 'lightball' && a.id.startsWith('pikachu')) mult *= 2;
  if (a.item === 'magnet' && type === 'Electric') mult *= 1.2;
  if (a.ability === 'transistor' && type === 'Electric') mult *= 1.3;
  if (a.ability === 'dragonsmaw' && type === 'Dragon') mult *= 1.5;
  if (a.ability === 'supremeoverlord') {
    mult *= 1 + .1 * (ours ? board.us : board.them).filter(v => !v.hp).length;
  }
  if (a.ability === 'swordofruin' && physical || a.ability === 'beadsofruin' && !physical) mult *= 4 / 3;
  if (ability === 'tabletsofruin' && physical || ability === 'vesselofruin' && !physical) mult *= .75;
  if (ability === 'icescales' && !physical) mult *= .5;
  if (a.effects.has('protosynthesis' + (physical ? 'atk' : 'spa')) ||
      a.effects.has('quarkdrive' + (physical ? 'atk' : 'spa'))) mult *= 1.3;
  if (a.hp <= 1 / 3 && ({ Fire: 'blaze', Water: 'torrent', Grass: 'overgrow', Bug: 'swarm' } as
      Record<string, string>)[type] === a.ability) mult *= 1.5;
  if (a.item === 'expertbelt' && effectiveness > 1) mult *= 1.2;
  if (a.ability === 'tintedlens' && effectiveness < 1) mult *= 2;
  if (['multiscale', 'shadowshield'].includes(ability) && d.hp === 1) mult *= .5;
  if (['solidrock', 'filter', 'prismarmor'].includes(ability) && effectiveness > 1) mult *= .75;
  if (ability === 'thickfat' && ['Ice', 'Fire'].includes(type)) mult *= .5;
  if (ability === 'purifyingsalt' && type === 'Ghost') mult *= .5;
  if (ability === 'fluffy' && m.flags.contact) mult *= .5;
  if (ability === 'waterbubble' && type === 'Fire') mult *= .5;
  if (a.ability === 'waterbubble' && type === 'Water') mult *= 2;
  if (board.weather === 'sunnyday' || board.weather === 'raindance') {
    if (type === 'Fire') mult *= board.weather === 'sunnyday' ? 1.5 : .5;
    if (type === 'Water' && m.id !== 'hydrosteam') mult *= board.weather === 'raindance' ? 1.5 : .5;
  }
  if (board.terrain === type.toLowerCase() + 'terrain' && grounded(a)) mult *= 1.3;
  if (board.terrain === 'grassyterrain' && grounded(d) && m.id === 'earthquake') mult *= .5;
  const screens = board.screens[ours ? board.foe : board.me];
  if ((screens.auroraveil || screens[physical ? 'reflect' : 'lightscreen']) && a.ability !== 'infiltrator' &&
      !m.willCrit && !['psychicfangs', 'brickbreak', 'ragingbull'].includes(id)) mult *= board.format.includes('doubles') ? 2 / 3 : .5;
  if (m.willCrit) mult *= 1.5;
  const hits = Array.isArray(m.multihit) ?
    a.ability === 'skilllink' ? m.multihit[1] : a.item === 'loadeddice' ? 4.5 : 3.1 : m.multihit ?? 1;
  let damage = bp ? ((2 * a.level / 5 + 2) * bp * attack / defense / 50 + 2) * mult * hits / d.max : 0;
  if (m.damage) damage = (m.damage === 'level' ? a.level : m.damage) / d.max;
  if (['naturesmadness', 'superfang', 'ruination'].includes(id)) damage = d.hp / 2;
  if (m.id === 'endeavor') damage = Math.max(0, d.hp - a.hp * a.max / d.max);
  if (m.id === 'finalgambit') damage = a.hp * a.max / d.max;
  if (m.id === 'populationbomb' && a.ability !== 'skilllink') damage *= a.item === 'widelens' ? .97 : .68;
  if (m.id === 'tripleaxel') damage *= 1.8;
  if (ability === 'disguise' && !d.id.endsWith('busted')) damage = hits > 1 ? damage * .65 : .125;
  const sash = (d.item === 'focussash' || (board.dex.gen >= 5 && ability === 'sturdy')) && d.hp === 1 && hits === 1;
  const ko = sash || !damage || d.effects.has('substitute') && hits === 1 && !m.flags.sound && a.ability !== 'infiltrator' ? 0 : Math.max(0, Math.min(1, .5 + (damage - d.hp) / (.165 * damage)));
  return { move: m, damage, accuracy, ko: ko * accuracy, priority, blocked: false };
}
