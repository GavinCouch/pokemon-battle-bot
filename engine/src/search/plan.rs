//! Recompute a route through the remaining team from this seat's observation.
//! Planning affects the search budget only. Estimated matchups are deliberately
//! separate from rollout scores, legal orders and calibrated probabilities.
use crate::{
    damage::{Field, Unit},
    evaluate::{best, threat},
};
use pikapro::data::{
    MoveCategory, MoveId, MoveTarget, Type,
    gen9::{DEX, abilities, moves, species},
};
use pikapro_rl::encode::ViewCtx;
use serde_json::{Value, json};

pub(super) struct Plan {
    pub(super) pivotal: bool,
    sides: [Value; 2],
    incomplete: bool,
}

impl Plan {
    pub(super) fn finishers(&self) -> [Option<&str>; 2] {
        std::array::from_fn(|k| self.sides[k]["primary"]["finisher"].as_str())
    }
    pub(super) fn describe(&self) -> Value {
        json!({
            "basis": "known attacks only, with estimated stats, items, abilities and entry damage. Unseen replies may reverse matchups.",
            "pivotal": self.pivotal,
            "incomplete": self.incomplete,
            "us": self.sides[0], "them": self.sides[1]
        })
    }
}

#[derive(Clone, Copy)]
struct Member {
    unit: Unit,
    active: bool,
}

impl Member {
    fn name(&self) -> &'static str {
        DEX.species(self.unit.id).name
    }

    fn usable(self) -> bool {
        self.unit.hp > 0.
    }
}

// Bit j represents the opposing team's j-th living member. A favorable
// exchange is a heuristic comparison of damage, accuracy, KO and move order
// under the current field. It does not guarantee a knockout or a safe switch.
#[derive(Clone, Copy, Default)]
struct Route {
    targets: u8,
    pressure: f32,
}

fn route(field: &Field, us: Unit, foes: &[Member]) -> Route {
    let mut route = Route::default();
    for (i, foe) in foes.iter().enumerate().filter(|(_, f)| f.usable()) {
        let them = &foe.unit;
        let attack = best(field, &us, them).0;
        let reply = best(field, them, &us).0;
        let margin =
            threat(field, &us, them, attack, reply) - threat(field, them, &us, reply, attack);
        if margin > 0. {
            route.targets |= 1 << i;
            route.pressure += margin;
        }
    }
    route
}

// Prefer a backup covering the first route's blockers, even when another
// teammate has a stronger attack into targets we already cover.
fn choose(routes: &[Route], primary: Option<usize>) -> Option<usize> {
    let covered = primary.map_or(0, |i| routes[i].targets);
    routes
        .iter()
        .enumerate()
        .filter(|(i, r)| Some(*i) != primary && r.targets != 0)
        .max_by(|(_, a), (_, b)| {
            (a.targets & !covered)
                .count_ones()
                .cmp(&(b.targets & !covered).count_ones())
                .then(a.targets.count_ones().cmp(&b.targets.count_ones()))
                .then(a.pressure.total_cmp(&b.pressure))
        })
        .map(|(i, _)| i)
}

fn names(team: &[Member], mask: u8) -> Vec<&'static str> {
    team.iter()
        .enumerate()
        .filter(|(i, p)| p.usable() && mask & (1 << i) != 0)
        .map(|(_, p)| p.name())
        .collect()
}

// Type chart only. Exclude nonstandard and type-changing attacks. Do not
// treat the prediction of an item or ability as a revealed immunity.
fn fixed_type(id: MoveId) -> Option<Type> {
    let md = DEX.move_(id);
    if md.category == MoveCategory::Status
        || md.base_power == 0
        || md.ty == Type::Normal
        || matches!(
            md.name,
            "Freeze-Dry"
                | "Flying Press"
                | "Weather Ball"
                | "Terrain Pulse"
                | "Tera Blast"
                | "Revelation Dance"
                | "Ivy Cudgel"
                | "Raging Bull"
                | "Thousand Arrows"
                | "Aura Wheel"
                | "Judgment"
                | "Multi-Attack"
                | "Techno Blast"
                | "Natural Gift"
                | "Hidden Power"
                | "Shell Side Arm"
                | "Tera Starstorm"
        )
    {
        return None;
    }
    Some(md.ty)
}

