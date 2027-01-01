//! Translate a player's information into fresh hypotheses. None of these
//! functions can access the match simulator, its seed, or the rival's JSON.
use crate::damage::{Field, Unit, estimate};
use crate::priors::{Evidence, priors};
use pikapro::data::{
    SpeciesId, Stats,
    gen9::{DEX, abilities as a, items as i, moves as m},
};
use pikapro::state::{
    Boosts, FutureMove, PseudoWeather, SideCondition, SlotCondition, SwitchFlag, Volatiles as V,
    Wish,
};
use pikapro::{
    Battle, BattleRng, BattleState, Format, Gimmick, Investment, PokemonSet, PokemonState,
    Position, Request, Seed, SideId, Status, Team, TeamError,
};
use pikapro_rl::encode::{MonRef, ViewCtx};
use pikapro_view::{ItemState, OwnMoves, OwnRequest, PublicVolatiles as P, StatusKind};

fn unit(rng: &mut BattleRng) -> f32 {
    (rng.next_u32() >> 8) as f32 / 16777216.
}

fn choose(proof: &Evidence, rng: &mut BattleRng) -> PokemonSet {
    let mut mass = 0;
    let mut current = None;
    for (set, count) in proof.candidates() {
        mass += count;
        if rng.random(mass) < *count {
            current = Some(set);
        }
    }
    let id = proof.species;
    current.cloned().unwrap_or_else(|| {
        if proof.champions {
            PokemonSet::new(id)
                .with_level(50)
                .with_ability(pikapro::data::champions::DEX.species(id).abilities.primary)
                .with_investment(Investment::StatPoints(Stats([11; 6])))
        } else {
            PokemonSet::new(id)
                .with_ability(DEX.species(id).abilities.primary)
                .with_investment(Investment::Evs {
                    evs: Stats([85; 6]),
                    ivs: Stats([31; 6]),
                })
        }
    })
}

// Use observed speed order only when both original actors stayed in, used
// equal-priority moves and have no obvious speed-changing effects. Damage
// is a soft likelihood too. A roll outside our estimate is not a proof.
pub(crate) fn likelihood(ctx: &ViewCtx<'_>, other: &MonRef<'_>, set: &PokemonSet) -> f32 {
    let Some(us) = ctx.active_in(0, 0) else {
        return 1.;
    };
    let [our, their] = ctx.sides.map(|s| s.last_turn[0]);
    if !other.is_active()
        || other.is_fainted()
        || us.is_fainted()
        || [other, us]
            .iter()
            .any(|m| m.active.is_none_or(|a| a.turns_active < 2))
        || [our, their]
            .iter()
            .any(|t| t.forced || t.called_by.is_some() || !t.acted())
    {
        return 1.;
    }
    let (Some(first), Some(second)) = (our.move_id, their.move_id) else {
        return 1.;
    };
    let field = Field::from_view(ctx);
    let own = Unit::read(us, ctx.tables);
    let mut foe = Unit::read(other, ctx.tables);
    if crate::protocol::is_constructed(ctx.tables.format) {
        foe.use_spread(set, ctx.tables.dex);
    }
    if other.item() == ItemState::Unknown {
        foe.item = set.item;
    }
    if other.ability().known().is_none() {
        foe.ability = set.ability;
    }
    let incoming = estimate(&field, &foe, &own, second);
    let outgoing = estimate(&field, &own, &foe, first);
    let mut w = 1.;
    if incoming.priority == outgoing.priority
        && own.boosts[4] == 0
        && foe.boosts[4] == 0
        && ![first, second]
            .iter()
            .any(|&id| matches!(id, m::TRICK_ROOM | m::TAILWIND | m::SUCKER_PUNCH))
        && ![own.ability, foe.ability]
            .iter()
            .any(|&id| matches!(id, a::PRANKSTER | a::GALE_WINGS | a::TRIAGE))
        && our.order > 0
        && their.order > 0
    {
        let p = own.before(&foe, &field);
        w *= 0.12 + 0.88 * if our.order < their.order { p } else { 1. - p };
    }
    for (t, dmg) in [(our, outgoing.damage), (their, incoming.damage)] {
        if t.hits != 1 || t.crit || t.dealt[0] < 10 || dmg <= 0. {
            continue;
        }
        let distance = (dmg - t.dealt[0] as f32 * 0.01).abs() / (0.03 + 0.14 * dmg);
        w *= 0.18 + 0.82 * (1. / (1. + distance * distance));
    }
    w
}

