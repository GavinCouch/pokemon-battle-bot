//! A spectator model of high-rated decisions. Both the offline label writer
//! and live search use this exact prefix reader. No private request, choice,
//! result, player identifier or seed enters the model.
use pikapro::data::{MoveCategory, MoveId, SpeciesId, Type, TypeSet, gen9::DEX};

pub const ROW: usize = 88;
pub const CONTEXT: usize = 48;
pub const WIDTH: usize = ROW * 12 + CONTEXT;
pub type Input = [f32; WIDTH];

fn side(x: &str) -> Option<usize> {
    match x.split(':').next()? {
        "p1a" | "p1" => Some(0),
        "p2a" | "p2" => Some(1),
        _ => None,
    }
}

fn species(value: &str) -> Option<SpeciesId> {
    let id = DEX.species_by_name(value.split(',').next()?.trim_end_matches("-*"))?;
    (!matches!(
        DEX.species(DEX.species(id).base_species).name,
        "Zorua" | "Zoroark" | "Ditto"
    ))
    .then_some(id)
}
fn base(id: SpeciesId) -> SpeciesId {
    DEX.species(id).base_species
}
fn mv_slot(m: MoveId) -> usize {
    m.index() + 1
}
fn flag(v: bool) -> f32 {
    u8::from(v) as f32
}

const STATUS: [&str; 6] = ["brn", "par", "frz", "tox", "psn", "slp"];
const ITEMS: [&str; 11] = [
    "Heavy-Duty Boots",
    "Leftovers",
    "Choice Scarf",
    "Choice Specs",
    "Choice Band",
    "Life Orb",
    "Air Balloon",
    "Booster Energy",
    "Rocky Helmet",
    "Focus Sash",
    "Assault Vest",
];
const SIDE: [&str; 8] = [
    "Stealth Rock",
    "Spikes",
    "Toxic Spikes",
    "Sticky Web",
    "Reflect",
    "Light Screen",
    "Aurora Veil",
    "Tailwind",
];
const WEATHER: [&str; 4] = ["RainDance", "SunnyDay", "Sandstorm", "Snow"];
const FIELD: [&str; 5] = [
    "Trick Room",
    "Electric Terrain",
    "Psychic Terrain",
    "Grassy Terrain",
    "Misty Terrain",
];
const BOOST: [&str; 7] = ["atk", "def", "spa", "spd", "spe", "accuracy", "evasion"];
const EFFECT: [&str; 7] = [
    "Substitute",
    "Taunt",
    "Encore",
    "Disable",
    "Leech Seed",
    "Salt Cure",
    "confusion",
];

#[derive(Default, Clone, Copy)]
struct Mon {
    id: SpeciesId,
    hp: f32,
    appeared: bool,
    status: Option<usize>,
    item: Option<usize>,
    removed: bool,
    tera: Option<Type>,
    moves: [Option<MoveId>; 4],
    last: Option<MoveId>,
    uses: u16,
}

impl Mon {
    fn health(&mut self, x: &str) -> Option<()> {
        let mut parts = x.split_whitespace();
        let hp = parts.next()?;
        self.hp = if hp == "0" {
            0.
        } else {
            let (a, b) = hp.split_once('/')?;
            let (a, b) = (a.parse::<u16>().ok()?, b.parse::<u16>().ok()?);
            if b == 0 || a > b {
                return None;
            }
            // A live player may see exact HP on its own side. Project it
            // to the same public precision as a spectator before encoding.
            if a == b {
                1.
            } else {
                (100 * u32::from(a)).div_ceil(u32::from(b)).min(99) as f32 / 100.
            }
        };
        self.status = parts
            .next()
            .and_then(|x| STATUS.iter().position(|&s| s == x));
        Some(())
    }
    fn ty(&self) -> TypeSet {
        self.tera
            .filter(|&t| t != Type::Stellar)
            .map(TypeSet::mono)
            .unwrap_or(DEX.species(self.id).types)
    }
    fn hit(&self, t: Type) -> f32 {
        t.against_set(self.ty()).apply(4) as f32 / 4.
    }
    fn stab(&self, target: &Self) -> f32 {
        let types = DEX.species(self.id).types;
        [Some(types.primary), types.secondary, self.tera]
            .into_iter()
            .flatten()
            .map(|ty| target.hit(ty))
            .fold(0., f32::max)
    }
    fn revealed(&self, target: &Self) -> f32 {
        self.moves
            .iter()
            .flatten()
            .map(|&v| DEX.move_(v))
            .filter(|m| m.category != MoveCategory::Status)
            .map(|m| target.hit(m.ty))
            .fold(0., f32::max)
    }
    fn reveal(&mut self, id: MoveId) {
        self.uses = if self.last == Some(id) {
            self.uses.saturating_add(1)
        } else {
            1
        };
        self.last = Some(id);
        if !self.moves.contains(&Some(id))
            && let Some(slot) = self.moves.iter_mut().find(|m| m.is_none())
        {
            *slot = Some(id);
        }
    }
}

