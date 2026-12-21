//! Imitate coarse actions in high-rated, public OU replays. The training
//! reader and the player use this same chronological feature builder.
//! No outcome, player name, rating, later reveal or private team is needed.
use crate::features::move_class;
use pikapro::data::{SpeciesId, Type, TypeSet, gen9::DEX};

pub const WIDTH: usize = 160;
pub const OUTPUT: usize = 29;
pub type Features = [f32; WIDTH];

fn actor(value: &str) -> Option<usize> {
    match value.split(':').next()? {
        "p1" | "p1a" => Some(0),
        "p2" | "p2a" => Some(1),
        _ => None,
    }
}
fn fields(event: &str) -> (&str, Option<usize>, &str, &str) {
    let mut f = event.split('|').skip(1);
    let key = f.next().unwrap_or_default();
    let who = f.next().unwrap_or_default();
    let arg = f.next().unwrap_or_default();
    let value = f.next().unwrap_or_default();
    (
        key,
        actor(who),
        if key == "turn" { who } else { arg },
        value,
    )
}

#[derive(Default, Clone, Copy)]
struct Side {
    species: Option<SpeciesId>,
    tera: Option<(SpeciesId, Type)>,
    hp: f32,
    status: usize,
    age: u16,
    boosts: [i8; 5],
    hazards: [u8; 4],
    lost: u8,
    previous: Option<usize>,
    item_lost: bool,
}
impl Side {
    fn health(&mut self, value: &str) {
        let mut fields = value.split_whitespace();
        if let Some(frac) = fields.next() {
            if frac == "0" {
                self.hp = 0.;
            } else if let Some((part, all)) = frac.split_once('/')
                && let (Ok(x), Ok(y)) = (part.parse::<u32>(), all.parse::<u32>())
                && y > 0
                && x <= y
            {
                // The public replay channel shows HP rounded up to a percent.
                self.hp = (100. * x as f32 / y as f32).ceil() / 100.;
            }
        }
        self.status = status(fields.next().unwrap_or_default());
    }
    fn types(&self) -> Option<TypeSet> {
        let id = self.species?;
        if let Some((target, ty)) = self.tera
            && target == id
            && (ty as usize) < Type::COUNT
        {
            return Some(TypeSet::mono(ty));
        }
        Some(DEX.species(id).types)
    }
    fn observe(&mut self, key: &str, arg: &str, value: &str) {
        match key {
            "switch" | "drag" | "replace" | "-formechange" | "detailschange" => {
                if matches!(key, "switch" | "drag") {
                    self.age = 0;
                    self.previous = None;
                    self.boosts = [0; 5];
                    self.item_lost = false;
                    self.hp = 0.;
                }
                self.species = DEX.species_by_name(arg.split(',').next().unwrap_or_default());
                if matches!(key, "switch" | "drag" | "replace") {
                    self.health(value);
                }
            }
            "-heal" | "-damage" => self.health(arg),
            "-status" => self.status = status(arg),
            "-curestatus" => self.status = 0,
            "-enditem" => self.item_lost = true,
            "-terastallize" => self.tera = self.species.zip(Type::from_name(arg)),
            "faint" => {
                self.hp = 0.;
                self.lost = self.lost.saturating_add(1).min(6);
            }
            "move" => self.previous = DEX.move_by_name(arg).map(move_class),
            "-sidestart" | "-sideend" => {
                let effect = arg.strip_prefix("move: ").unwrap_or(arg);
                if let Some(i) = ["Stealth Rock", "Spikes", "Toxic Spikes", "Sticky Web"]
                    .iter()
                    .position(|v| *v == effect)
                {
                    self.hazards[i] = if key == "-sideend" {
                        0
                    } else {
                        (self.hazards[i] + 1).min([1, 3, 2, 1][i])
                    };
                }
            }
            "-boost" | "-unboost" | "-setboost" => {
                if let Some(i) = ["atk", "def", "spa", "spd", "spe"]
                    .iter()
                    .position(|s| *s == arg)
                    && let Ok(n) = value.parse::<i8>()
                    && (-6..=6).contains(&n)
                {
                    self.boosts[i] = match key {
                        "-boost" => self.boosts[i] + n,
                        "-unboost" => self.boosts[i] - n,
                        _ => n,
                    }
                    .clamp(-6, 6);
                }
            }
            "-clearboost" => self.boosts = [0; 5],
            "-clearpositiveboost" => self.boosts = self.boosts.map(|v| v.min(0)),
            "-clearnegativeboost" => self.boosts = self.boosts.map(|v| v.max(0)),
            _ => {}
        }
    }
    fn encode(&self, opponent: &Side, r: &mut [f32]) -> Option<()> {
        let id = self.species?;
        let data = DEX.species(id);
        if self.hp <= 0. {
            return None;
        }
        r[0] = self.hp;
        r[1] = (self.hp < 0.25) as u8 as f32;
        r[2] = self.lost as f32 / 6.;
        r[3] = self.tera.is_some() as u8 as f32;
        r[4] = self.tera.is_some_and(|(target, _)| target == id) as u8 as f32;
        r[5] = self.age.min(6) as f32 / 6.;
        for (i, v) in data.base_stats.0.iter().enumerate() {
            r[6 + i] = *v as f32 / 150.;
        }
        for (i, v) in self.boosts.iter().enumerate() {
            r[12 + i] = *v as f32 / 4.;
        }
        if self.status > 0 {
            r[16 + self.status] = 1.;
        }
        for (i, v) in self.hazards.iter().enumerate() {
            r[23 + i] = *v as f32;
        }
        let defenses = opponent.types()?;
        let stab = [
            Some(data.types.primary),
            data.types.secondary,
            self.tera.filter(|(s, _)| *s == id).map(|(_, t)| t),
        ];
        let best = stab
            .into_iter()
            .flatten()
            .map(|t| t.against_set(defenses).apply(4))
            .max()?;
        r[27] = best as f32 / 8.;
        r[28] =
            (data.base_stats.0[5] > DEX.species(opponent.species?).base_stats.0[5]) as u8 as f32;
        r[29] = self.item_lost as u8 as f32;
        let ty = self.types()?;
        for (i, t) in Type::ALL.iter().enumerate() {
            if ty.contains(*t) {
                r[30 + i] = 1.;
            }
        }
        if let Some(v) = self.previous.filter(|n| *n < 28) {
            r[48 + v] = 1.;
        }
        Some(())
    }
}
fn status(name: &str) -> usize {
    ["brn", "frz", "par", "psn", "slp", "tox"]
        .iter()
        .position(|s| *s == name)
        .map_or(0, |i| i + 1)
}