// Invert our own Pokémon's exact Showdown stats back into a consistent
// (Nature, Investment) spread so Mega Evolution and mid-battle forme changes
// (e.g. Aegislash, Palafin) recalculate from our real Nature and Stat Points/EVs
// instead of wiping them out with a dummy neutral spread.
fn infer_own_spread(
    dex: &pikapro::data::Dex,
    species: SpeciesId,
    level: u8,
    exact: [u16; 6],
    champions: bool,
) -> (pikapro::data::Nature, Investment) {
    let base = dex.species(species).base_stats;
    if champions {
        let mut best: Option<(u32, u32, pikapro::data::Nature, [u8; 6])> = None;
        for nature in pikapro::data::Nature::ALL {
            let mut sp = [0u8; 6];
            let mut err = 0u32;
            let mut total = 0u32;
            for (idx, stat) in pikapro::data::Stat::ALL.into_iter().enumerate() {
                let target = exact[idx];
                let mut best_s = (u32::MAX, 0u8);
                for cand in 0u8..=32 {
                    let v = pikapro::stats::calc_stat(
                        stat,
                        base[stat],
                        31,
                        pikapro::stats::stat_points_to_evs(cand),
                        level,
                        nature,
                    );
                    let d = target.abs_diff(v) as u32;
                    if d < best_s.0 {
                        best_s = (d, cand);
                        if d == 0 {
                            break;
                        }
                    }
                }
                err += best_s.0;
                sp[idx] = best_s.1;
                total += best_s.1 as u32;
            }
            if total > 66 {
                let mut over = total - 66;
                for v in &mut sp {
                    let cut = (*v as u32).min(over);
                    *v -= cut as u8;
                    over -= cut;
                }
                err += total - 66;
            }
            let key = (err, total);
            if best.is_none_or(|b| key < (b.0, b.1)) {
                best = Some((err, total, nature, sp));
            }
        }
        let (_, _, nature, sp) = best.unwrap();
        (nature, Investment::StatPoints(Stats(sp)))
    } else {
        let mut best: Option<(u32, u32, pikapro::data::Nature, [u8; 6], [u8; 6])> = None;
        for nature in pikapro::data::Nature::ALL {
            let mut evs = [0u8; 6];
            let mut ivs = [31u8; 6];
            let mut err = 0u32;
            let mut total = 0u32;
            for (idx, stat) in pikapro::data::Stat::ALL.into_iter().enumerate() {
                let target = exact[idx];
                let mut best_s = (u32::MAX, 0u8, 31u8);
                let iv_cands: &[u8] = if idx == 1 || idx == 5 { &[31, 0] } else { &[31] };
                for &iv in iv_cands {
                    for step in 0u8..=63 {
                        let ev = step * 4;
                        let v = pikapro::stats::calc_stat(stat, base[stat], iv, ev, level, nature);
                        let d = target.abs_diff(v) as u32;
                        if d < best_s.0 {
                            best_s = (d, ev, iv);
                            if d == 0 {
                                break;
                            }
                        }
                    }
                    if best_s.0 == 0 {
                        break;
                    }
                }
                err += best_s.0;
                evs[idx] = best_s.1;
                ivs[idx] = best_s.2;
                total += best_s.1 as u32;
            }
            if total > 510 {
                let mut over = total - 510;
                for v in &mut evs {
                    let cut = (*v as u32).min(over);
                    *v -= cut as u8;
                    over -= cut;
                }
                err += total - 510;
            }
            let key = (err, total);
            if best.is_none_or(|b| key < (b.0, b.1)) {
                best = Some((err, total, nature, evs, ivs));
            }
        }
        let (_, _, nature, evs, ivs) = best.unwrap();
        (
            nature,
            Investment::Evs {
                evs: Stats(evs),
                ivs: Stats(ivs),
            },
        )
    }
}

fn observed(
    ctx: &ViewCtx<'_>,
    mon: &MonRef<'_>,
    rng: &mut BattleRng,
    clues: Option<crate::evidence::Draw<'_>>,
    taken_items: Option<&std::collections::HashSet<pikapro::data::ItemId>>,
) -> PokemonSet {
    let proof = Evidence::from_mon(mon, ctx.tables.format);
    let mut set = if mon.own {
        let level = if proof.champions {
            50
        } else if proof.level > 0 {
            proof.level
        } else {
            100
        };
        if let Some(exact) = mon.exact_stats() {
            let (nature, investment) =
                infer_own_spread(ctx.tables.dex, proof.species, level, exact, proof.champions);
            PokemonSet::new(proof.species)
                .with_level(level)
                .with_nature(nature)
                .with_investment(investment)
        } else if proof.champions {
            PokemonSet::new(proof.species)
                .with_level(50)
                .with_investment(Investment::StatPoints(Stats([11; 6])))
        } else {
            PokemonSet::new(proof.species).with_investment(Investment::Evs {
                evs: Stats([85; 6]),
                ivs: Stats([31; 6]),
            })
        }
    } else if let Some(set) = clues.and_then(|c| c.sample(mon, rng)) {
        let mut chosen = set;
        if mon.item() == ItemState::Unknown
            && let Some(taken) = taken_items
            && chosen.item.is_some_and(|id| taken.contains(&id))
        {
            for _ in 0..8 {
                let candidate = choose(&proof, rng);
                if candidate.item.is_none_or(|id| !taken.contains(&id)) {
                    chosen = candidate;
                    break;
                }
            }
        }
        chosen
    } else {
        let mut sample = choose(&proof, rng);
        if mon.item() == ItemState::Unknown
            && let Some(taken) = taken_items
            && sample.item.is_some_and(|id| taken.contains(&id))
        {
            for _ in 0..8 {
                let candidate = choose(&proof, rng);
                if candidate.item.is_none_or(|id| !taken.contains(&id)) {
                    sample = candidate;
                    break;
                }
            }
        }
        if mon.is_active() && proof.bucket().is_some_and(|entry| entry.sets.len() > 1) {
            for _ in 0..6 {
                let ok_item = mon.item() != ItemState::Unknown
                    || taken_items.is_none_or(|taken| {
                        sample.item.is_none_or(|id| !taken.contains(&id))
                    });
                if ok_item && unit(rng) < likelihood(ctx, mon, &sample) {
                    break;
                }
                sample = choose(&proof, rng);
            }
        }
        sample
    };
    set.species = proof.species;
    set.level = mon.level().clamp(1, 100);
    set.gender = Some(mon.gender());
    set.ability = mon.ability().known().unwrap_or(set.ability);
    set.item = match mon.item() {
        ItemState::Unknown => set.item,
        ItemState::Known(id) => Some(id),
        _ => None,
    };
    set.tera_type = if proof.champions {
        None
    } else {
        DEX.species(set.species)
            .required_tera_type
            .map(|ty| ty.ty())
            .or(mon.tera_type(ctx.tables))
            .or(set.tera_type)
    };
    let guesses = set.moves;
    set.moves.clear();
    for id in proof
        .moves
        .into_iter()
        .flatten()
        .chain(guesses.iter().copied())
    {
        if set.moves.len() < 4 && !set.moves.contains(&id) {
            set.moves.push(id);
        }
    }
    if set.moves.is_empty() {
        set.moves.push(m::STRUGGLE);
    }
    set
}

