//! Within-battle adjustments to a projected opponent policy. Inputs are the
//! acting player's observed log and independent samples drawn from that view.
//! These are bounded heuristics. They do not classify the opponent's skill.
//!
//! The earlier behavior policy (713f1e6) screened at 52.20% but failed to
//! confirm on seed 93005000 (51.20%, paired 95% interval 49.30–53.05%).
//! Keep these adjustments optional. Apparent habits may reflect constraints
//! such as a Choice lock or a hidden set.
use pikapro::{
    Battle, SideId,
    data::{MoveCategory, SpeciesId, gen9::DEX},
};

// Rounded add-one training frequencies from 3ab2738, benchmarks/research/
// replays/report.json, test.marginal.mean (learning/train_ladder.py fits the
// baseline on training choices only). These are replay-wide reference rates,
// not calibrated estimates conditional on available orders or remaining Tera.
const SWITCH: f32 = 0.2223;
const TERA: f32 = 0.0261;
// Heuristic conditional attack frequency among revealed direct moves.
const ATTACK: f32 = 0.70;

#[derive(Default, Clone, Copy, Debug)]
struct Frequency {
    yes: f32,
    n: f32,
}

impl Frequency {
    fn observe(&mut self, event: bool, exposure: f32) {
        self.yes = 0.94 * self.yes + if event { exposure } else { 0. };
        self.n = 0.94 * self.n + exposure;
    }
    fn estimate(self, prior: f32, strength: f32) -> f32 {
        (strength * prior + self.yes) / (strength + self.n)
    }
}

#[derive(Clone, Copy, Default)]
struct Style {
    switches: Frequency,
    attacks: Frequency,
    consecutive: Frequency,
    simultaneous: Frequency,
    tera: Frequency,
}

#[derive(Clone, Copy, Default)]
struct Seen {
    switched: bool,
    attack: Option<bool>,
    spent: bool,
    both: bool,
    earlier_switch: bool,
    had_tera: bool,
    pressure: f32,
}

impl Style {
    fn observe(&mut self, s: Seen, exposure: f32) {
        self.switches.observe(s.switched, exposure);
        if let Some(attack) = s.attack {
            self.attacks.observe(attack, exposure);
        }
        if s.earlier_switch {
            self.consecutive.observe(s.switched, exposure);
        }
        if s.switched {
            self.simultaneous.observe(s.both, exposure);
        }
        if s.had_tera {
            self.tera.observe(s.spent, exposure);
        }
    }
}

// A public, rounded HP transition caused by a known fraction of maximum HP.
// This captures a constraint on HP investment the ordinary attack estimator
// cannot use. Never multiply repeated observations of the same passive event.
#[derive(Clone, Copy)]
struct Chip {
    species: SpeciesId,
    from: u8,
    to: u8,
    divisor: u16,
}

fn percentage(raw: &str) -> Option<u8> {
    raw.split_whitespace()
        .next()?
        .strip_suffix("/100")?
        .parse::<u8>()
        .ok()
        .filter(|p| (1..=100).contains(p))
}

impl Chip {
    fn compatibility(self, max: u16) -> f32 {
        if max == 0 {
            return 1.;
        }
        // OU public HP rounds upward except that only full HP can show 100.
        let range = |p: u8| -> (i32, i32) {
            let n = i32::from(max);
            match p {
                100 => (n, n),
                99 => (98 * n / 100 + 1, n - 1),
                _ => ((i32::from(p) - 1) * n / 100 + 1, i32::from(p) * n / 100),
            }
        };
        let (lo, hi) = range(self.from);
        let (a, b) = range(self.to);
        let amount = i32::from((max / self.divisor).max(1));
        let change = if self.to > self.from { amount } else { -amount };
        let hits = (b.min(hi + change) - a.max(lo + change) + 1).max(0);
        // A partial log or unknown modifier can invalidate the inference.
        0.5 + 0.5 * hits as f32 / (hi - lo + 1).max(1) as f32
    }
}

#[derive(Default, Clone, Copy)]
pub(super) struct Reads {
    style: Style,
    pressured: Style,
    turns: usize,
    last_switch: bool,
    pressure: f32,
    chip: Option<Chip>,
}

