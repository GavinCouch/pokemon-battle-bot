// Fixtures for testing the website decision path across supplied-team formats.
// These short, attack-heavy sets exercise the protocol, not competitive play.
import { Dex, PRNG, Teams, TeamValidator } from '#showdown';
import { stream } from '../src/battle';

export function fixtureTeam(seed: number, format: string, side: SideID) {
  const dex = Dex.forFormat(format);
  const validator = TeamValidator.get(format);
  const table = Dex.formats.getRuleTable(Dex.formats.get(format));
  const size = Math.max(table.minTeamSize, Math.min(table.maxTeamSize, 6));
  const rng = new PRNG(stream(seed, side + '-fixture'));
  const candidates = dex.species.all().filter(s => s.exists && !s.battleOnly &&
    (format.includes('touhoumons') ? s.isNonstandard === 'CAP' || s.num < 0 :
      s.num > 0 && s.gen <= dex.gen && (!s.isNonstandard || s.isNonstandard === 'Past')) &&
    (!table.has('sametypeclause') || s.types.includes('Water')) &&
    (!table.has('samecolorclause') || s.color === 'Blue') &&
    (!table.has('sameletterclause') || s.name[0] === 'S') &&
    (!table.has('littlecup') || !s.prevo && s.evos.length) &&
    (format !== 'gen9statmons' || s.baseStats.atk > 100));
  rng.shuffle(candidates);
  const roster: PokemonSet[] = [];
  // This format requires at least one actual cross-evolution nickname.
  if (format === 'gen9crossevolution') roster.push({
    name: 'Mightyena', species: 'Eevee', ability: 'Intimidate', moves: ['Crunch', 'Bite'],
    item: '', nature: 'Hardy', evs: { hp: 4, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 },
  } as PokemonSet);
  let why = 'None of the candidates met the rules';
  for (const s of candidates) {
    if (roster.some(p => dex.species.get(p.species).baseSpecies === s.baseSpecies)) continue;
    const possible = [...dex.species.getMovePool(s.id, format.includes('nationaldex'))].map(id => dex.moves.get(id))
      .filter(m => m.exists && m.gen <= dex.gen && m.basePower >= 40 && m.basePower < 140 &&
        m.category !== 'Status' && !m.isZ && !m.isMax && !m.selfdestruct && !m.flags.charge && !m.flags.recharge);
    const score = (m: Move) => (s.types.includes(m.type) ? 50 : 0) + Math.min(m.basePower, 90) +
      (m.accuracy === true ? 100 : m.accuracy);
    possible.sort((a, b) => score(b) - score(a));
    const moves = format === 'gen9metronomebattle' ? ['Metronome'] :
      possible.filter((m, i) => !possible.slice(0, i).some(v => v.type === m.type))
        .slice(0, table.maxMoveCount).map(m => m.name);
    if (!moves.length) continue;
    const evs = table.evLimit === 510 ? { hp: 4, atk: 0, def: 0, spa: 0, spd: 0, spe: 252,
      [s.baseStats.atk > s.baseStats.spa ? 'atk' : 'spa']: 252 } : undefined;
    const set = { name: s.name, species: s.name, item: '', nature: 'Hardy', moves, evs,
      level: table.maxTotalLevel ? table.minLevel : table.defaultLevel,
      ability: dex.gen < 3 || format.includes('letsgo') ? '' : s.abilities[0] } as PokemonSet;
    const error = validator.validateSet(structuredClone(set), {});
    if (error) {
      why = error.join(' ');
      continue;
    }
    roster.push(set);
    if (roster.length < size) continue;
    const team = structuredClone(roster);
    const problems = validator.validateTeam(team);
    if (!problems) {
      const packed = Teams.pack(team);
      const again = validator.validateTeam(Teams.unpack(packed));
      if (!again) return packed;
      why = again.join(' ');
    } else why = problems.join(' ');
    roster.splice(format === 'gen9crossevolution' ? 1 : 0, 1);
  }
  throw Error('Team fixture rejected in ' + format + ' (' + roster.length + '/' + size + '). ' + why);
}