// A smoothed pairwise co-occurrence approximation. Shrink sparse pair
// counts toward the unconditional marginal to avoid overfitting the sample.
fn partner(team: &[PokemonSet], rng: &mut BattleRng) -> SpeciesId {
    let db = priors();
    let mut pick = None;
    let mut total = 0.;
    for (k, &id) in db.ids.iter().enumerate() {
        if team
            .iter()
            .any(|p| DEX.species(p.species).num == DEX.species(id).num)
        {
            continue;
        }
        let marginal = db.entries[id.index()].as_ref().unwrap().frequency;
        let mut weight = marginal;
        for p in team {
            if let Some(entry) = &db.entries[p.species.index()] {
                let relative = entry.partners[k] / marginal;
                weight *= (0.2 + 0.96 * relative).min(3.);
            }
        }
        total += weight;
        if unit(rng) * total < weight {
            pick = Some(id);
        }
    }
    pick.expect("There are more than six species in the set pool")
}

fn remaining(elapsed: u8, duration: u8) -> u8 {
    duration.saturating_sub(elapsed).max(1)
}

/// Losing an item persists across switches, but its Speed effect does not.
/// Field-triggered Paradox boosts expire even if an item was lost earlier.
#[derive(Clone, Copy, Default)]
pub struct Activation {
    lost_item: bool,
    from_booster: bool,
}

/// Return our field slot first. In singles, a switch or drag starts a new
/// stay. An Illusion reveal ("replace") keeps the same Pokémon in play.
pub fn activations(history: &[String], me: SideId) -> [Activation; 2] {
    let mut slots = [Activation::default(); 2];
    for line in history {
        let mut fields = line.split('|').skip(1);
        let kind = fields.next().unwrap_or_default();
        if !matches!(
            kind,
            "switch" | "drag" | "-activate" | "-item" | "-enditem" | "-endability" | "-ability"
        ) {
            continue;
        }
        let Some(actor) = fields.next() else { continue };
        let side = if actor.starts_with("p1a:") {
            SideId::P1
        } else if actor.starts_with("p2a:") {
            SideId::P2
        } else {
            continue;
        };
        let slot = &mut slots[usize::from(side != me)];
        match kind {
            "switch" | "drag" => *slot = Activation::default(),
            "-enditem" => slot.lost_item = true,
            "-item" | "-endability" | "-ability" => slot.lost_item = false,
            "-activate"
                if matches!(
                    fields.next(),
                    Some("ability: Protosynthesis" | "ability: Quark Drive")
                ) =>
            {
                slot.from_booster = fields.any(|x| x == "[fromitem]");
            }
            _ => {}
        }
    }
    slots
}

