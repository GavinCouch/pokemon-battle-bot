//! Optional OU set evidence. Two ordinary attacks can place a bound on
//! effective Speed. Reconstruct from the player's log on every request,
//! including after a switch or when connecting partway through a game.
use pikapro::{
    PokemonSet, SideId,
    data::{
        AbilityId, ItemId, MoveCategory, SpeciesId, Stat,
        gen9::{DEX, abilities as a, items as i},
    },
};
use pikapro_rl::encode::ViewCtx;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Bounds {
    pub at_least: Option<u16>,
    pub at_most: Option<u16>,
}

impl Bounds {
    // Speed ties can go either way. Repeating a matchup must not multiply
    // the same clue on every turn. Preserve a small mass for exceptions.
    pub fn weight(self, set: &PokemonSet) -> f32 {
        let Some(speed) = from_set(set) else {
            return 1.;
        };
        if let (Some(lo), Some(hi)) = (self.at_least, self.at_most)
            && lo > hi
        {
            return 1.;
        }
        if self.at_least.is_some_and(|lo| speed < lo) || self.at_most.is_some_and(|hi| speed > hi) {
            0.055
        } else if self.at_least == Some(speed) || self.at_most == Some(speed) {
            0.55
        } else {
            1.
        }
    }
}

fn effective(base: u16, item: Option<ItemId>, ability: AbilityId) -> Option<u16> {
    if base == 0
        || matches!(
            ability,
            a::STALL
                | a::SLOW_START
                | a::GALE_WINGS
                | a::TRIAGE
                | a::QUICK_FEET
                | a::QUICK_DRAW
                | a::UNBURDEN
                | a::PRANKSTER
        )
        || matches!(
            item,
            Some(i::LAGGING_TAIL | i::FULL_INCENSE | i::QUICK_CLAW | i::CUSTAP_BERRY)
        )
    {
        return None;
    }
    Some(match item {
        Some(i::CHOICE_SCARF) => base * 3 / 2,
        Some(
            i::IRON_BALL
            | i::MACHO_BRACE
            | i::POWER_ANKLET
            | i::POWER_BAND
            | i::POWER_BELT
            | i::POWER_BRACER
            | i::POWER_LENS
            | i::POWER_WEIGHT,
        ) => base / 2,
        _ => base,
    })
}

pub fn from_set(set: &PokemonSet) -> Option<u16> {
    let (evs, ivs) = set.investment.effective();
    let stat = Stat::Spe;
    let speed = pikapro::stats::calc_stat(
        stat,
        DEX.species(set.species).base_stats[stat],
        ivs[stat],
        evs[stat],
        set.level,
        set.nature,
    );
    effective(speed, set.item, set.ability)
}

pub fn observations(ctx: &ViewCtx<'_>, lines: &[String]) -> HashMap<SpeciesId, Bounds> {
    collect(ctx, lines, false)
}

pub(crate) fn order_history(ctx: &ViewCtx<'_>, lines: &[String]) -> HashMap<SpeciesId, Bounds> {
    collect(ctx, lines, true)
}

fn collect(ctx: &ViewCtx<'_>, lines: &[String], refined: bool) -> HashMap<SpeciesId, Bounds> {
    if ctx.tables.format != "gen9ou" {
        return HashMap::new();
    }
    let own = ctx.mons[0]
        .iter()
        .filter_map(|m| {
            let member = m.team?;
            Some((
                member.species,
                effective(member.stats[5], member.item, member.ability)?,
            ))
        })
        .collect::<HashMap<_, _>>();
    scan(lines, ctx.view.me, &own, refined)
}

/// Showdown can announce an existing ability, sometimes with the literal
/// "boost" field. Replacements carry an old ability or a source instead.
/// Allow only known non-Speed effects. Actual Speed changes are separately
/// visible as boosts, status or activation messages.
fn ordinary_reveal<'a>(name: &str, mut extra: impl Iterator<Item = &'a str>) -> bool {
    matches!(
        name,
        "Intimidate"
            | "Pressure"
            | "Mold Breaker"
            | "Protean"
            | "Libero"
            | "Vessel of Ruin"
            | "Sword of Ruin"
            | "Tablets of Ruin"
            | "Beads of Ruin"
            | "Dauntless Shield"
            | "Defiant"
            | "Competitive"
            | "Stamina"
            | "Sturdy"
    ) && matches!(extra.next(), None | Some("boost"))
        && extra.next().is_none()
}