// Return only legal untransformed setup options on our turn. For the
// opponent this is a revealed possibility, with their current mask unknown.
// A move is interesting if applying its boosts opens an additional matchup.
fn setup(
    field: &Field,
    team: &[Member],
    foes: &[Member],
    routes: &[Route],
    legal: Option<u16>,
) -> Option<Value> {
    let i = team.iter().position(|p| p.active)?;
    let us = team[i].unit;
    let them = &foes.iter().find(|p| p.active)?.unit;
    if us.ability == abilities::CONTRARY || best(field, them, &us).0.ko > 0. {
        return None;
    }
    us.moves.iter().enumerate().filter_map(|(slot, id)| {
        if legal.is_some_and(|m| m & (1 << (2 * slot)) == 0) {
            return None;
        }
        let md = DEX.move_((*id)?);
        if md.category != MoveCategory::Status || md.target != MoveTarget::User {
            return None;
        }
        let mut boosted = us;
        for (value, step) in boosted.boosts.iter_mut().zip(md.boosts?.stages) {
            *value = (*value + step).clamp(-6, 6);
        }
        let gain = route(field, boosted, foes).targets & !routes[i].targets;
        (gain != 0).then_some((gain, md.name))
    }).max_by_key(|(mask, _)| mask.count_ones())
        .map(|(gain, attack)| json!({"user":team[i].name(), "move":attack, "opens":names(foes, gain)}))
}

