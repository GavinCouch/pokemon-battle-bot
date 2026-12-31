//! Detect a player who repeatedly attacks and seldom changes plans.
//! The prior and increments are heuristic. They never exclude a strategic
//! response from every sample or carry behavior across games.
use super::{Legal, indices};
use pikapro::{
    Battle, Request, SideId,
    data::{MoveCategory, gen9::DEX},
};

pub(super) fn count(history: &[String], foe: SideId, worlds: usize) -> usize {
    if worlds <= 1 {
        return 0;
    }
    let prefix = if foe == SideId::P2 { "p2a:" } else { "p1a:" };
    let mut odds: f32 = -4.6;
    let mut attacks = 0;
    let mut previous = None;
    let mut pending = false;
    for line in history {
        let mut parts = line.split('|').skip(1);
        let kind = parts.next().unwrap_or("");
        match kind {
            "turn" => {
                pending = true;
                continue;
            }
            "upkeep" => {
                pending = false;
                continue;
            }
            _ => {}
        }
        if !parts.next().is_some_and(|p| p.starts_with(prefix)) {
            continue;
        }
        match kind {
            "move" if pending && !line.contains("[from]") => {
                pending = false;
                let Some(id) = parts.next().and_then(|m| DEX.move_by_name(m)) else {
                    continue;
                };
                let data = DEX.move_(id);
                if data.category == MoveCategory::Status {
                    odds -= 3.8;
                } else {
                    attacks += 1;
                    odds += if previous == Some(id) {
                        1.05
                    } else if previous.is_none() {
                        0.52
                    } else {
                        -2.65
                    };
                }
                previous = Some(id);
            }
            "switch" | "drag" | "faint" => {
                // Replacements after a faint and pivots do not count.
                if kind == "switch" && pending && !line.contains("[from]") {
                    odds -= 3.0;
                }
                previous = None;
                pending = false;
            }
            "cant" => pending = false,
            "-terastallize" | "-mega" => odds -= 6.5,
            _ => {}
        }
        odds = odds.clamp(-12., 4.);
    }
    if attacks < 5 || odds < -1.75 {
        return 0;
    }
    let weight = 1. / (1. + (-odds).exp());
    ((worlds as f32 * weight).round() as usize).min(worlds - 1)
}

// In an attack-focused sample, prefer the previously seen attack if
// still legal. For a new attacker, try a high base power move. Forced
// replacements, passes and uncertain status-only sets retain full search.
pub(super) fn predictable(b: &Battle, legal: Legal) -> Legal {
    if b.request(SideId::P2) != Request::Move {
        return legal;
    }
    let mon = &b.state().sides[1].team[0];
    let mut best = None;
    for a in indices(legal & 0x55) {
        let Some(m) = mon.moves.get(a / 2) else {
            continue;
        };
        let data = DEX.move_(m.id);
        if data.category == MoveCategory::Status {
            continue;
        }
        if mon.last_move == Some(m.id) {
            return 1 << a;
        }
        if best.is_none_or(|(score, _)| data.base_power > score) {
            best = Some((data.base_power, a));
        }
    }
    best.map_or(legal, |(_, a)| 1 << a)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn must_see_repeated_attacks_and_reconsider_after_a_change() {
        let mut events = Vec::new();
        for i in 1..=8 {
            events.push(format!("|turn|{i}"));
            events.push("|move|p1a: A|Calm Mind|p1a: A".into());
            events.push("|move|p2a: B|Matcha Gotcha|p1a: A".into());
            events.push("|upkeep".into());
            if i < 5 {
                assert_eq!(count(&events, SideId::P2, 8), 0);
            }
        }
        assert_eq!(count(&events, SideId::P2, 8), 7);
        assert_eq!(count(&events, SideId::P2, 1), 0);
        assert_eq!(count(&events, SideId::P1, 8), 0);
        events.extend(
            [
                "|turn|9",
                "|-terastallize|p2a: B|Steel",
                "|move|p2a: B|Calm Mind|p2a: B",
            ]
            .map(String::from),
        );
        assert_eq!(count(&events, SideId::P2, 8), 0);
    }
}