fn scan(
    lines: &[String],
    me: SideId,
    known: &HashMap<SpeciesId, u16>,
    refined: bool,
) -> HashMap<SpeciesId, Bounds> {
    let mut active = [None; 2];
    let mut first = None;
    let mut eligible = false;
    let mut tailwind = [false; 2];
    let mut weather = false;
    let mut field = HashSet::new();
    let mut uncertain = HashSet::new();
    let mut observations = vec![];
    for line in lines {
        let mut parts = line.split('|').skip(1);
        let kind = parts.next().unwrap_or("");
        let who = parts.next().unwrap_or("");
        let arg = parts.next().unwrap_or("");
        match kind {
            "turn" => {
                first = None;
                eligible = !weather
                    && field.is_empty()
                    && !tailwind.contains(&true)
                    && active.iter().all(Option::is_some);
            }
            "upkeep" | "cant" => eligible = false,
            "-weather" => {
                weather = who != "none";
                eligible = false;
            }
            "-fieldstart" => {
                field.insert(who);
                eligible = false;
            }
            "-fieldend" => {
                field.remove(who);
                eligible = false;
            }
            _ => {}
        }
        let side = if who.starts_with("p1") {
            0
        } else if who.starts_with("p2") {
            1
        } else {
            continue;
        };
        match kind {
            "-sidestart" | "-sideend" if arg.ends_with("Tailwind") => {
                tailwind[side] = kind == "-sidestart";
                eligible = false;
            }
            "switch" | "drag" => {
                let hp = parts.next().unwrap_or("");
                active[side] = if hp.contains(" par") {
                    None
                } else {
                    DEX.species_by_name(arg.split(',').next().unwrap_or(""))
                };
                eligible = false;
            }
            "-ability" if refined && ordinary_reveal(arg, &mut parts) => {}
            "-activate"
                if refined
                    && matches!(
                        arg,
                        "Skill Swap"
                            | "move: Skill Swap"
                            | "move: Speed Swap"
                            | "ability: Mummy"
                            | "ability: Lingering Aroma"
                    ) =>
            {
                // In singles either active may now have different effective
                // Speed. Only fresh entries can supply new bounds.
                active = [None; 2];
                eligible = false;
            }
            "-activate"
                if refined
                    && matches!(
                        arg,
                        "item: Quick Claw" | "item: Custap Berry" | "ability: Quick Draw"
                    ) =>
            {
                eligible = false
            }
            "replace" | "-transform" | "detailschange" | "-formechange" | "-item" | "-enditem"
            | "-ability" | "-endability" => {
                // In particular, discard a disguise's old identity and
                // avoid retroactively applying a new item to old turns.
                if let Some(id) = active[side] {
                    uncertain.insert((side, id));
                }
                active[side] = None;
                eligible = false;
            }
            "faint" | "-clearboost" | "-copyboost" | "-swapboost" | "-invertboost" | "-boost"
            | "-unboost" | "-setboost" | "-status" | "-start"
                if matches!(
                    kind,
                    "faint" | "-clearboost" | "-copyboost" | "-swapboost" | "-invertboost"
                ) || matches!(arg, "spe" | "par")
                    || line.contains("protosynthesis")
                    || line.contains("quarkdrive")
                    || line.contains("Unburden") =>
            {
                active[side] = None;
                eligible = false;
            }
            "move" if eligible => {
                let ordinary = !line.contains("[from]")
                    && DEX.move_by_name(arg).is_some_and(|id| {
                        let m = DEX.move_(id);
                        m.priority == 0 && m.category != MoveCategory::Status
                    });
                if !ordinary {
                    eligible = false;
                    continue;
                }
                if let Some(earlier) = first {
                    if earlier != side
                        && let (Some(us), Some(them)) =
                            (active[me.index()], active[me.foe().index()])
                    {
                        observations.push((us, them, earlier == me.index()));
                    }
                    eligible = false;
                } else {
                    first = Some(side);
                }
            }
            _ => {}
        }
    }
    let mut found = HashMap::<SpeciesId, Bounds>::new();
    for (us, them, faster) in observations {
        let Some(&speed) = known.get(&us) else {
            continue;
        };
        if uncertain.contains(&(me.index(), us)) || uncertain.contains(&(me.foe().index(), them)) {
            continue;
        }
        let range = found.entry(them).or_default();
        if faster {
            range.at_most = Some(range.at_most.unwrap_or(speed).min(speed));
        } else {
            range.at_least = Some(range.at_least.unwrap_or(speed).max(speed));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::data::gen9::species::{GENGAR, MEW};
    const START: &str = "|switch|p1a: One|Mew|320/320\n|switch|p2a: Two|Gengar|100/100\n";
    const FIRST: &str =
        "|turn|1\n|move|p2a: Two|Shadow Ball|p1a: One\n|move|p1a: One|Psychic|p2a: Two";

    fn run(log: &str, me: SideId) -> HashMap<SpeciesId, Bounds> {
        let own = HashMap::from([(MEW, 306), (GENGAR, 350)]);
        let lines = format!("{START}{log}")
            .lines()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        scan(&lines, me, &own, false)
    }

    #[test]
    fn bounds_follow_the_right_species_from_either_private_seat() {
        let history = format!("{FIRST}\n|switch|p2a: Other|Pikachu|100/100\n|turn|2");
        assert_eq!(run(&history, SideId::P1)[&GENGAR].at_least, Some(306));
        assert_eq!(run(&history, SideId::P2)[&MEW].at_most, Some(350));
        assert_eq!(run(&history, SideId::P1).len(), 1);
        for effect in [
            "|-weather|Sandstorm",
            "|-fieldstart|move: Trick Room",
            "|-sidestart|p1: One|move: Tailwind",
            "|-boost|p1a: One|spe|1",
            "|-status|p2a: Two|par",
            "|-start|p1a: One|quarkdrivespe",
        ] {
            assert!(
                run(&format!("{effect}\n{FIRST}"), SideId::P1).is_empty(),
                "{effect}"
            );
        }
        for change in [
            "|replace|p2a: Two|Zoroark|100/100",
            "|-item|p1a: One|Choice Scarf",
            "|-enditem|p2a: Two|Leftovers",
        ] {
            assert!(run(&format!("{FIRST}\n{change}"), SideId::P1).is_empty());
        }
        for other in [
            "Quick Attack",
            "Trick Room",
            "Aqua Jet",
            "Protect",
            "Shadow Ball|[from] move: Sleep Talk",
        ] {
            assert!(run(&FIRST.replace("Shadow Ball", other), SideId::P2).is_empty());
        }
    }

    #[test]
    fn order_history_keeps_normal_reveals_on_either_side() {
        for (species, ability, attack) in [
            ("Landorus-Therian", "Intimidate|boost", "Earthquake"),
            ("Kyurem", "Pressure", "Ice Beam"),
            ("Tinkaton", "Mold Breaker", "Gigaton Hammer"),
            ("Meowscarada", "Protean", "Knock Off"),
            ("Ting-Lu", "Vessel of Ruin", "Earthquake"),
        ] {
            let id = DEX.species_by_name(species).unwrap();
            let known = HashMap::from([(MEW, 306), (id, 300)]);
            let log = format!(
                "|switch|p1a: One|Mew|320/320\n|switch|p2a: Two|{species}|100/100\n\
                 |-ability|p2a: Two|{ability}\n|turn|1\n|move|p2a: Two|{attack}|p1a: One\n\
                 |move|p1a: One|Scald|p2a: Two"
            );
            let lines = log.lines().map(str::to_owned).collect::<Vec<_>>();
            assert!(scan(&lines, SideId::P1, &known, false).is_empty());
            assert_eq!(
                scan(&lines, SideId::P1, &known, true)[&id].at_least,
                Some(306)
            );
            assert_eq!(
                scan(&lines, SideId::P2, &known, true)[&MEW].at_most,
                Some(300)
            );
        }
    }

    #[test]
    fn order_history_rejects_replacements_speed_changes_and_forced_priority() {
        let known = HashMap::from([(MEW, 306)]);
        let observed = |log: &str| {
            let lines = format!("{START}{log}")
                .lines()
                .map(str::to_owned)
                .collect::<Vec<_>>();
            scan(&lines, SideId::P1, &known, true)
        };
        for event in [
            "|-ability|p2a: Two|Pressure|Trace|[from] ability: Trace|[of] p1a: One",
            "|-ability|p1a: One|Intimidate|[from] move: Role Play",
            "|-ability|p2a: Two|Pressure|boost|[of] p1a: One",
            "|-ability|p2a: Two|Unburden",
            "|-endability|p2a: Two|Pressure",
            "|-activate|p1a: One|Skill Swap|Pressure|Synchronize|[of] p2a: Two",
            "|-activate|p2a: Two|move: Speed Swap|[of] p1a: One",
            "|-activate|p2a: Two|ability: Lingering Aroma|p1a: One|[ability] Unburden",
            "|-boost|p2a: Two|spe|1",
        ] {
            assert!(observed(&format!("{event}\n{FIRST}")).is_empty(), "{event}");
        }
        for effect in [
            "item: Quick Claw",
            "item: Custap Berry",
            "ability: Quick Draw",
        ] {
            let log = FIRST.replace("|turn|1", &format!("|turn|1\n|-activate|p2a: Two|{effect}"));
            assert!(observed(&log).is_empty(), "{effect}");
        }
        let typed = FIRST.replace(
            "|move|p1a:",
            "|-start|p2a: Two|typechange|Ghost|[from] ability: Protean\n|move|p1a:",
        );
        assert_eq!(observed(&typed)[&GENGAR].at_least, Some(306));
    }

    #[test]
    fn ties_and_uncertain_modifiers_preserve_candidate_sets() {
        let mut set = PokemonSet::new(MEW);
        let n = from_set(&set).unwrap();
        let mut bound = Bounds {
            at_least: Some(n),
            at_most: None,
        };
        assert_eq!(bound.weight(&set), 0.55);
        bound.at_least = Some(n + 1);
        assert!(bound.weight(&set) < 0.1 && bound.weight(&set) > 0.);
        set.item = Some(i::CHOICE_SCARF);
        assert_eq!(from_set(&set), Some(n * 3 / 2));
        assert_eq!(bound.weight(&set), 1.);
        set.ability = a::UNBURDEN;
        assert!(from_set(&set).is_none());
        assert_eq!(bound.weight(&set), 1.);
        set.ability = a::SYNCHRONIZE;
        bound.at_most = Some(n);
        assert_eq!(bound.weight(&set), 1.);
    }
}