fn side(
    field: &Field,
    team: &[Member],
    foes: &[Member],
    tera: bool,
    legal: Option<u16>,
) -> (Value, bool) {
    let routes: Vec<_> = team.iter().map(|p| route(field, p.unit, foes)).collect();
    let primary = choose(&routes, None);
    let backup = choose(&routes, primary);
    let explain = |i: usize| {
        let targets = routes[i].targets;
        // A damage scale for prioritizing chip, never a guarantee of a KO.
        let objectives: Vec<_> = foes
            .iter()
            .enumerate()
            .filter(|(j, p)| p.usable() && targets & (1 << j) == 0)
            .filter_map(|(_, foe)| {
                let (hit, id) = best(field, &team[i].unit, &foe.unit);
                if hit.damage <= 0. || hit.hit <= 0. {
                    return None;
                }
                let spend = (tera && team[i].unit.tera.is_some())
                    .then(|| best(field, &team[i].unit.tera(), &foe.unit).0.damage);
                Some(json!({"target":foe.name(),"knownMove":DEX.move_(id?).name,
                "hpFraction":foe.unit.hp,"estimatedHit":hit.damage,"estimatedHitWithTera":spend,
                "estimatedChipNeeded":(foe.unit.hp-hit.damage).max(0.)}))
            })
            .collect();
        json!({"finisher":team[i].name(),"objectives":objectives, "targets":names(foes, targets),
            "blockers":names(foes, !targets)})
    };
    let mut checks = Vec::new();
    let mut protect = 0u8;
    // Protect a sole favorable response even when it is neither finisher.
    for (j, foe) in foes.iter().enumerate().filter(|(_, p)| p.usable()) {
        let mut answers = routes
            .iter()
            .enumerate()
            .filter(|(_, r)| r.targets & (1 << j) != 0);
        if let Some((i, _)) = answers.next()
            && answers.next().is_none()
        {
            protect |= 1 << i;
        }
        if team.len() < 2 {
            continue;
        }
        for id in foe.unit.moves.iter().flatten() {
            let Some(ty) = fixed_type(*id) else { continue };
            let mut resists = team
                .iter()
                .enumerate()
                .filter(|(_, p)| p.usable() && ty.against_set(p.unit.types).apply(16) < 16);
            if let Some((i, p)) = resists.next()
                && resists.next().is_none()
            {
                protect |= 1 << i;
                let loses = (tera && p.unit.tera.is_some())
                    .then(|| ty.against_set(p.unit.tera().types).apply(16) >= 16);
                checks.push(json!({"answer":p.name(), "threat":foe.name(),
                    "move":DEX.move_(*id).name, "teraWouldLoseResistance":loses}));
            }
        }
    }
    let opportunity = setup(field, team, foes, &routes, legal);
    let pivotal = team.iter().filter(|p| p.usable()).count() == 1
        || opportunity.is_some()
        || team.iter().enumerate().any(|(i, p)| {
            p.active && (protect & (1 << i) != 0 || primary == Some(i) && backup.is_none())
        });
    // A sacrifice candidate is a diagnostic only. Keep the last hazard
    // control and revival resources even if they lose a direct exchange.
    let expendable = team
        .iter()
        .enumerate()
        .filter(|(i, p)| {
            p.usable()
                && !(p.active && opportunity.is_some())
                && Some(*i) != primary
                && Some(*i) != backup
                && protect & (1 << i) == 0
                && !p.unit.moves.iter().flatten().any(|m| {
                    matches!(
                        *m,
                        moves::DEFOG
                            | moves::RAPID_SPIN
                            | moves::MORTAL_SPIN
                            | moves::TIDY_UP
                            | moves::COURT_CHANGE
                            | moves::REVIVAL_BLESSING
                    )
                })
        })
        .min_by(|(i, a), (j, b)| {
            routes[*i]
                .targets
                .count_ones()
                .cmp(&routes[*j].targets.count_ones())
                .then(a.unit.hp.total_cmp(&b.unit.hp))
        });
    let sacrifice = expendable
        .filter(|_| legal.is_some() && primary.is_some() && team.len() > 1)
        .map(|(_, p)| p.name());
    (
        json!({
            "primary":primary.map(explain), "backup":backup.map(explain),
            "checks":checks, "soleAnswers":names(team, protect),
            "setup":opportunity, "sacrificeCandidate":sacrifice, "teraAvailable":tera,
            "noKnownAttack": team.iter().filter(|p| p.unit.moves.iter().flatten().all(|id|
                DEX.move_(*id).category == MoveCategory::Status)).map(Member::name).collect::<Vec<_>>(),
            "entryRisk":team.iter().filter(|p| !p.usable()).map(Member::name).collect::<Vec<_>>(),
        }),
        pivotal,
    )
}