fn restore_mon(
    mon: &MonRef<'_>,
    p: &mut PokemonState,
    side: SideId,
    rng: &mut BattleRng,
    activation: Activation,
) {
    if let Some(stats) = mon.exact_stats() {
        p.stats = Stats(stats.map(|v| v.max(1)));
        p.set_stats = p.stats;
    }
    if let Some(id) = mon.base_ability().known() {
        p.base_ability = id;
    }
    p.terastallized = mon.terastallized();
    p.volatile_counters.tera_apparent = p.terastallized;
    let (hp, max) = mon.hp();
    p.hp = if mon.is_fainted() || hp == 0 {
        0
    } else if mon.own {
        hp.min(p.max_hp())
    } else if hp >= max {
        p.max_hp()
    } else {
        // A displayed percentage is rounded up by Showdown. Keep a
        // distribution over the integer HP values in that interval.
        let lo = (hp as u32 - 1) * p.max_hp() as u32 / max as u32 + 1;
        let hi = hp as u32 * p.max_hp() as u32 / max as u32;
        (lo + rng.random(hi.saturating_sub(lo) + 1)) as u16
    };
    p.status = match mon.status() {
        StatusKind::None => Status::None,
        StatusKind::Burn => Status::Burn,
        StatusKind::Poison => Status::Poison,
        StatusKind::Paralysis => Status::Paralysis,
        StatusKind::Freeze => Status::Freeze { turns: 0 },
        StatusKind::Toxic => Status::Toxic {
            counter: mon.status_turns().min(15),
        },
        StatusKind::Sleep => Status::Sleep {
            turns: 1 + rng.random(3u32.saturating_sub(mon.status_turns() as u32).max(1)) as u8,
        },
    };
    let [atk, def, spa, spd, spe, accuracy, evasion] = mon.boosts();
    p.boosts = Boosts {
        atk,
        def,
        spa,
        spd,
        spe,
        accuracy,
        evasion,
    };
    let moves = mon.moves();
    for slot in p.moves.iter_mut() {
        if let Some(info) = moves.iter().find(|s| s.slot.id() == Some(slot.id)) {
            slot.pp = info
                .pp
                .unwrap_or_else(|| slot.max_pp.saturating_sub(info.pp_spent));
            slot.disabled = info.disabled;
        }
    }
    let Some(active) = mon.active else {
        return;
    };
    let seen = active.volatiles;
    let d = active.counters;
    let max_hp = p.max_hp();
    let v = &mut p.volatiles;
    let c = &mut p.volatile_counters;
    p.trapped = mon.request.is_some_and(|r| r.trapped);
    p.last_move = active.last_move;
    p.active_turns = active.turns_active as u16;
    p.active_move_actions = active.turns_active.saturating_sub(1);
    p.protect_counter = d.protect_chain;
    if d.protect_chain > 0 {
        v.set(V::STALL);
        p.stall_turns = 1;
    }
    c.settled = p.active_move_actions > 0;
    c.types = active.types;
    c.added_type = active.added_type;
    if let Some(last) = active.last_move {
        p.last_move_target = Some(DEX.move_(last).target);
        c.last_move_used = Some((last, DEX.move_(last).ty));
    }
    if let Some(id) = active.choice_move.or(active.last_move)
        && p.moves.iter().any(|x| x.id == id)
        && !active.item_received
    {
        if matches!(
            p.item,
            Some(i::CHOICE_SCARF | i::CHOICE_BAND | i::CHOICE_SPECS)
        ) {
            v.set(V::CHOICE_LOCK);
            c.choice_lock = id;
        }
        if p.ability == a::GORILLA_TACTICS {
            c.ability_state.choice_lock = Some(id);
        }
    }
    if p.ability == a::SUPREME_OVERLORD {
        c.ability_state.fallen = d.fallen;
    }
    if p.ability == a::SLOW_START {
        c.ability_state.slow_start = remaining(d.slow_start_turns, 5);
    }
    if activation.lost_item && p.item.is_none() && p.ability == a::UNBURDEN {
        v.set(V::UNBURDEN);
    }
    if let Some(stat) = active.boosted_stat {
        // The simulator indexes only the five boostable stats, starting at Attack.
        c.paradox_stat = stat as u8;
        c.paradox_booster = activation.from_booster;
        v.set(if p.ability == a::QUARK_DRIVE {
            V::QUARK_DRIVE
        } else {
            V::PROTOSYNTHESIS
        });
    }
    for (flag, bit) in [
        (P::SUBSTITUTE, V::SUBSTITUTE),
        (P::LEECH_SEED, V::LEECH_SEED),
        (P::CURSE, V::CURSE),
        (P::YAWN, V::YAWN),
        (P::TAUNT, V::TAUNT),
        (P::CONFUSION, V::CONFUSION),
        (P::PERISH_SONG, V::PERISH_SONG),
        (P::SALT_CURE, V::SALT_CURE),
        (P::INGRAIN, V::INGRAIN),
        (P::AQUA_RING, V::AQUA_RING),
        (P::FOCUS_ENERGY, V::FOCUS_ENERGY),
        // A pivot can request a replacement before these one-turn
        // effects expire. Roost can change a Ground immunity mid-turn.
        (P::ROOST, V::ROOST),
        (P::PROTECT, V::PROTECT),
        (P::ENDURE, V::ENDURE),
        (P::ELECTRIFY, V::ELECTRIFY),
        (P::TAR_SHOT, V::TAR_SHOT),
        (P::MINIMIZE, V::MINIMIZE),
        (P::DEFENSE_CURL, V::DEFENSE_CURL),
        (P::IMPRISON, V::IMPRISON),
        (P::CHARGE, V::CHARGE),
        (P::GLAIVE_RUSH, V::GLAIVE_RUSH),
        (P::ATTRACT, V::ATTRACT),
        (P::UPROAR, V::UPROAR),
        (P::THROAT_CHOP, V::THROAT_CHOP),
        (P::SYRUP_BOMB, V::SYRUP_BOMB),
        (P::STOCKPILE, V::STOCKPILE),
        (P::MAGNET_RISE, V::MAGNET_RISE),
        (P::DESTINY_BOND, V::DESTINY_BOND),
        (P::MUST_RECHARGE, V::MUST_RECHARGE),
        (P::FLASH_FIRE, V::FLASH_FIRE),
        (P::HEAL_BLOCK, V::HEAL_BLOCK),
        (P::TRAPPED, V::TRAPPED),
        (P::SMACK_DOWN, V::SMACK_DOWN),
        (P::PARTIALLY_TRAPPED, V::PARTIALLY_TRAPPED),
        (P::TORMENT, V::TORMENT),
        (P::NO_RETREAT, V::NO_RETREAT),
        (P::ABILITY_SUPPRESSED, V::GASTRO_ACID),
    ] {
        if seen.has(flag) {
            v.set(bit);
        }
    }
    c.attract_by = (side.foe(), 0);
    c.uproar = remaining(d.uproar_turns, 3);
    c.throat_chop = remaining(d.throat_chop_turns, 2);
    c.syrup_bomb = remaining(d.syrup_bomb_turns, 4);
    c.syrup_bomb_by = (side.foe(), 0);
    c.stockpile_layers = d.stockpile;
    c.confusion = remaining(d.confusion_checks, (rng.random(4) + 2) as u8);
    c.must_recharge = 1;
    c.yawn = remaining(d.yawn_turns, 2);
    c.yawn_source = Position::new(side.foe(), 0);
    c.leech_seed_slot = Position::new(side.foe(), 0);
    c.substitute_hp_halves = max_hp / 4 * 2;
    c.trapped_by = (side.foe(), 0);
    if let Some((_, _, id)) = active.partial_trap {
        c.partially_trapped_move = id;
        c.partially_trapped = remaining(d.partial_trap_turns, 5);
        c.bound_divisor = 8;
    }
    c.perish_song = d.perish.saturating_add(1);
    c.taunt = remaining(d.taunt_turns, if d.taunt_long { 4 } else { 3 });
    c.magnet_rise = remaining(d.magnet_rise_turns, 5);
    c.heal_block = remaining(d.heal_block_turns, 5);
    if let Some(id) = active.encore_move {
        v.set(V::ENCORE);
        c.encore_move = id;
        c.encore = remaining(d.encore_turns, if d.encore_long { 4 } else { 3 });
    }
    if let Some(id) = active.disabled_move {
        v.set(V::DISABLE);
        c.disable_move = id;
        c.disable = remaining(d.disable_turns, if d.disable_short { 4 } else { 5 });
    }
    // Only our private request reports which slots are disabled. For
    // the opponent reconstruct observable locks and the sampled held item.
    if !mon.own {
        for slot in p.moves.iter_mut() {
            slot.disabled = (v.has(V::CHOICE_LOCK) && c.choice_lock != slot.id)
                || c.ability_state.choice_lock.is_some_and(|id| slot.id != id)
                || active.disabled_move == Some(slot.id)
                || active.encore_move.is_some_and(|id| slot.id != id)
                || (seen.has(P::TAUNT) || p.item == Some(i::ASSAULT_VEST))
                    && DEX.move_(slot.id).category == pikapro::data::MoveCategory::Status;
        }
    }
    if let Some(r) = mon.request {
        if !r.can_mega_evo {
            p.can_mega_evo = None;
        }
        match r.moves {
            OwnMoves::Struggle => {
                p.effect_disabled = 0x0f;
                for slot in p.moves.iter_mut() {
                    slot.disabled = true;
                }
            }
            OwnMoves::Recharge => v.set(V::MUST_RECHARGE),
            OwnMoves::Locked(id) if !seen.has(P::CHARGING) => {
                v.set(V::LOCKED_MOVE);
                c.locked_move_id = id;
                c.locked_move = 1;
                c.locked_true_duration = 1;
            }
            _ => {}
        }
    }
    if mon.request.is_none()
        && seen.has(P::LOCKED_MOVE)
        && let Some(id) = active.locked_move.or(active.last_move)
    {
        v.set(V::LOCKED_MOVE);
        c.locked_move_id = id;
        c.locked_move = remaining(d.locked_turns, 3);
        c.locked_true_duration = c.locked_move;
    }
    if !mon
        .request
        .is_some_and(|r| matches!(r.moves, OwnMoves::Moves(_)))
        && seen.has(P::CHARGING)
        && let Some(id) = active.last_move
    {
        v.set(V::TWO_TURN_MOVE);
        c.two_turn = 1;
        c.charge_move = id;
        c.charge_target_loc = 1;
    }
}