#[derive(Default, Clone)]
struct Team {
    members: Vec<Mon>,
    // Transient public aliases let bench events follow their original
    // recipients across swaps. They are never encoded or written to disk.
    aliases: [Option<Box<str>>; 6],
    boosts: [i8; 7],
    effects: [bool; 7],
    conditions: [u8; 8],
    age: u16,
    pending: bool,
    switches: u16,
    stays: u16,
    doubled: u16,
    last_switch: bool,
    used: bool,
}
impl Team {
    fn slot(&self, id: SpeciesId) -> Option<usize> {
        self.members.iter().position(|m| base(m.id) == base(id))
    }
    fn revive(&mut self, who: &str, hp: &str) -> Option<()> {
        let (side, alias) = who.split_once(": ")?;
        if !matches!(side, "p1" | "p2") || alias.is_empty() {
            return None;
        }
        // A nickname need not be its holder's species and may be shared.
        // An unknown alias could be the same target, so fail closed.
        let mut found = None;
        for (i, member) in self.members.iter().enumerate().skip(1) {
            if member.hp == 0. && self.aliases[i].as_deref()? == alias {
                if found.is_some() {
                    return None;
                }
                found = Some(i);
            }
        }
        let recipient = &mut self.members[found?];
        recipient.health(hp)?;
        (recipient.hp > 0.).then_some(())
    }
    fn alive(&self) -> usize {
        self.members.iter().filter(|m| m.hp > 0.).count()
    }
    fn encode(&self, enemy: &Team, rows: &mut [f32], globals: &mut [f32]) {
        let foe = &enemy.members[0];
        for (i, m) in self.members.iter().enumerate() {
            let x = &mut rows[i * ROW..(i + 1) * ROW];
            let d = DEX.species(m.id);
            x[0] = (m.id.index() + 1) as f32;
            for j in 0..4 {
                x[1 + j] = m.moves[j].map_or(0, mv_slot) as f32;
            }
            x[5] = m.last.map_or(0, mv_slot) as f32;
            x[6] = m.hp;
            x[7] = flag(m.hp > 0.);
            x[8] = flag(i == 0);
            x[9] = flag(m.appeared);
            x[10] = flag(m.tera.is_some());
            for (j, s) in d.base_stats.0.into_iter().enumerate() {
                x[11 + j] = s as f32 / 150.;
            }
            for (j, &t) in Type::ALL.iter().take(18).enumerate() {
                x[17 + j] = flag(m.ty().contains(t));
            }
            if let Some(j) = m.status {
                x[35 + j] = 1.;
            }
            if let Some(j) = m.item {
                x[41 + j] = 1.;
            }
            x[52] = flag(m.removed);
            x[53] = m.stab(foe) / 2.;
            x[54] = foe.stab(m) / 2.;
            x[55] = m.revealed(foe) / 2.;
            x[56] = foe.revealed(m) / 2.;
            let speed = DEX.species(foe.id).base_stats.0[5];
            x[57] = flag(d.base_stats.0[5] > speed);
            x[58] = flag(d.base_stats.0[5] == speed);
            x[59] = m.hit(Type::Rock) * f32::from(self.conditions[0]) / 4.;
            x[60] = flag(!m.ty().contains(Type::Flying)) * f32::from(self.conditions[1]) / 3.;
            x[61] = m.uses.min(4) as f32 / 4.;
            x[62] = m.moves.iter().flatten().count() as f32 / 4.;
            x[63] = flag(m.hp == 1.);
            // Public matchup coverage against all remaining opponents,
            // including which reserves are scarce checks to a late threat.
            for f in enemy.members.iter().filter(|m| m.hp > 0.) {
                x[64] += flag(m.stab(f) >= 2.) / 6.;
                x[65] += flag(f.stab(m) >= 2.) / 6.;
                x[66] += flag(f.stab(m) < 1.) / 6.;
                x[67] += flag(m.stab(f) >= 2. && f.stab(m) < 1.) / 6.;
                x[68] += flag(DEX.species(f.id).base_stats.0[5] < d.base_stats.0[5]) / 6.;
            }
            if i == 0 {
                for j in 0..7 {
                    x[69 + j] = self.boosts[j] as f32 / 3.;
                    x[76 + j] = flag(self.effects[j]);
                }
                x[83] = self.age.min(5) as f32 / 5.;
                x[84] = flag(self.age == 1);
                x[85] = flag(self.pending);
            }
            x[86] = flag(m.hp <= 0.25);
            x[87] = flag(m.hp <= 0.5);
        }
        for i in 0..8 {
            globals[i] = self.conditions[i] as f32;
        }
        globals[8] = self.alive() as f32 / 6.;
        globals[9] = self.members.iter().map(|m| m.hp).sum::<f32>() / 6.;
        globals[10] = flag(self.used);
        globals[11] = (self.switches as f32 + 2.) / (self.switches as f32 + self.stays as f32 + 8.);
        globals[12] = flag(self.last_switch);
        globals[13] = self.doubled.min(3) as f32 / 3.;
        globals[14] = flag(self.alive() == 1);
        globals[15] = flag(self.alive() <= 2);
    }
}

