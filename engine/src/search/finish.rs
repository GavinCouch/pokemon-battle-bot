//! Small-team sweep potential. This is a leaf feature, never a terminal
//! verdict. The board is one posterior draw from the player's observations.
use crate::{
    damage::{Field, Unit, estimate},
    evaluate::unit,
};
use pikapro::{
    Battle, Gimmick,
    data::{
        MoveCategory, MoveFlags, MoveId,
        gen9::{DEX, moves as m},
    },
};
use pikapro_view::{PublicVolatiles as V, StatusKind};

fn available(u: &Unit) -> f32 {
    if u.hp <= 0. || u.effects.has(V::MUST_RECHARGE) {
        return 0.;
    }
    match u.status {
        StatusKind::Paralysis => 0.75,
        StatusKind::Sleep | StatusKind::Freeze => 0.,
        _ => 1.,
    }
}

fn repeatable(id: MoveId) -> bool {
    let md = DEX.move_(id);
    md.category != MoveCategory::Status
        && !md.flags.contains(MoveFlags::CHARGE)
        && !md.flags.contains(MoveFlags::RECHARGE)
        && !matches!(
            id,
            m::EXPLOSION
                | m::SELF_DESTRUCT
                | m::FINAL_GAMBIT
                | m::MISTY_EXPLOSION
                | m::U_TURN
                | m::VOLT_SWITCH
                | m::FLIP_TURN
                | m::FIRST_IMPRESSION
                | m::FAKE_OUT
        )
}

// Estimate the chance to score the KO before a damaging reply. The
// opponent may use a weaker priority move rather than its strongest attack.
fn race(f: &Field, u: &Unit, v: &Unit, id: MoveId) -> f32 {
    if v.hp <= 0. {
        return 1.;
    }
    let attack = estimate(f, u, v, id);
    if attack.ko <= 0. {
        return 0.;
    }
    let mut denied = 0.0_f32;
    let initiative = u.before(v, f);
    for response in v.moves.iter().flatten().copied() {
        if DEX.move_(response).category == MoveCategory::Status {
            continue;
        }
        let hit = estimate(f, v, u, response);
        let first = if hit.priority == attack.priority {
            1. - initiative
        } else {
            f32::from(u8::from(hit.priority > attack.priority))
        };
        // Nonlethal chip is a liability against the next defender, too.
        let chip = hit.expected(u.hp) / u.hp;
        denied = denied.max(first * available(v) * (0.8 * hit.ko + 0.2 * chip));
    }
    let conditional = if matches!(id, m::SUCKER_PUNCH | m::THUNDERCLAP) {
        0.7
    } else {
        1.
    };
    (conditional * attack.ko * available(u) * (1. - denied)).clamp(0., 1.)
}

fn finish(f: &Field, u: &Unit, foes: &[Unit]) -> f32 {
    if available(u) == 0. || foes.is_empty() {
        return 0.;
    }
    let options = u
        .moves
        .iter()
        .flatten()
        .copied()
        .filter(|id| repeatable(*id));
    if u.choice() {
        // A Choice user must clear the entire opposing team with one move.
        return options
            .map(|id| foes.iter().map(|v| race(f, u, v, id)).product::<f32>())
            .fold(0., f32::max);
    }
    let mut p = 1.;
    for v in foes {
        let best = options
            .clone()
            .map(|id| race(f, u, v, id))
            .fold(0., f32::max);
        if best == 0. {
            return 0.;
        }
        p *= best;
    }
    p
}

fn combine(value: f32, ours: f32, theirs: f32) -> f32 {
    // Contract toward zero influence at either extreme. The function is
    // monotone in the input evaluation and antisymmetric under seat swap.
    value + 0.16 * (1. - value * value) * (ours - theirs)
}

