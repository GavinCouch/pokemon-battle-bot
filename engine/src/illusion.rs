//! Infer a possible Illusion from moves shown during the current stay.
//! Only the optional engine-side tracker receives inferred identities.
//! Never amend the referee's events, requests or list of legal choices.
use crate::priors::Evidence;
use pikapro::data::{
    MoveId, SpeciesId,
    gen9::{DEX, species as s},
};
use pikapro::{Gender, SideId};
use pikapro_rl::{encode::ViewCtx, session::ChannelSession};
use pikapro_view::PublicTracker;

const FORMS: [SpeciesId; 2] = [s::ZOROARK, s::ZOROARK_HISUI];

fn allows(species: SpeciesId, id: MoveId) -> Option<bool> {
    let proof = Evidence {
        species,
        ..Default::default()
    };
    Some(
        proof
            .bucket()?
            .sets
            .iter()
            .any(|(set, _)| set.moves.contains(&id)),
    )
}

// Wait for a direct, incompatible move. Never use an absent combination
// alone: a rare combination can be missing from a finite sample of teams.
fn identify(
    shown: SpeciesId,
    foe: SideId,
    history: &[String],
    known: Option<SpeciesId>,
) -> Option<SpeciesId> {
    let seat = if foe == SideId::P1 { "p1a:" } else { "p2a:" };
    let mut possible = FORMS.map(|id| known.is_none_or(|k| k == id));
    let mut conflict = false;
    for line in history.iter().rev() {
        let mut fields = line.split('|').skip(1);
        let kind = fields.next().unwrap_or("");
        if !fields.next().is_some_and(|s| s.starts_with(seat)) {
            continue;
        }
        match kind {
            "switch" | "drag" => break,
            "replace" | "-transform" | "detailschange" | "-formechange" | "-endability"
            | "faint" => return None,
            "move" if !line.contains("[from]") => {
                let id = DEX.move_by_name(fields.next()?)?;
                conflict |= !allows(shown, id)?;
                for (i, form) in FORMS.iter().enumerate() {
                    possible[i] &= allows(*form, id)?;
                }
                if !possible.contains(&true) {
                    return None;
                }
            }
            _ => {}
        }
    }
    match (conflict, possible) {
        (true, [true, false]) => Some(FORMS[0]),
        (true, [false, true]) => Some(FORMS[1]),
        _ => None,
    }
}

fn hypothesis(
    ctx: &ViewCtx<'_>,
    history: &[String],
) -> Option<(SpeciesId, u8, Option<u8>, Gender)> {
    if ctx.tables.format != "gen9randombattle" {
        return None;
    }
    let foe = ctx.active_in(1, 0)?;
    let active = foe.active?;
    let shown = foe.species()?;
    if foe.is_fainted()
        || active.transformed.is_some()
        || FORMS.contains(&shown)
        || matches!(shown, s::DITTO | s::SMEARGLE)
    {
        return None;
    }
    let last = active.last_move?;
    if !allows(FORMS[0], last)? && !allows(FORMS[1], last)? {
        return None;
    }
    let seat = ctx.view.me.foe();
    let known = ctx.mons[1]
        .iter()
        .find(|m| m.species().is_some_and(|id| FORMS.contains(&id)));
    if known.is_some_and(|p| p.is_fainted()) {
        return None;
    }
    let id = identify(shown, seat, history, known.and_then(|p| p.species()))?;
    let proof = Evidence {
        species: id,
        ..Default::default()
    };
    let level = proof.bucket()?.sets.first()?.0.level;
    if known.is_none() && ctx.sides[1].mons.len() >= ctx.sides[1].team_size as usize {
        return None;
    }
    Some((
        id,
        level,
        known.map(|m| m.row),
        known.map_or(Gender::Genderless, |m| m.gender()),
    ))
}

/// A real reveal during the same visit always takes precedence. Only at
/// departure attribute this visit to the inferred attacker so a returning
/// teammate does not retain the attacker's moves or the wrong HP.
pub fn feed(channel: &mut ChannelSession, events: &[String], begin: usize) {
    let seat = if channel.view().me == SideId::P1 {
        "p2a:"
    } else {
        "p1a:"
    };
    for (i, line) in events.iter().enumerate().skip(begin) {
        if (line.starts_with("|switch|") || line.starts_with("|drag|"))
            && line
                .split('|')
                .nth(2)
                .is_some_and(|who| who.starts_with(seat))
            && let Some((id, level, _, gender)) = hypothesis(&channel.view_ctx(), &events[..i])
        {
            let name = DEX.species(id).name;
            let detail = match gender {
                Gender::Male => ", M",
                Gender::Female => ", F",
                Gender::Genderless => "",
            };
            channel.feed(&format!("|replace|{seat} Zoroark|{name}, L{level}{detail}"));
        }
        channel.feed_many(std::slice::from_ref(line));
    }
}