// A request still reports the user's own base stats while Transform
// temporarily copies the target's non-HP stats, types and attacks. The
// target can already have left the field, so identify it by public row.
fn restore_transforms(ctx: &ViewCtx<'_>, state: &mut BattleState, teams: [&[&MonRef<'_>]; 2]) {
    use pikapro::{MoveSlot, data::gen9::species, state::TransformBase};
    for (k, team) in teams.iter().enumerate() {
        let Some(mon) = team.first() else { continue };
        let Some(active) = mon.active else { continue };
        let Some(t) = active.transformed.filter(|_| !mon.is_fainted()) else {
            continue;
        };
        let other = usize::from(t.side != ctx.view.me);
        let source = teams[other]
            .iter()
            .position(|target| {
                let row = if target.own {
                    ctx.view.own_row(target.row)
                } else {
                    Some(target.row)
                };
                row == Some(t.row)
            })
            .map(|i| state.sides[other].team[i]);
        let p = &mut state.sides[k].team[0];
        let mut base = TransformBase {
            species: t.species,
            own_species: p.species,
            stats: p.set_stats,
            types: p.base_types,
            base_types: p.base_types,
            moves: p.moves,
        };
        if p.species == species::DITTO {
            let max_pp = DEX.move_(m::TRANSFORM).pp * 8 / 5;
            let pp = mon
                .team
                .filter(|team| team.moves.first() == Some(&m::TRANSFORM))
                .and_then(|team| team.last_pp(0))
                .unwrap_or(max_pp);
            base.moves.clear();
            base.moves.push(MoveSlot {
                id: m::TRANSFORM,
                pp,
                max_pp,
                ..Default::default()
            });
        } else if mon.own
            && let Some(team) = mon.team.filter(|team| !team.moves.is_empty())
        {
            base.moves = team
                .moves
                .iter()
                .enumerate()
                .map(|(i, &id)| {
                    let max_pp = team.max_pp[i].max(DEX.move_(id).pp);
                    MoveSlot {
                        id,
                        max_pp,
                        pp: team.last_pp(i).unwrap_or(max_pp),
                        ..Default::default()
                    }
                })
                .collect();
        }
        p.volatiles.set(V::TRANSFORMED);
        p.volatile_counters.transform = Some(base);
        p.base_types = active
            .types
            .unwrap_or_else(|| ctx.tables.species_types(t.species));
        p.volatile_counters.types = Some(p.base_types);
        if let Some(target) = source {
            p.stats.0[1..].copy_from_slice(&target.stats.0[1..]);
            if !mon.own {
                // Our opponent copied a member of our own team. Its moves
                // are known to us even if that opponent has not used them.
                p.moves = target
                    .moves
                    .iter()
                    .map(|slot| {
                        let pp = DEX.move_(slot.id).pp.min(5);
                        MoveSlot {
                            id: slot.id,
                            pp,
                            max_pp: pp,
                            target: slot.target,
                            disabled: false,
                        }
                    })
                    .collect();
                if mon.ability().known().is_none() {
                    p.ability = target.ability;
                }
                if let Some(id) = active.choice_move.or(active.last_move)
                    && p.moves.iter().any(|slot| slot.id == id)
                    && matches!(
                        p.item,
                        Some(i::CHOICE_SCARF | i::CHOICE_BAND | i::CHOICE_SPECS)
                    )
                    && !active.item_received
                {
                    p.volatiles.set(V::CHOICE_LOCK);
                    p.volatile_counters.choice_lock = id;
                    for slot in p.moves.iter_mut() {
                        slot.disabled = slot.id != id;
                    }
                }
            }
        }
        if mon.own {
            for slot in p.moves.iter_mut() {
                slot.max_pp = DEX.move_(slot.id).pp.min(5);
                slot.pp = slot.pp.min(slot.max_pp);
            }
        }
    }
}