#[derive(Default, Clone)]
pub struct Position {
    teams: [Team; 2],
    weather: Option<usize>,
    field: [bool; 5],
    turn: u16,
    open: bool,
    before_move: bool,
    switched: [bool; 2],
    acted: [bool; 2],
    broken: bool,
}

impl Position {
    pub fn observe(&mut self, event: &str) {
        if !event.is_empty() && !self.broken && self.ingest(event).is_none() {
            self.broken = true;
        }
    }
    fn ingest(&mut self, event: &str) -> Option<()> {
        let mut f = event.split('|').skip(1);
        let tag = f.next()?;
        let who = f.next().unwrap_or("");
        let arg = f.next().unwrap_or("");
        let val = f.next().unwrap_or("");
        let effect = arg.strip_prefix("move: ").unwrap_or(arg);
        match tag {
            "turn" => {
                let n = who.parse::<u16>().ok()?;
                if self.turn.checked_add(1)? != n {
                    return None;
                }
                for (i, t) in self.teams.iter_mut().enumerate() {
                    t.age = t.age.saturating_add(1);
                    if self.switched[i] {
                        t.switches += 1;
                        t.doubled += u16::from(self.switched[1 - i]);
                    } else if self.acted[i] {
                        t.stays += 1;
                    }
                    t.last_switch = self.switched[i];
                }
                self.acted = [false; 2];
                self.switched = [false; 2];
                self.turn = n;
                self.open = true;
                self.before_move = true;
                return Some(());
            }
            "-weather" => {
                self.weather = WEATHER.iter().position(|&s| s == who);
                return Some(());
            }
            "-fieldstart" | "-fieldend" => {
                if let Some(i) = FIELD
                    .iter()
                    .position(|&s| s == who.trim_start_matches("move: "))
                {
                    self.field[i] = tag == "-fieldstart";
                }
                return Some(());
            }
            "-swapsideconditions" => {
                let [a, b] = &mut self.teams;
                std::mem::swap(&mut a.conditions, &mut b.conditions);
                return Some(());
            }
            "-clearallboost" => {
                for t in &mut self.teams {
                    t.boosts = [0; 7]
                }
                return Some(());
            }
            "upkeep" => {
                self.open = false;
                self.before_move = false;
                return Some(());
            }
            _ => {}
        }
        let Some(k) = side(who) else { return Some(()) };
        let team = &mut self.teams[k];
        match tag {
            "poke" => {
                let id = species(arg)?;
                if team.members.len() >= 6 || team.slot(id).is_some() {
                    return None;
                }
                team.members.push(Mon {
                    id,
                    hp: 1.,
                    ..Mon::default()
                });
                return Some(());
            }
            "replace" | "-transform" | "-revive" => return None,
            "-heal"
                if event
                    .split('|')
                    .skip(4)
                    .any(|s| s == "[from] move: Revival Blessing") =>
            {
                return team.revive(who, arg);
            }
            // A raw singles message with no active letter names a reserve.
            // Scrubbed training records use a bare side, without a colon.
            "-heal" if who.starts_with("p1:") || who.starts_with("p2:") => return None,
            "switch" | "drag" => {
                self.open = false;
                if tag == "switch"
                    && self.before_move
                    && !self.acted[k]
                    && !event.contains("|[from]")
                {
                    self.switched[k] = true;
                }
                self.acted[k] = true;
                let id = species(arg)?;
                let slot = team.slot(id)?;
                team.members.swap(0, slot);
                team.aliases.swap(0, slot);
                team.aliases[0] = who.split_once(": ").map(|(_, name)| name.into());
                team.age = 0;
                team.boosts = [0; 7];
                team.effects = [false; 7];
                team.pending = false;
                let mon = &mut team.members[0];
                mon.id = id;
                mon.appeared = true;
                mon.last = None;
                mon.uses = 0;
                mon.health(val)?;
                return Some(());
            }
            _ => {}
        }
        let Some(mon) = team.members.first_mut() else {
            return Some(());
        };
        match tag {
            "faint" => {
                self.open = false;
                self.before_move = false;
                mon.hp = 0.;
            }
            "move" | "cant" | "indirect" => {
                self.open = false;
                self.before_move = false;
                self.acted[k] = true;
                team.pending = false;
                if tag == "move"
                    && !event.contains("|[from]")
                    && let Some(id) = DEX.move_by_name(arg)
                    && !matches!(DEX.move_(id).name, "Struggle" | "Recharge")
                {
                    mon.reveal(id);
                }
            }
            "-prepare" | "-mustrecharge" => team.pending = true,
            "-damage" | "-heal" | "-sethp" => {
                mon.health(arg)?;
                if !event.contains("|[of]") {
                    let item = event
                        .split('|')
                        .find_map(|s| s.strip_prefix("[from] item: "));
                    if matches!(item, Some("Leftovers" | "Life Orb")) {
                        mon.item = ITEMS.iter().position(|&s| Some(s) == item);
                        mon.removed = false;
                    }
                }
            }
            "-item" => {
                mon.item = ITEMS.iter().position(|&s| s == arg);
                mon.removed = false;
            }
            "-enditem" => {
                mon.item = None;
                mon.removed = true;
            }
            "-status" => mon.status = STATUS.iter().position(|&s| s == arg),
            "-curestatus" => mon.status = None,
            "-terastallize" => {
                team.used = true;
                mon.tera = Some(Type::from_name(arg)?);
                self.open = false;
            }
            "-start" | "-end" => {
                if let Some(i) = EFFECT.iter().position(|&s| s == effect) {
                    team.effects[i] = tag == "-start";
                }
            }
            "-sidestart" | "-sideend" => {
                if let Some(i) = SIDE.iter().position(|&s| s == effect) {
                    team.conditions[i] = if tag == "-sideend" {
                        0
                    } else {
                        (team.conditions[i] + 1).min([1, 3, 2, 1, 1, 1, 1, 1][i])
                    }
                }
            }
            "-boost" | "-unboost" | "-setboost" => {
                if let Some(i) = BOOST.iter().position(|&s| s == arg) {
                    let n = val.parse::<i8>().ok()?.clamp(-6, 6);
                    let q = &mut team.boosts[i];
                    *q = match tag {
                        "-boost" => *q + n,
                        "-unboost" => *q - n,
                        _ => n,
                    }
                    .clamp(-6, 6)
                }
            }
            "-clearboost" => team.boosts = [0; 7],
            "-clearnegativeboost" => team.boosts = team.boosts.map(|x| x.max(0)),
            "-clearpositiveboost" => team.boosts = team.boosts.map(|x| x.min(0)),
            _ => {}
        }
        Some(())
    }
    pub fn input(&self, k: usize) -> Option<Input> {
        if !self.open
            || self.broken
            || self.turn == 0
            || k > 1
            || !self
                .teams
                .iter()
                .all(|t| t.members.len() == 6 && t.members[0].appeared && t.members[0].hp > 0.)
        {
            return None;
        }
        let mut out = [0.; WIDTH];
        let (members, g) = out.split_at_mut(12 * ROW);
        for j in 0..2 {
            self.teams[k ^ j].encode(
                &self.teams[k ^ j ^ 1],
                &mut members[j * 6 * ROW..],
                &mut g[j * 16..],
            );
        }
        if let Some(i) = self.weather {
            g[32 + i] = 1.;
        }
        for i in 0..5 {
            g[36 + i] = flag(self.field[i]);
        }
        g[41] = self.turn.min(80) as f32 / 80.;
        g[42] = flag(self.turn == 1);
        g[43] = g[8] - g[24];
        g[44] = g[9] - g[25];
        g[45] = g[10] - g[26];
        g[46] = g[11] - g[27];
        g[47] = members[6] - members[ROW * 6 + 6];
        Some(out)
    }
}