#[derive(Default)]
pub struct Position {
    sides: [Side; 2],
    pub turn: u16,
    at_start: bool,
}
impl Position {
    pub fn observe(&mut self, event: &str) {
        let (k, who, arg, val) = fields(event);
        match k {
            "turn" => {
                self.turn = arg.parse().unwrap_or(0);
                self.at_start = true;
                for s in &mut self.sides {
                    s.age = s.age.saturating_add(1);
                }
            }
            "-clearallboost" => {
                for s in &mut self.sides {
                    s.boosts = [0; 5];
                }
            }
            "-swapsideconditions" => {
                let [a, b] = &mut self.sides;
                std::mem::swap(&mut a.hazards, &mut b.hazards);
            }
            "upkeep" => self.at_start = false,
            _ => {
                if let Some(i) = who {
                    if matches!(
                        k,
                        "move"
                            | "indirect"
                            | "faint"
                            | "switch"
                            | "drag"
                            | "cant"
                            | "-terastallize"
                    ) {
                        self.at_start = false;
                    }
                    self.sides[i].observe(k, arg, val);
                }
            }
        }
    }

    pub fn features(&self, k: usize) -> Option<Features> {
        if !self.at_start || self.turn == 0 || k > 1 {
            return None;
        }
        let a = &self.sides[k];
        let b = &self.sides[1 - k];
        let mut x = [0.; WIDTH];
        a.encode(b, &mut x[..76])?;
        b.encode(a, &mut x[76..152])?;
        x[152] = self.turn.min(60) as f32 / 60.;
        x[153] = (self.turn == 1) as u8 as f32;
        x[154] = (a.lost >= 5) as u8 as f32;
        x[155] = (b.lost >= 5) as u8 as f32;
        x[156] = (a.lost as f32 - b.lost as f32) / 6.;
        x[157] = a.hp - b.hp;
        x[158] = x[27] - x[103];
        x[159] = (x[11] - x[87]).clamp(-1., 1.);
        Some(x)
    }
}
pub fn inputs(history: &[String], seat: usize) -> Option<Features> {
    let mut p = Position::default();
    for line in history {
        p.observe(line);
    }
    p.features(seat)
}

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Label {
    /// 0 stays, 1 Terastallizes, 2 voluntarily switches.
    pub kind: u8,
    /// Only observed, directly selected moves train the conditional head.
    pub family: Option<u8>,
}
/// Never pass these events to the feature builder until the next turn.
/// Mid-turn pivots, drags and post-KO replacements are not chosen switches.
pub fn labels(events: &[String]) -> Option<[Label; 2]> {
    let mut early = true;
    let mut acted = [false; 2];
    let mut result = [Label::default(); 2];
    let mut observed = false;
    for event in events {
        let (k, who, arg, _) = fields(event);
        if k == "upkeep" {
            break;
        }
        let Some(i) = who else {
            continue;
        };
        match k {
            "switch" if early && !acted[i] => {
                result[i].kind = 2;
                acted[i] = true;
                observed = true;
            }
            "-terastallize" if !acted[i] => {
                result[i].kind = 1;
                early = false;
                observed = true;
            }
            "move" | "cant" | "indirect" => {
                if !acted[i]
                    && k == "move"
                    && !event.contains("|[from]")
                    && let Some(id) = DEX.move_by_name(arg)
                    && id != pikapro::data::gen9::moves::STRUGGLE
                {
                    result[i].family = Some(move_class(id) as u8);
                }
                acted[i] = true;
                early = false;
                observed = true;
            }
            "faint" | "drag" => {
                acted[i] = true;
                early = false;
            }
            _ => {}
        }
    }
    observed.then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lines(s: &str) -> Vec<String> {
        s.lines().map(str::to_owned).collect()
    }
    #[test]
    fn root_features_are_public_and_turn_bounded() {
        let mut h = lines(
            "|switch|p1a: some nickname|Heatran, M|386/386\n|switch|p2a: nick|Zapdos|49/100 par\n|turn|1",
        );
        let x = inputs(&h, 0).unwrap();
        assert_eq!(
            x,
            inputs(
                &lines("|switch|p1|Heatran|100/100\n|switch|p2|Zapdos|49/100 par\n|turn|1"),
                0
            )
            .unwrap()
        );
        assert_eq!(x[76], 0.49);
        assert_eq!(x[153], 1.);
        h.push("|move|p1a: nick|Magma Storm|p2a: nick".to_owned());
        assert!(inputs(&h, 0).is_none());
        h.push("|turn|2".to_owned());
        assert_ne!(x, inputs(&h, 0).unwrap());
    }
    #[test]
    fn protect_targets_from_reveals_and_missing_orders() {
        let y=labels(&lines("|switch|p2|Zapdos|100/100\n|-terastallize|p1|Ghost\n|move|p1|U-turn\n|switch|p1|Heatran|50/100\n|upkeep")).unwrap();
        assert_eq!(
            y,
            [
                Label {
                    kind: 1,
                    family: Some(2)
                },
                Label {
                    kind: 2,
                    family: None
                }
            ]
        );
        let y = labels(&lines(
            "|move|p2|Surf\n|faint|p1\n|upkeep\n|switch|p1|Heatran|100/100",
        ))
        .unwrap();
        assert_eq!(y[0], Label::default());
        assert!(labels(&lines("|win|p1")).is_none());
        assert_eq!(
            labels(&lines("|indirect|p1\n|move|p1|Surf")).unwrap()[0].family,
            None
        );
        let y = labels(&lines(
            "|switch|p2|Zapdos|100/100\n|switch|p1|Heatran|100/100",
        ))
        .unwrap();
        assert_eq!(y.map(|t| t.kind), [2, 2]);
    }
}