/// While the attacker is still in, keep the projected board separate so
/// the next observation can revise the hypothesis.
pub fn project(ctx: &ViewCtx<'_>, history: &[String]) -> Option<Box<PublicTracker>> {
    let (id, level, known, gender) = hypothesis(ctx, history)?;
    let seat = ctx.view.me.foe();
    let mut public = Box::new(*ctx.view.public);
    let side = &mut public.sides[seat.index()];
    let row = if let Some(row) = known {
        row
    } else {
        if side.mons.len() >= side.team_size as usize || side.mons.is_full() {
            return None;
        }
        let row = side.mons.len() as u8;
        side.mons.push(Default::default());
        row
    };
    public.unmask(seat, 0, row, id, level, gender);
    Some(public)
}

pub fn projected<'a>(ctx: &ViewCtx<'a>, public: &'a PublicTracker) -> ViewCtx<'a> {
    let mut view = ctx.view;
    view.public = public;
    ViewCtx::new(&view, ctx.tables)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guess(text: &str) -> Option<SpeciesId> {
        let history = text.lines().map(String::from).collect::<Vec<_>>();
        identify(s::EXCADRILL, SideId::P2, &history, None)
    }

    // A provisional identity has no gender until a real reveal. On
    // subsequent visits it must reuse the known row, including on P1.
    #[test]
    fn exactly_one_row_before_and_after_a_real_reveal() {
        use pikapro_rl::session::SessionOptions;
        for (me, seat, detail, gender) in [
            (SideId::P1, "p2a", "M", Gender::Male),
            (SideId::P2, "p1a", "F", Gender::Female),
        ] {
            let mut channel =
                ChannelSession::new("gen9randombattle", SessionOptions::default()).unwrap();
            channel.set_side(me);
            channel.flush();
            channel.feed("|teamsize|p1|6");
            channel.feed("|teamsize|p2|6");
            channel.feed("|turn|1");
            let mut history = Vec::new();
            let mut apply = |channel: &mut ChannelSession, visit: &[&str]| {
                let first = history.len();
                history.extend(visit.iter().map(|line| {
                    line.replace("SEAT", seat)
                        .replace("FOE", if seat == "p1a" { "p2a" } else { "p1a" })
                        .replace("SEX", detail)
                }));
                feed(channel, &history, first);
            };
            let disguised = [
                "|switch|SEAT: Excadrill|Excadrill, L81, M|100/100",
                "|move|SEAT: Excadrill|Dark Pulse|FOE: Slowking",
                "|switch|SEAT: Slowking|Slowking, L88, M|100/100",
            ];
            apply(&mut channel, &disguised);
            let check = |channel: &mut ChannelSession, expected| {
                let ctx = channel.view_ctx();
                assert_eq!(ctx.sides[1].mons.len(), 3);
                let z = ctx.mons[1]
                    .iter()
                    .find(|m| m.species() == Some(s::ZOROARK))
                    .unwrap();
                assert_eq!(z.gender(), expected);
            };
            check(&mut channel, Gender::Genderless);
            apply(
                &mut channel,
                &[
                    "|switch|SEAT: Excadrill|Excadrill, L81, M|100/100",
                    "|replace|SEAT: Zoroark|Zoroark, L83, SEX",
                    "|switch|SEAT: Slowking|Slowking, L88, M|100/100",
                ],
            );
            check(&mut channel, gender);
            apply(&mut channel, &disguised);
            check(&mut channel, gender);
        }
    }

    #[test]
    fn wait_for_unique_direct_evidence_on_the_right_side() {
        assert_eq!(
            guess("|move|p2a: Drill|Bitter Malice|p1a: Target"),
            Some(s::ZOROARK_HISUI)
        );
        assert_eq!(
            guess("|move|p2a: Drill|Dark Pulse|p1a: Target"),
            Some(s::ZOROARK)
        );
        assert_eq!(guess("|move|p1a: Me|Bitter Malice|p2a: Drill"), None);
        assert_eq!(guess("|move|p2a: Drill|Nasty Plot|p2a: Drill"), None);
        assert_eq!(
            guess("|move|p2a: Drill|Bitter Malice|p1a: Target|[from] Sleep Talk"),
            None
        );
        assert_eq!(
            guess(
                "|move|p2a: Drill|Bitter Malice|p1a: Target\n|switch|p2a: Drill|Excadrill|100/100"
            ),
            None
        );
        assert_eq!(
            guess(
                "|-transform|p2a: Ditto|p1a: Zoroark\n|move|p2a: Ditto|Bitter Malice|p1a: Target"
            ),
            None
        );
        assert_eq!(
            guess(
                "|move|p2a: Drill|Earthquake|p1a: Target\n|move|p2a: Drill|Dark Pulse|p1a: Target"
            ),
            None
        );
    }
}