impl Reads {
    pub(super) fn from_history(history: &[String], foe: SideId) -> Self {
        let (them, us) = if foe == SideId::P2 {
            ("p2a:", "p1a:")
        } else {
            ("p1a:", "p2a:")
        };
        let mut r = Self::default();
        let mut seen = Seen::default();
        let mut open = false;
        let mut resolved = false;
        let mut our_switch = false;
        let mut any_move = false;
        let mut has_tera = true;
        let mut deficit: i32 = 0;
        let mut species = None;
        let mut hp = None;
        for line in history {
            let mut fields = line.split('|').skip(1);
            let tag = fields.next().unwrap_or("");
            let who = fields.next().unwrap_or("");
            let arg = fields.next().unwrap_or("");
            if tag == "turn" || tag == "upkeep" {
                // Delay updates until the simultaneous decision is over.
                // A mid-turn pivot cannot feed its current choice back in.
                if open {
                    if seen.switched || seen.attack.is_some() {
                        seen.both = our_switch && seen.switched;
                        r.style.observe(seen, 1.);
                        r.pressured.observe(seen, seen.pressure);
                        r.turns += 1;
                    }
                    r.last_switch = seen.switched;
                }
                open = tag == "turn";
                if open {
                    let injury = 1. - f32::from(hp.unwrap_or(100)) / 100.;
                    r.pressure = (0.6 * injury + 0.1 * deficit as f32).clamp(0., 1.);
                    seen = Seen {
                        pressure: r.pressure,
                        earlier_switch: r.last_switch,
                        had_tera: has_tera,
                        ..Seen::default()
                    };
                    resolved = false;
                    our_switch = false;
                    any_move = false;
                }
                continue;
            }
            let rival = who.starts_with(them);
            if !rival && !who.starts_with(us) {
                continue;
            }
            if tag == "faint" {
                deficit += if rival { 1 } else { -1 };
            }
            if tag == "move" || tag == "cant" {
                any_move = true;
            }
            let voluntary = tag == "switch" && !any_move && !line.contains("[from]");
            if !rival {
                our_switch |= voluntary && open;
                continue;
            }

            match tag {
                "switch" | "drag" | "replace" => {
                    // No carry-over through Illusion, transformations or switches.
                    r.chip = None;
                    species = if tag == "replace" {
                        None
                    } else {
                        DEX.species_by_name(arg.split(',').next().unwrap_or(""))
                    };
                    hp = fields.next().and_then(percentage);
                }
                "faint" | "-transform" | "-formechange" | "detailschange" | "-sethp" => {
                    r.chip = None;
                    species = None;
                    hp = None;
                }
                "-heal" | "-damage" => {
                    let after = percentage(arg);
                    let divisor = match (tag, fields.next()) {
                        ("-heal", Some("[from] item: Leftovers")) => Some(16),
                        ("-damage", Some("[from] item: Life Orb")) => Some(10),
                        ("-damage", Some("[from] item: Rocky Helmet")) => Some(6),
                        _ => None,
                    };
                    if let (Some(species), Some(from), Some(to), Some(divisor)) =
                        (species, hp, after, divisor)
                        && to < 100
                        && from != to
                        && (to > from) == (tag == "-heal")
                    {
                        r.chip = Some(Chip {
                            species,
                            from,
                            to,
                            divisor,
                        });
                    }
                    hp = after;
                }
                "-terastallize" | "-mega" => {
                    has_tera = false;
                    seen.spent = open;
                }
                _ => {}
            }

            if !open || resolved {
                continue;
            }
            match tag {
                "switch" => seen.switched = voluntary,
                "move" if !line.contains("[from]") && arg != "Struggle" => {
                    seen.attack = DEX
                        .move_by_name(arg)
                        .map(|id| DEX.move_(id).category != MoveCategory::Status);
                }
                "move" | "drag" | "replace" | "cant" | "faint" => {}
                _ => continue,
            }
            resolved = true;
        }
        r
    }

    // The frequency of switches made on our own voluntary switch turns
    // is only a stress indicator. A common matchup can cause both switches.
    pub(super) fn counter_pressure(&self) -> f64 {
        let x = self.style.simultaneous;
        f64::from(x.yes / (x.n + 16.))
    }
    pub(super) fn turns(&self) -> usize {
        self.turns
    }

    // Effective support, not a probability that a read is correct.
    pub(super) fn confidence(&self) -> f32 {
        let support = self.style.switches.n;
        support / (support + 16.)
    }