pub(super) fn adjust(b: &Battle, value: f32) -> f32 {
    let sides = &b.state().sides;
    let counts = sides
        .each_ref()
        .map(|side| side.team.iter().filter(|p| p.hp > 0).count());
    if counts.iter().any(|&n| !(1..=3).contains(&n)) || counts == [1, 1] {
        return value;
    }
    let field = Field::from_battle(b);
    // Fixed arrays keep the per-leaf feature independent of heap allocation.
    let mut active = [None; 2];
    let teams: [[_; 3]; 2] = std::array::from_fn(|k| {
        let mut members = sides[k].team.iter().enumerate().filter(|(_, p)| p.hp > 0);
        let mut row = [unit(&sides[k].team[0], k); 3];
        for (index, slot) in row.iter_mut().enumerate().take(counts[k]) {
            let (i, p) = members.next().unwrap();
            *slot = unit(p, k);
            if sides[k].active[0].map(usize::from) == Some(i) {
                active[k] = Some(index);
                // A known lock may survive even during a pivot request.
                let counters = &p.volatile_counters;
                let item_lock = p
                    .volatiles
                    .has(pikapro::state::Volatiles::CHOICE_LOCK)
                    .then_some(counters.choice_lock);
                if slot.choice()
                    && let Some(locked) = item_lock.or(counters.ability_state.choice_lock)
                {
                    for entry in &mut slot.moves {
                        *entry = entry.filter(|&id| id == locked);
                    }
                }
            } else {
                slot.hp = (slot.hp - field.entry(*slot)).max(0.);
            }
        }
        row
    });
    let scores: [f32; 2] = std::array::from_fn(|k| {
        let foes = &teams[1 - k][..counts[1 - k]];
        let reserve = if active[k].is_some() { 0.6 } else { 1. };
        let best = teams[k][..counts[k]]
            .iter()
            .enumerate()
            .map(|(i, u)| {
                let enter = if Some(i) == active[k] { 1. } else { reserve };
                enter * finish(&field, u, foes)
            })
            .fold(0., f32::max);
        if sides[1 - k].gimmicks_used.contains(Gimmick::Terastallize) {
            best
        } else {
            0.55 * best
        }
    });
    combine(value, scores[0], scores[1])
}

#[cfg(test)]
mod tests {
    use super::super::tests::duel;
    use super::*;
    use crate::evaluate::Analysis;
    use pikapro::data::gen9::items as i;
    #[test]
    fn finishing_adjustment_is_bounded_antisymmetric_and_never_moves_terminals() {
        for v in [-1., -0.8, -0.1, 0., 0.4, 0.99, 1.] {
            for p in [0., 0.5, 1.] {
                let a = combine(v, p, 0.);
                assert!((v..=1.).contains(&a));
                assert_eq!(a, -combine(-v, 0., p));
                assert_eq!(combine(v, p, p), v);
                if v.abs() == 1. {
                    assert_eq!(a, v);
                }
            }
        }
    }
    #[test]
    fn a_single_foe_and_attacker_keep_the_original_evaluation() {
        assert_eq!(adjust(&duel(m::DARK_PULSE, 100), 0.25), 0.25);
        for id in [
            m::EXPLOSION,
            m::SOLAR_BEAM,
            m::HYPER_BEAM,
            m::FAKE_OUT,
            m::U_TURN,
        ] {
            assert!(!repeatable(id));
        }
    }
    #[test]
    fn a_choice_lock_cannot_combine_moves_against_two_immunities() {
        use pikapro::data::{Type, TypeSet};
        let b = duel(m::DARK_PULSE, 100);
        let a = Analysis::new(&b);
        let [mut user, mut first] = a.current;
        user.moves = [Some(m::PSYCHIC), Some(m::EARTHQUAKE), None, None];
        first.hp = 0.01;
        first.types = TypeSet::mono(Type::Flying);
        let mut second = first;
        second.types = TypeSet::mono(Type::Dark);
        let foes = [first, second];
        assert!(finish(&a.field, &user, &foes) > 0.9);
        user.item = Some(i::CHOICE_SCARF);
        assert_eq!(finish(&a.field, &user, &foes), 0.);
        user.item = None;
        user.hp = 0.;
        assert_eq!(finish(&a.field, &user, &foes), 0.);
    }

    #[test]
    fn priority_and_trick_room_change_the_race_against_a_faster_foe() {
        let b = duel(m::DARK_PULSE, 100);
        let mut a = Analysis::new(&b);
        let [mut u, mut v] = a.current;
        u.hp = 0.01;
        v.hp = 0.01;
        u.moves = [Some(m::DARK_PULSE), Some(m::EXTREME_SPEED), None, None];
        assert!(race(&a.field, &u, &v, m::DARK_PULSE) > 0.99);
        a.field.trick = true;
        assert!(race(&a.field, &u, &v, m::DARK_PULSE) < 0.01);
        assert!(race(&a.field, &u, &v, m::EXTREME_SPEED) > 0.99);
        v.status = StatusKind::Sleep;
        assert!(race(&a.field, &u, &v, m::DARK_PULSE) > 0.99);
        u.status = StatusKind::Paralysis;
        assert!((race(&a.field, &u, &v, m::EXTREME_SPEED) - 0.75).abs() < 0.01);
    }

    #[test]
    fn the_optional_leaf_feature_leaves_root_exploration_controls_unchanged() {
        use super::super::Options;
        assert!(!Options::default().finishing_lines);
        let opt = Options::parse(&["--focus-replies".into(), "--finishing-lines".into()]).unwrap();
        assert!(opt.finishing_lines && opt.focus_replies);
        assert_eq!(opt.exploration, Options::default().exploration);
    }
}