pub(super) fn identify(ctx: &ViewCtx<'_>, mask: u16) -> Plan {
    let field = Field::from_view(ctx);
    let mut incomplete = false;
    let mut ambiguous = !crate::protocol::is_constructed(ctx.tables.format);
    let teams = [0, 1].map(|k| {
        let mut team = Vec::new();
        incomplete |= ctx.mons[k].iter().filter(|m| m.present()).count() < 6;
        for mon in ctx.mons[k]
            .iter()
            .filter(|m| m.present() && !m.is_fainted())
        {
            if mon.types(ctx.tables).is_none_or(|t| t.added.is_some())
                || mon.active.is_some_and(|a| a.transformed.is_some())
                || matches!(
                    mon.species(),
                    Some(species::ZOROARK | species::ZOROARK_HISUI)
                )
            {
                ambiguous = true;
                continue;
            }
            let mut unit = Unit::read(mon, ctx.tables);
            // Unit::read may fill moves and Tera from a common set. Only
            // report moves this seat knows. Damage uses its estimated stats.
            unit.tera = mon.tera_type(ctx.tables);
            unit.moves = mon.moves().map(|slot| {
                if slot.pp == Some(0) {
                    None
                } else {
                    slot.slot.id()
                }
            });
            incomplete |= unit.moves.contains(&None);
            if !mon.is_active() {
                unit.hp = (unit.hp - field.entry(unit)).max(0.);
            }
            team.push(Member {
                unit,
                active: mon.is_active(),
            });
        }
        team
    });
    if ambiguous || teams.iter().any(Vec::is_empty) {
        return Plan {
            pivotal: false,
            sides: [Value::Null, Value::Null],
            incomplete: true,
        };
    }
    let mut pivotal = false;
    let sides = [0, 1].map(|k| {
        let gimmick_ready = if ctx.tables.mechanics == pikapro::Mechanics::Champions {
            !ctx.sides[k].mega_used
        } else {
            !ctx.sides[k].tera_used
        };
        let (out, important) = side(
            &field,
            &teams[k],
            &teams[1 - k],
            gimmick_ready,
            (k == 0).then_some(mask),
        );
        pivotal |= important;
        out
    });
    Plan {
        pivotal,
        sides,
        incomplete,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::data::{AbilityId, SpeciesId};

    const FIELD: Field = Field {
        weather: None,
        terrain: None,
        trick: false,
        guards: [[0; 15]; 2],
        lost: [0; 2],
    };

    fn member(side: usize, id: SpeciesId, known: &[MoveId]) -> Member {
        let types = DEX.species(id).types;
        Member {
            active: true,
            unit: Unit {
                side,
                id,
                level: 100,
                hp: 1.,
                original: types,
                types,
                tera: None,
                used: false,
                stats: [300., 200., 200., 200., 200., 200.],
                boosts: [0; 7],
                ability: AbilityId::NONE,
                item: None,
                moves: std::array::from_fn(|i| known.get(i).copied()),
                status: pikapro_view::StatusKind::None,
                effects: Default::default(),
                last: None,
                turns: 1,
            },
        }
    }

    #[test]
    fn unrevealed_moves_tera_and_battle_seed_do_not_change_plan() {
        use pikapro::{Battle, BattleOptions, Choice, Format, PokemonSet, Seed, SideId, Team};
        use pikapro_rl::tables::Tables;
        use pikapro_view::{OwnOverlay, OwnTeam, PlayerView, PublicTracker};
        let observe = |seed, hidden, tera| {
            let format = Format::gen9_ou();
            let tables = Tables::for_format(&format);
            let mut tracker = PublicTracker::for_format(&format);
            let team = |attack, ty| {
                Team::new(vec![
                    PokemonSet::new(species::GARCHOMP)
                        .with_moves(&[attack])
                        .with_tera_type(ty),
                    PokemonSet::new(species::DRAGONITE).with_moves(&[moves::DRAGON_DANCE]),
                    PokemonSet::new(species::HEATRAN).with_moves(&[moves::LAVA_PLUME]),
                    PokemonSet::new(species::CORVIKNIGHT).with_moves(&[moves::ROOST]),
                    PokemonSet::new(species::CHANSEY).with_moves(&[moves::SOFT_BOILED]),
                    PokemonSet::new(species::GREAT_TUSK).with_moves(&[moves::RAPID_SPIN]),
                ])
            };
            let teams = [team(moves::EARTHQUAKE, Type::Ground), team(hidden, tera)];
            let mut own = OwnTeam::from_team(&teams[0], &format);
            let mut battle =
                Battle::new(format, teams, BattleOptions::new(Seed::fast(seed))).unwrap();
            for seat in SideId::BOTH {
                battle
                    .submit(seat, Choice::team(&[0, 1, 2, 3, 4, 5]))
                    .unwrap();
            }
            for event in battle.drain_events() {
                tracker.apply(&event);
            }
            let overlay = OwnOverlay::from_battle(&battle, SideId::P1);
            own.observe(&overlay);
            let view = PlayerView::new(SideId::P1, &tracker, &overlay).with_team(&own);
            let ctx = ViewCtx::new(&view, &tables);
            let info = super::super::Information {
                ctx: &ctx,
                mask: 3,
                history: &[],
                mid_turn: false,
                seed: 1913,
                start: std::time::Instant::now(),
                budget_ms: 1000,
            };
            let opt = super::super::Options::parse(&[
                "--reasoning".into(),
                "--nodes".into(),
                "240".into(),
                "--worlds".into(),
                "3".into(),
                "--inspect".into(),
            ])
            .unwrap();
            let answer = super::super::consider(&info, &opt, &super::super::Heuristic).unwrap();
            assert_eq!(answer["reasoning"]["status"], "estimated");
            assert_eq!(answer["reasoning"]["levelKWorlds"], 3);
            answer
        };
        let first = observe(7, moves::EARTHQUAKE, Type::Fire);
        assert!(first["plan"]["us"]["primary"].is_object(), "{first}");
        assert_eq!(first["plan"]["us"]["checks"], json!([]));
        assert_eq!(
            first["plan"]["them"]["noKnownAttack"]
                .as_array()
                .unwrap()
                .len(),
            6
        );
        assert_eq!(first, observe(41, moves::IRON_HEAD, Type::Steel));
    }

    #[test]
    fn alternate_route_addresses_primary_blocker() {
        let routes = [
            Route {
                targets: 3,
                pressure: 1.,
            },
            Route {
                targets: 3,
                pressure: 0.9,
            },
            Route {
                targets: 4,
                pressure: 0.1,
            },
        ];
        let primary = choose(&routes, None);
        assert_eq!(primary, Some(0));
        assert_eq!(choose(&routes, primary), Some(2));
        assert_eq!(choose(&[Route::default()], None), None);
    }

    #[test]
    fn replan_on_reveal_tera_and_entry_risk() {
        let mut team = [
            member(0, species::DRAGONITE, &[]),
            member(0, species::HEATRAN, &[]),
        ];
        team[1].active = false;
        team[0].unit.tera = Some(Type::Normal);
        let mut foe = member(1, species::GARCHOMP, &[]);
        let before = side(&FIELD, &team, &[foe], true, Some(0)).0;
        assert_eq!(before["checks"], json!([]));
        foe.unit.moves[0] = Some(moves::EARTHQUAKE);
        let (after, pivotal) = side(&FIELD, &team, &[foe], true, Some(0));
        assert!(pivotal);
        assert_eq!(after["soleAnswers"], json!(["Dragonite"]));
        assert_eq!(after["checks"][0]["teraWouldLoseResistance"], true);
        let mut used = team;
        used[0].unit = used[0].unit.tera();
        assert_eq!(
            side(&FIELD, &used, &[foe], false, Some(0)).0["checks"],
            json!([])
        );
        team[0].active = false;
        team[1].active = true;
        team[0].unit.hp = 0.;
        let later = side(&FIELD, &team, &[foe], true, Some(0)).0;
        assert_eq!(later["entryRisk"], json!(["Dragonite"]));
        assert_eq!(later["checks"], json!([]));
    }

    #[test]
    fn setup_needs_legal_move_added_coverage_and_no_visible_ko() {
        let mut our = member(0, species::MEW, &[moves::SWORDS_DANCE, moves::TACKLE]);
        let them = member(1, species::MEW, &[moves::TACKLE]);
        let window =
            |ours, mask| side(&FIELD, &[ours], &[them], true, Some(mask)).0["setup"].clone();
        assert_eq!(window(our, 1)["opens"], json!(["Mew"]));
        assert!(window(our, 4).is_null());
        our.unit.boosts[0] = 6;
        assert!(window(our, 1).is_null());
        our.unit.boosts[0] = 0;
        our.unit.hp = 0.01;
        assert!(window(our, 1).is_null());
    }

    #[test]
    fn protect_remaining_attacker_and_revival() {
        let mut team = [
            member(0, species::MEW, &[moves::TACKLE]),
            member(0, species::PAWMOT, &[moves::REVIVAL_BLESSING]),
            member(0, species::CHANSEY, &[]),
        ];
        team[1].active = false;
        team[2].active = false;
        let foe = member(1, species::MEW, &[]);
        let candidate = |team: &[Member]| {
            side(&FIELD, team, &[foe], true, Some(1)).0["sacrificeCandidate"].clone()
        };
        assert_eq!(candidate(&team), "Chansey");
        assert!(candidate(&team[..2]).is_null());
        assert!(candidate(&team[..1]).is_null());
    }
}