    /// Call only on a sampled root, where the hypothesized opponent is P2.
    pub(super) fn weight(&self, b: &Battle) -> f32 {
        let Some(chip) = self.chip else { return 1. };
        let mon = &b.state().sides[1].team[0];
        if mon.species != chip.species || mon.hp == 0 {
            return 1.;
        }
        chip.compatibility(mon.max_hp())
    }

    /// Apply once, before normalizing over the world's legal opponent replies.
    /// Keep support on every order, including apparently unlikely plays.
    pub(super) fn multiplier(&self, a: usize, name: Option<&str>, foe_win: f32) -> f32 {
        if a >= 14 || self.turns == 0 {
            return 1.;
        }
        let pressure = if foe_win.is_finite() {
            (self.pressure + 0.5 - foe_win).clamp(0., 1.)
        } else {
            self.pressure
        };
        let pooled = |select: fn(Style) -> Frequency, prior: f32| {
            let ordinary = select(self.style).estimate(prior, 16.);
            let stressed = select(self.pressured).estimate(ordinary, 12.);
            ordinary + pressure * (stressed - ordinary)
        };
        let mut swap = pooled(|s| s.switches, SWITCH);
        if self.last_switch {
            swap += 0.4 * (pooled(|s| s.consecutive, SWITCH) - SWITCH);
        }
        // Past simultaneous switches are weak evidence. They may have been
        // coincidental. This adjustment cannot inspect our current order.
        swap += 0.15 * (pooled(|s| s.simultaneous, SWITCH) - SWITCH);
        swap = swap.clamp(0.02, 0.9);
        if a >= 8 {
            return (swap / SWITCH).sqrt().clamp(0.6, 1.6);
        }

        let mut ratio = (1. - swap) / (1. - SWITCH);
        if let Some(id) = name.and_then(|n| DEX.move_by_name(n)) {
            let attack = pooled(|s| s.attacks, ATTACK);
            ratio *= if DEX.move_(id).category == MoveCategory::Status {
                (1. - attack) / (1. - ATTACK)
            } else {
                attack / ATTACK
            };
        }
        // Shrink one-time resource evidence even more than recurrent moves.
        if a % 2 == 1 {
            ratio *= (pooled(|s| s.tera, TERA) / TERA).sqrt();
        }
        ratio.sqrt().clamp(0.6, 1.6)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::data::gen9::species::MEW;

    fn read(log: &str) -> Reads {
        let lines = log.lines().map(str::to_owned).collect::<Vec<_>>();
        Reads::from_history(&lines, SideId::P2)
    }

    #[test]
    fn skip_open_turn_and_non_decisions() {
        let r = read(
            "|switch|p2a: F|Mew|100/100
|turn|1
|move|p2a: F|U-turn|p1a: A
|switch|p2a: B|Garchomp|100/100
|upkeep
|turn|2
|drag|p2a: F|Mew|99/100
|upkeep
|turn|3
|cant|p2a: F|slp
|upkeep
|turn|4
|move|p2a: F|Thunder|p1a: A|[from] move: Sleep Talk
|upkeep
|turn|5
|faint|p2a: F
|switch|p2a: B|Garchomp|100/100
|turn|6
|switch|p2a: C|Slowking|100/100",
        );
        assert_eq!(r.turns(), 1);
        assert_eq!(r.style.attacks.yes, 1.);
        assert_eq!(r.style.switches.yes, 0.);
    }

    #[test]
    fn sparse_observations_are_shrunk_and_surprises_stay_possible() {
        let hard = "|turn|1\n|switch|p2a: B|Garchomp|100/100\n|upkeep\n";
        let one = read(hard);
        assert!(one.confidence() < 0.1);
        let switch = one.multiplier(9, None, 0.5);
        assert!(switch > 1. && switch < 1.15);
        let repeated = read(&hard.repeat(40));
        assert!(repeated.confidence() < 0.55);
        assert!(repeated.multiplier(9, None, 0.5) > switch);
        assert!(repeated.multiplier(0, Some("Thunder"), 0.5) >= 0.6);
        assert_eq!(repeated.multiplier(14, None, 0.), 1.);
        assert_eq!(repeated.style.simultaneous.yes, 0.);
        assert!(repeated.style.consecutive.yes > 1.);
        let both = read("|turn|1\n|switch|p2a: B|Mew|90/100\n|switch|p1a: A|Mew|85/100\n|upkeep");
        assert_eq!(both.style.simultaneous.yes, 1.);
    }

    #[test]
    fn pressure_conditioning_tracks_choices_and_adapts() {
        let attack = "|turn|1\n|move|p2a: F|Earthquake|p1a: A\n|upkeep\n".repeat(20);
        let status = "|turn|2\n|move|p2a: F|Recover|p2a: F\n|upkeep\n".repeat(20);
        let pressured = read(&format!("|switch|p2a: F|Mew|15/100\n{attack}"));
        assert!(
            pressured.multiplier(0, Some("Earthquake"), 0.05)
                > pressured.multiplier(0, Some("Earthquake"), 0.95)
        );
        let adapted = read(&(attack + &status));
        assert!(
            adapted.multiplier(0, Some("Earthquake"), 0.5)
                < adapted.multiplier(2, Some("Recover"), 0.5)
        );
        assert!(
            adapted.multiplier(1, Some("Earthquake"), 0.5)
                < adapted.multiplier(0, Some("Earthquake"), 0.5)
        );
        let unseen = Reads::default();
        assert_eq!(unseen.multiplier(1, Some("Thunder"), 0.), 1.);
        assert_eq!(unseen.multiplier(1, Some("Thunder"), 1.), 1.);
    }

    #[test]
    fn side_and_channel_boundaries() {
        let events = [
            "|turn|1",
            "|request|private",
            "|c|user|switch|p2a: Bad|Mew|50/100",
            "|move|p1a: A|Recover|p1a: A",
            "|upkeep",
        ]
        .map(String::from);
        assert_eq!(Reads::from_history(&events, SideId::P2).turns(), 0);
        assert_eq!(Reads::from_history(&events, SideId::P1).turns(), 1);
    }

    #[test]
    fn interval_support_matches_enumerated_integer_hp_transitions() {
        for max in [199_u16, 250, 300, 301, 320, 521, 714] {
            // Gen 9 display rule from pikapro-protocol's ScarletViolet log.
            let display = |hp: u16| {
                if hp == max {
                    100
                } else {
                    (100 * u32::from(hp)).div_ceil(max.into()).min(99) as u8
                }
            };
            for divisor in [6, 10, 16] {
                let mut counts = [0_usize; 101];
                let mut hits = [[0_usize; 101]; 101];
                for hp in 1..=max {
                    let from = display(hp) as usize;
                    counts[from] += 1;
                    let to = if divisor == 16 {
                        display((hp + max / divisor).min(max))
                    } else {
                        display(hp.saturating_sub(max / divisor))
                    };
                    hits[from][to as usize] += 1;
                }
                for from in 1..=100 {
                    for to in 1..100 {
                        if (to > from) != (divisor == 16) || from == to {
                            continue;
                        }
                        let chip = Chip {
                            species: MEW,
                            from,
                            to,
                            divisor,
                        };
                        let support =
                            hits[from as usize][to as usize] as f32 / counts[from as usize] as f32;
                        assert_eq!(chip.compatibility(max), 0.5 + 0.5 * support);
                    }
                }
            }
        }
    }

    #[test]
    fn public_rounding_and_passive_hp_reveal() {
        let s = "|switch|p2a: M|Mew|50/100\n|-heal|p2a: M|57/100|[from] item: Leftovers";
        let chip = read(s).chip.unwrap();
        assert_eq!(chip.species, MEW);
        // At 320 HP only one out of four HPs shown as 50% can reach 57%.
        assert_eq!(chip.compatibility(320), 0.625);
        // At 300 HP Leftovers adds 18. Even 150 + 18 still displays 56%.
        assert_eq!(chip.compatibility(300), 0.5);
        assert!(
            read(&format!("{s}\n|replace|p2a: Z|Zoroark|57/100"))
                .chip
                .is_none()
        );
        assert!(read(&s.replace("50/100", "150/300")).chip.is_none());
        assert!(read(&s.replace("57/100", "100/100")).chip.is_none());
        let recoil =
            read("|switch|p2a: M|Mew|100/100\n|-damage|p2a: M|90/100|[from] item: Life Orb");
        assert_eq!(recoil.chip.unwrap().compatibility(300), 1.);
        assert_eq!(recoil.chip.unwrap().compatibility(301), 0.5);
    }
}