/// Only earlier resolved turns can supply a label. Zero is reserved for missing
/// move or destination. A move and a switch cannot be the same decision.
#[derive(Debug, PartialEq, Clone, Copy)]
pub struct Label {
    pub kind: usize,
    pub mv: usize,
    pub target: usize,
    pub family: usize,
}

impl Position {
    /// Do not treat a forced replacement, Eject Button, phazing, mid-turn
    /// pivot, move called by another move, or loss of a turn as a choice.
    pub fn label(&self, k: usize, events: &[String]) -> Option<Label> {
        if k > 1 || !self.open || self.broken {
            return None;
        }
        let team = &self.teams[k];
        let mon = team.members.first()?;
        if team.pending
            || team.effects[2]
            || mon.last.is_some_and(|m| {
                matches!(
                    DEX.move_(m).name,
                    "Outrage" | "Thrash" | "Petal Dance" | "Uproar" | "Rollout" | "Ice Ball"
                )
            })
        {
            return None;
        }
        let mut early = true;
        let mut tera = false;
        for event in events {
            let mut f = event.split('|').skip(1);
            let tag = f.next()?;
            if matches!(tag, "turn" | "upkeep" | "win" | "tie") {
                break;
            }
            let actor = side(f.next().unwrap_or(""));
            let arg = f.next().unwrap_or("");
            if actor == Some(k) {
                match tag {
                    // A faster Encore can change the displayed move after
                    // both players commit. Its first turn is ambiguous too.
                    "-start" if arg.trim_start_matches("move: ") == "Encore" => return None,
                    "faint" | "drag" | "replace" | "cant" | "indirect" | "-prepare"
                    | "-mustrecharge" => return None,
                    "-terastallize" => {
                        if team.used || tera {
                            return None;
                        }
                        tera = true;
                    }
                    "switch" => {
                        if !early || tera || event.contains("|[from]") {
                            return None;
                        }
                        let target = team.slot(species(arg)?)?;
                        if target == 0 || team.members[target].hp <= 0. {
                            return None;
                        }
                        return Some(Label {
                            kind: 2,
                            mv: 0,
                            target,
                            family: 0,
                        });
                    }
                    "move" => {
                        if event.contains("|[from]") {
                            return None;
                        }
                        let id = DEX.move_by_name(arg)?;
                        if matches!(DEX.move_(id).name, "Struggle" | "Recharge" | "Sleep Talk")
                            || (mon.last.is_some() && matches!(mon.item, Some(2..=4)))
                        {
                            return None;
                        }
                        return Some(Label {
                            kind: usize::from(tera),
                            mv: mv_slot(id),
                            target: 0,
                            family: crate::features::move_class(id),
                        });
                    }
                    _ => {}
                }
            }
            if matches!(
                tag,
                "move"
                    | "indirect"
                    | "cant"
                    | "drag"
                    | "faint"
                    | "-terastallize"
                    | "-prepare"
                    | "-mustrecharge"
            ) {
                early = false;
            }
        }
        None
    }
}