/// Prefer a known user of a delayed move over an unrevealed teammate
/// that happened to draw it. A called move may leave no known source.
fn source(team: &[&MonRef<'_>], id: pikapro::data::MoveId) -> usize {
    team.iter()
        .position(|m| m.active.is_some_and(|a| a.last_move == Some(id)))
        .or_else(|| {
            team.iter().position(|m| {
                m.moves()
                    .iter()
                    .any(|mv| mv.slot.id() == Some(id) && mv.uses > 0)
            })
        })
        .or_else(|| {
            team.iter()
                .position(|m| m.moves().iter().any(|mv| mv.slot.id() == Some(id)))
        })
        .unwrap_or(0)
}

fn pending(
    ctx: &ViewCtx<'_>,
    state: &mut BattleState,
    teams: [&[&MonRef<'_>]; 2],
    after_upkeep: bool,
) {
    // Elapsed public durations already include the last upkeep, even
    // during a faint replacement before the next turn number is sent.
    let turn = state.turn + u16::from(after_upkeep);
    for k in 0..2 {
        let view = ctx.sides[k];
        let target = view.slot_conditions[0];
        if let Some(n) = target.wish {
            let p = &state.sides[k].team[source(teams[k], m::WISH)];
            let wish = Wish {
                starting_turn: turn.saturating_sub(1 + u16::from(n)) % 256,
                hp: (p.max_hp() / 2).max(1),
                wisher: p.species,
                wisher_id: p.id,
            };
            let slot = &mut state.sides[k].conditions.slots[0];
            slot.wish = wish;
            slot.order.push(SlotCondition::Wish);
        }
        let slot = &mut state.sides[k].conditions.slots[0];
        if target.healing_wish {
            slot.order.push(SlotCondition::HealingWish);
        }
        if target.lunar_dance {
            slot.order.push(SlotCondition::LunarDance);
        }
        let future = view.future[0];
        if let Some(move_id) = future.move_id {
            let caster = &state.sides[1 - k].team[source(teams[1 - k], move_id)];
            let waiting = FutureMove {
                move_id,
                source_side: SideId::BOTH[1 - k],
                source_id: caster.id,
                ending_turn: (turn + 1).saturating_sub(future.turns.into()),
            };
            let side = &mut state.sides[k];
            side.future_moves[0] = Some(waiting);
            side.conditions.slots[0]
                .order
                .push(SlotCondition::FutureMove);
        }
    }
}

pub fn before_upkeep(history: &[String]) -> bool {
    !history
        .iter()
        .rev()
        .take_while(|s| !s.starts_with("|turn|"))
        .any(|s| s == "|upkeep")
}

pub(crate) fn foe_order<'a, 'b>(ctx: &'a ViewCtx<'b>) -> Vec<&'a MonRef<'b>> {
    let mut foes: Vec<_> = ctx.mons[1].iter().filter(|p| p.present()).collect();
    foes.sort_by_key(|p| (!p.is_active(), !p.is_fainted()));
    foes
}

/// Partial traps follow their user. A switch or a late residual KO can
/// replace that user before Showdown announces the end of Magma Storm.
/// Keep the old identity until the next residual removes the volatile.
/// Leech Seed is a different mechanic and still follows the active slot.
fn bind_trap(
    ctx: &ViewCtx<'_>,
    target: &MonRef<'_>,
    p: &mut PokemonState,
    teams: [&[&MonRef<'_>]; 2],
) {
    if !p.volatiles.has(V::PARTIALLY_TRAPPED) {
        return;
    }
    let key = target
        .active
        .and_then(|active| active.partial_trap)
        .and_then(|(source, row, _)| {
            let k = usize::from(source != ctx.view.me);
            let pos = teams[k].iter().position(|m| {
                if m.own {
                    ctx.view.own_row(m.row) == Some(row)
                } else {
                    m.row == row
                }
            })?;
            Some((SideId::BOTH[k], pos as u8))
        });
    if let Some(source) = key {
        p.volatile_counters.partially_trapped_by = source;
    } else {
        // Incomplete histories cannot justify binding a different Pokémon.
        // A known trapping restriction in our own request still applies.
        p.volatiles.clear(V::PARTIALLY_TRAPPED);
    }
}

/// Construct an independent sample with our own side consistently at P1.
pub fn draw(
    ctx: &ViewCtx<'_>,
    rng: &mut BattleRng,
    mid_turn: bool,
    activations: [Activation; 2],
    clues: Option<crate::evidence::Draw<'_>>,
) -> Result<Battle, TeamError> {
    let mut format = Format::by_id(ctx.tables.format).unwrap_or_else(Format::gen9_random_battle);
    let mut own: Vec<_> = ctx.mons[0]
        .iter()
        .filter(|m| m.team_pos.is_some())
        .collect();
    own.sort_by_key(|p| p.team_pos);
    let foes = foe_order(ctx);
    let ours = own
        .iter()
        .map(|m| observed(ctx, m, rng, clues, None))
        .collect();
    let mut taken_items = std::collections::HashSet::new();
    if format.clauses.item {
        for m in &foes {
            match m.item() {
                ItemState::Known(id) if !m.active.is_some_and(|a| a.item_received) => {
                    taken_items.insert(id);
                }
                ItemState::Gone { item: Some(id), .. } => {
                    taken_items.insert(id);
                }
                _ => {}
            }
        }
    }
    let mut theirs: Vec<_> = foes
        .iter()
        .map(|m| {
            let set = observed(
                ctx,
                m,
                rng,
                clues,
                format.clauses.item.then_some(&taken_items),
            );
            if format.clauses.item
                && let Some(id) = set.item
            {
                taken_items.insert(id);
            }
            set
        })
        .collect();
    let expected = ctx.sides[1].team_size.clamp(1, 6);
    // Constructed formats expose every species during preview. An incomplete
    // observation must never be filled with partners from Random Battle.
    if crate::protocol::is_constructed(ctx.tables.format) && theirs.len() != expected as usize {
        return Err(TeamError::Size {
            len: theirs.len(),
            min: expected,
            max: expected,
        });
    }
    let mut roster = clues.and_then(|c| c.roster).cloned();
    while theirs.len() < expected as usize {
        let proof = if let Some(r) = &mut roster {
            let id = r.sample(unit(rng)).unwrap_or_else(|| partner(&theirs, rng));
            r.add(id);
            r.proof(id)
        } else {
            Evidence {
                species: partner(&theirs, rng),
                ..Default::default()
            }
        };
        theirs.push(choose(&proof, rng));
    }
    let seed = Seed::fast(rng.next_u32() as u64);
    // Mid-battle swaps (Trick/Switcheroo) or rare single-set priors can legitimately
    // produce duplicate items on a reconstructed snapshot; keep Item Clause for
    // opponent set sampling above without discarding valid worlds here.
    format.clauses.item = false;
    Battle::from_sample(
        format,
        [Team::new(ours), Team::new(theirs)],
        seed,
        |state| {
            let forced = matches!(ctx.view.own.request, OwnRequest::ForceSwitch { .. });
            let mut req = if forced {
                [Request::Wait; 2]
            } else {
                [Request::Move; 2]
            };
            state.turn = ctx.view.turn().max(1);
            let field = &mut state.field;
            let f = ctx.view.field();
            field.weather = f.weather;
            field.terrain = f.terrain;
            if f.weather.is_some() {
                field.weather_turns =
                    remaining(f.weather_turns, if f.weather_turns >= 5 { 8 } else { 5 });
            }
            if f.terrain.is_some() {
                field.terrain_turns =
                    remaining(f.terrain_turns, if f.terrain_turns >= 5 { 8 } else { 5 });
            }
            for (turns, kind, counter) in [
                (
                    f.trick_room,
                    PseudoWeather::TrickRoom,
                    &mut field.trick_room_turns,
                ),
                (
                    f.magic_room,
                    PseudoWeather::MagicRoom,
                    &mut field.magic_room_turns,
                ),
                (
                    f.wonder_room,
                    PseudoWeather::WonderRoom,
                    &mut field.wonder_room_turns,
                ),
                (f.gravity, PseudoWeather::Gravity, &mut field.gravity_turns),
            ] {
                if let Some(t) = turns {
                    field.pseudo_order.push(kind);
                    *counter = remaining(t, 5);
                }
            }
            for (k, team) in [&own, &foes].into_iter().enumerate() {
                let side = SideId::BOTH[k];
                let known = ctx.sides[k];
                let s = &mut state.sides[k];
                for (j, mon) in team.iter().enumerate() {
                    restore_mon(mon, &mut s.team[j], side, rng, activations[k]);
                    bind_trap(ctx, mon, &mut s.team[j], [&own, &foes]);
                }
                s.total_fainted = known.fainted;
                if known.tera_used {
                    s.gimmicks_used.insert(Gimmick::Terastallize);
                }
                if known.mega_used {
                    s.gimmicks_used.insert(Gimmick::MegaEvolve);
                    for mon in s.team.iter_mut() {
                        mon.can_mega_evo = None;
                    }
                }
                for cond in SideCondition::ALL {
                    let data = known.condition(cond);
                    if data.layers == 0 {
                        continue;
                    }
                    s.conditions.order.push(cond);
                    *s.conditions.turns_mut(cond) = if cond.is_hazard() {
                        data.layers
                    } else if cond == SideCondition::Tailwind {
                        remaining(data.turns, 4)
                    } else {
                        remaining(data.turns, if data.turns >= 5 { 8 } else { 5 })
                    };
                }
                let alive = !s.team[0].is_fainted();
                s.active[0] = alive.then_some(0);
                if forced && (k == 0 || !alive) {
                    req[k] = Request::ForceSwitch {
                        slots: [true, false],
                    };
                    s.team[0].switch_flag = if alive {
                        SwitchFlag::True
                    } else {
                        SwitchFlag::Fainted
                    };
                    if team
                        .first()
                        .is_some_and(|m| m.own_mon.is_some_and(|o| o.reviving))
                    {
                        s.conditions.slots[0]
                            .order
                            .push(SlotCondition::RevivalBlessing);
                    }
                }
            }
            restore_transforms(ctx, state, [&own, &foes]);
            pending(ctx, state, [&own, &foes], forced && !mid_turn);
            req
        },
    )
}

/// A request for a replacement before upkeep may have a pending attack.
/// Sample it against the outgoing Pokémon, once per hypothesis, before
/// choosing the replacement. Never let a simulated rival see our switch.
pub fn pivot(b: &mut Battle, ctx: &ViewCtx<'_>, rng: &mut BattleRng) {
    b.pivot_candidates();
    let mut reply = None;
    if b.request(SideId::P2) == Request::Move
        && !ctx.sides[1].this_turn[0].acted()
        && !ctx.sides[1].slots[0].moved_this_turn
    {
        let logits = crate::evaluate::evaluate(b).logits[1];
        let mut total = 0.;
        for &move_ in b.legal_actions(SideId::P2).slot(0) {
            if !matches!(move_, pikapro::SlotAction::Move { gimmick: None, .. }) {
                continue;
            }
            let weight = logits[crate::protocol::index(move_)].exp();
            total += weight;
            if weight > unit(rng) * total {
                reply = Some(move_);
            }
        }
    }
    b.resume_pivot(reply);
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::data::{
        Nature, Stat,
        champions::{DEX as CDEX, species::{LATIOS, LATIOS_MEGA}},
    };

    #[test]
    fn infer_own_spread_preserves_champions_nature_and_stat_points_across_mega() {
        // Timid Latios L50 with 32 SpA / 32 Spe / 2 HP Stat Points.
        let expected_sp = [2u8, 0, 0, 32, 0, 32];
        let base = CDEX.species(LATIOS).base_stats;
        let exact: [u16; 6] = std::array::from_fn(|k| {
            let s = Stat::ALL[k];
            pikapro::stats::calc_stat(
                s,
                base[s],
                31,
                pikapro::stats::stat_points_to_evs(expected_sp[k]),
                50,
                Nature::Timid,
            )
        });
        let (nature, inv) = infer_own_spread(&CDEX, LATIOS, 50, exact, true);
        assert_eq!(nature, Nature::Timid);
        assert_eq!(inv, Investment::StatPoints(Stats(expected_sp)));
        let (evs, ivs) = inv.effective();
        let mega_base = CDEX.species(LATIOS_MEGA).base_stats;
        // Mega Latios must keep its 178 Spe and jump to 212 SpA (not drop to 141 Spe!).
        let mega_spa = pikapro::stats::calc_stat(Stat::SpA, mega_base[Stat::SpA], ivs[Stat::SpA], evs[Stat::SpA], 50, nature);
        let mega_spe = pikapro::stats::calc_stat(Stat::Spe, mega_base[Stat::Spe], ivs[Stat::Spe], evs[Stat::Spe], 50, nature);
        assert_eq!(mega_spa, 212);
        assert_eq!(mega_spe, 178);
    }
}