mod inference;
pub use inference::{Advice, Expert, Styles, move_qualities, vocabulary};

#[cfg(test)]
mod tests {
    use super::*;
    const ROSTER: [&str; 6] = [
        "Garchomp",
        "Kingambit",
        "Dragonite",
        "Slowking",
        "Gholdengo",
        "Torkoal",
    ];

    fn start() -> Position {
        let mut p = Position::default();
        for k in ["p1", "p2"] {
            for s in ROSTER {
                p.observe(&format!("|poke|{k}|{s}, M|"));
            }
            p.observe(&format!("|switch|{k}a: Nick|Garchomp, M|100/100"));
        }
        p.observe("|turn|1");
        p
    }
    fn labels(p: &Position, events: &[&str]) -> Option<Label> {
        p.label(0, &events.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    fn revival(side: &str, first: &str, second: &str) -> Position {
        let mut p = Position::default();
        for seat in ["p1", "p2"] {
            for name in [
                "Garchomp",
                "Kingambit",
                "Pawmot",
                "Slowking",
                "Gholdengo",
                "Torkoal",
            ] {
                p.observe(&format!("|poke|{seat}|{name}, M|"));
            }
        }
        let other = if side == "p1" { "p2" } else { "p1" };
        p.observe(&format!("|switch|{other}a: Rival|Garchomp, M|100/100"));
        // Both benched members have fainted. A nickname may even be
        // the name of a different species on the same roster.
        for (label, species) in [(first, "Garchomp"), (second, "Kingambit")] {
            p.observe(&format!("|switch|{side}a: {label}|{species}, M|100/100"));
            p.observe(&format!("|faint|{side}a: {label}"));
        }
        p.observe(&format!("|switch|{side}a: Medic|Pawmot, M|73/100 par"));
        p.observe("|turn|1");
        p.observe(&format!(
            "|move|{side}a: Medic|Revival Blessing|{side}a: Medic"
        ));
        p
    }

    #[test]
    fn revival_updates_the_fainted_bench_target_on_either_side() {
        for (k, side) in ["p1", "p2"].into_iter().enumerate() {
            let mut previous = None;
            for (first, second, amount) in [
                ("Kingambit", "Garchomp", "50/100"),
                ("One", "Two", "138/277"),
            ] {
                let mut p = revival(side, first, second);
                p.observe(&format!(
                    "|-heal|{side}: {first}|{amount}|[from] move: Revival Blessing"
                ));
                p.observe("|turn|2");
                let row = p.input(k).unwrap();
                let team = &p.teams[k];
                let slot = |name| team.slot(species(name).unwrap()).unwrap();
                assert_eq!(team.alive(), 5);
                assert_eq!(row[6], 0.73);
                assert_eq!(row[36], 1.);
                assert_eq!(row[ROW * slot("Garchomp") + 6], 0.5);
                assert_eq!(row[ROW * slot("Kingambit") + 6], 0.);
                let rival = p.input(1 - k).unwrap();
                assert_eq!(&row[..6 * ROW], &rival[6 * ROW..12 * ROW]);
                if let Some(prior) = previous {
                    assert_eq!(prior, row);
                }
                previous = Some(row);
            }
        }
    }

    #[test]
    fn ambiguous_revivals_cannot_corrupt_the_active_member() {
        for (second, marker) in [
            ("Same", "p1: Same|50/100"),
            ("Two", "p1: Missing|50/100"),
            ("Two", "p1: Medic|50/100"),
            ("Two", "p1|50/100"),
            ("Two", "p1: Same|0 fnt"),
            ("Two", "p1a: Medic|50/100"),
        ] {
            let mut p = revival("p1", "Same", second);
            p.observe(&format!("|-heal|{marker}|[from] move: Revival Blessing"));
            p.observe("|turn|2");
            assert!(p.input(0).is_none(), "{marker}");
            assert!(p.input(1).is_none());
            assert_eq!(p.teams[0].members[0].hp, 0.73);
        }
    }

    #[test]
    fn revival_is_distinct_from_an_active_heal() {
        let mut p = start();
        p.observe("|-damage|p1a: Nick|22/100");
        p.observe("|-heal|p1a: Nick|28/100|[from] item: Leftovers");
        assert_eq!(p.input(0).unwrap()[6], 0.28);
        p.observe("|-heal|p1|34/100|[from] item: Leftovers");
        assert_eq!(p.input(0).unwrap()[6], 0.34);
    }

    #[test]
    fn only_an_earlier_successful_encore_can_override_the_order() {
        let p = start();
        for marker in ["|-start|p1|Encore", "|-start|p1a: Nick|move: Encore"] {
            let events = ["|move|p2|Encore", marker, "|move|p1|Earthquake"].map(str::to_owned);
            assert!(p.label(0, &events).is_none());
            let attacker = p.label(1, &events).unwrap();
            assert_eq!(attacker.mv, mv_slot(DEX.move_by_name("Encore").unwrap()));
            assert!(labels(&p, &["|move|p1|Earthquake", "|move|p2|Encore", marker]).is_some());
            assert!(labels(&p, &["|move|p2|Encore", "|-fail|p2", "|move|p1|Earthquake"]).is_some());
            assert!(labels(&p, &["|switch|p1|Kingambit|100/100", marker]).is_some());
        }
    }

    #[test]
    fn targets_cannot_change_features() {
        let mut p = start();
        let before = p.input(0).unwrap();
        let m = labels(
            &p,
            &[
                "|-terastallize|p1|Dragon",
                "|move|p2|U-turn",
                "|move|p1|Earthquake",
            ],
        )
        .unwrap();
        assert_eq!(m.kind, 1);
        assert_eq!(m.mv, mv_slot(DEX.move_by_name("Earthquake").unwrap()));
        assert_eq!(
            labels(
                &p,
                &[
                    "|switch|p2|Slowking|100/100",
                    "|switch|p1|Kingambit|100/100"
                ]
            )
            .unwrap()
            .target,
            1
        );
        for event in [
            "",
            "|",
            "|request|private",
            "|win|foo",
            "|c|User|hello",
            "|player|p1|private|1|1900",
        ] {
            p.observe(event);
        }
        assert_eq!(p.input(0).unwrap(), before);
        assert_eq!(p.input(1).unwrap(), before);
    }
    #[test]
    fn ambiguous_orders_are_quarantined() {
        let p = start();
        for case in [
            vec!["|faint|p1", "|switch|p1|Kingambit|100/100"],
            vec!["|move|p2|Earthquake", "|switch|p1|Slowking|100/100"],
            vec!["|switch|p1|Dragonite|100/100|[from] item: Red Card"],
            vec!["|move|p1|Earthquake|p2|[from] Sleep Talk"],
            vec!["|cant|p1", "|move|p1|Earthquake"],
            vec!["|turn|2", "|move|p1|Earthquake"],
            vec!["|move|p1|Struggle"],
            vec!["|drag|p1|Dragonite|100/100"],
        ] {
            assert_eq!(labels(&p, &case), None);
        }
    }
    #[test]
    fn prior_turns_are_public_and_oriented() {
        let mut p = start();
        p.observe("|switch|p2a: Any|Dragonite, M|100/100");
        assert!(p.input(1).is_none());
        for e in [
            "|move|p1a: Any|Earthquake|p2a: Any",
            "|-damage|p2a: Any|137/300",
            "|upkeep",
            "|turn|2",
        ] {
            p.observe(e);
        }
        let a = p.input(0).unwrap();
        let b = p.input(1).unwrap();
        assert_eq!(b[6], 0.46);
        assert_eq!(a[6 * ROW + 6], b[6]);
        assert!(a[1] > 0.);
        assert_eq!(b[1], 0.);
        assert_eq!(b[WIDTH - CONTEXT + 12], 1.);
        assert_eq!(&a[..6 * ROW], &b[6 * ROW..12 * ROW]);
        assert_eq!(
            labels(&p, &["|switch|p1|Torkoal|100/100"]).unwrap().target,
            5
        );
        p.observe("|replace|p1|Zoroark|100/100");
        assert!(p.input(0).is_none());
    }
    #[test]
    fn exact_hp_and_public_item_sources_match_the_spectator() {
        let mut a = start();
        let mut b = start();
        a.observe("|-heal|p1a: Garchomp|319/320|[from] item: Leftovers");
        b.observe("|-heal|p1|99/100|[from] item: Leftovers");
        a.observe("|-damage|p1a: Garchomp|268/320|[from] item: Rocky Helmet|[of] p2a: Garchomp");
        b.observe("|-damage|p1|84/100");
        a.observe("|-sethp|p2a: Garchomp|399/400|[from] move: Pain Split");
        b.observe("|-sethp|p2|99/100");
        for side in 0..2 {
            assert_eq!(a.input(side), b.input(side));
        }
        assert_eq!(a.input(0).unwrap()[42], 1.);
        assert_eq!(b.input(1).unwrap()[6], 0.99);
    }
}
