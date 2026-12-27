//! Fast heuristics to prioritize simulations. Pikapro resolves each pair
//! of chosen actions. These estimates never replace the rules of a turn.
use crate::damage::{Field, Hit, Unit, estimate, flag};
use pikapro::data::{
    MoveCategory, MoveId, MoveTarget,
    gen9::{DEX, abilities as a, items as i, moves as m},
};
use pikapro::state::{SideCondition as C, Volatiles as V};
use pikapro::{Battle, Gimmick, PokemonState, Request, SideId, Status};
use pikapro_view::{PublicVolatiles as P, StatusKind};

/// Stats for move ordering, before stage, status and field multipliers.
pub fn ability_stats(p: &PokemonState) -> [f32; 6] {
    let mut stats = p.stats.0.map(f32::from);
    if p.volatiles.has(V::PROTOSYNTHESIS | V::QUARK_DRIVE) {
        crate::damage::paradox_bonus(&mut stats, p.volatile_counters.paradox_stat);
    }
    if p.volatiles.has(V::UNBURDEN) && p.item.is_none() {
        stats[5] *= 2.;
    }
    stats
}

pub(crate) fn unit(p: &PokemonState, k: usize) -> Unit {
    let b = p.boosts;
    let mut effects = P::default();
    if p.volatiles.has(V::SUBSTITUTE) {
        effects.set(P::SUBSTITUTE);
    }
    if p.volatiles.has(V::LEECH_SEED) {
        effects.set(P::LEECH_SEED);
    }
    if p.volatiles.has(V::MUST_RECHARGE) {
        effects.set(P::MUST_RECHARGE);
    }
    let stats = ability_stats(p);
    Unit {
        side: k,
        id: p.species,
        level: p.level,
        hp: p.hp as f32 / p.max_hp().max(1) as f32,
        original: p.base_types,
        types: p.tera_types().unwrap_or(p.types),
        tera: Some(p.tera_type),
        used: p.terastallized,
        stats,
        boosts: [b.atk, b.def, b.spa, b.spd, b.spe, b.accuracy, b.evasion],
        ability: p.ability,
        item: p.item,
        moves: std::array::from_fn(|idx| {
            p.moves
                .get(idx)
                .filter(|s| s.pp > 0 && !s.disabled)
                .map(|s| s.id)
        }),
        status: match p.status {
            Status::None => StatusKind::None,
            Status::Poison => StatusKind::Poison,
            Status::Paralysis => StatusKind::Paralysis,
            Status::Toxic { .. } => StatusKind::Toxic,
            Status::Burn => StatusKind::Burn,
            Status::Freeze { .. } => StatusKind::Freeze,
            Status::Sleep { .. } => StatusKind::Sleep,
        },
        effects,
        last: p.last_move,
        turns: p.active_turns.min(255) as u8,
    }
}

pub(crate) fn best(f: &Field, u: &Unit, v: &Unit) -> (Hit, Option<MoveId>) {
    scan(f, u, v, |_, _, _| {})
}

// Every retained estimate is tied to one immutable board and target.
// Disabled attacks and status moves still use the ordinary fallback.
fn scan(
    f: &Field,
    u: &Unit,
    v: &Unit,
    mut visit: impl FnMut(usize, MoveId, Hit),
) -> (Hit, Option<MoveId>) {
    let mut hit = Hit::default();
    let mut m = None;
    if u.hp <= 0. || v.hp <= 0. || u.effects.has(P::MUST_RECHARGE) {
        return (hit, m);
    }
    for (i, slot) in u.moves.iter().enumerate() {
        let Some(id) = *slot else {
            continue;
        };
        if DEX.move_(id).category == MoveCategory::Status {
            continue;
        }
        let h = estimate(f, u, v, id);
        visit(i, id, h);
        if h.score(v.hp) > hit.score(v.hp) {
            hit = h;
            m = Some(id);
        }
    }
    (hit, m)
}

pub(crate) fn status_loss(p: &PokemonState) -> f32 {
    if matches!(p.ability, a::COMATOSE | a::GUTS) {
        return -0.05;
    }
    let loss = match p.status {
        Status::None => 0.,
        Status::Paralysis => 0.25,
        Status::Poison | Status::Toxic { .. } if p.ability == a::POISON_HEAL => -0.12,
        Status::Poison => 0.16,
        Status::Toxic { counter } => 0.17 + 0.028 * counter.min(5) as f32,
        Status::Freeze { .. } => 0.41,
        Status::Sleep { .. } => 0.3,
        Status::Burn if p.stats.0[1] > p.stats.0[3] => 0.31,
        Status::Burn => 0.11,
    };
    if p.ability == a::NATURAL_CURE {
        loss * 0.35
    } else {
        loss
    }
}

pub(crate) fn material(b: &Battle, k: usize) -> f32 {
    let s = &b.state().sides[k];
    let mut total = 0.;
    let mut alive = 0;
    let c = s.conditions;
    for (idx, p) in s.team.iter().enumerate() {
        if p.hp == 0 {
            continue;
        }
        alive += 1;
        let hp = p.hp as f32 / p.max_hp().max(1) as f32;
        let mut score = 0.33 + 0.67 * hp;
        score -= status_loss(p) * (0.42 + 0.58 * hp);
        if p.item.is_some() {
            score += 0.047;
        }
        if p.ability == a::REGENERATOR {
            score += 0.11 * (1. - hp);
        }
        if hp == 1.
            && (p.item == Some(i::FOCUS_SASH)
                || matches!(p.ability, a::MULTISCALE | a::SHADOW_SHIELD | a::STURDY))
        {
            score += 0.08;
        }
        if idx > 0 && p.item != Some(i::HEAVY_DUTY_BOOTS) && p.ability != a::MAGIC_GUARD {
            let types = p.tera_types().unwrap_or(p.types);
            let grounded = !types.contains(pikapro::data::Type::Flying)
                && p.ability != a::LEVITATE
                && p.item != Some(i::AIR_BALLOON);
            let mut cost = c.stealth_rock as f32
                * (pikapro::data::Type::Rock.against_set(types).apply(16) as f32 / 128.);
            if grounded {
                cost += [0., 0.125, 1. / 6., 0.25][c.spikes.min(3) as usize];
                cost += c.sticky_web as f32 * 0.075;
                if p.status == Status::None
                    && !types.contains(pikapro::data::Type::Poison)
                    && !types.contains(pikapro::data::Type::Steel)
                {
                    cost += c.toxic_spikes as f32 * 0.038;
                }
            }
            score -= if cost >= hp {
                0.88 * score
            } else {
                0.62 * cost
            };
        }
        if idx == 0 {
            let v = p.volatiles;
            let boost = p.boosts;
            let mut physical = false;
            let mut special = false;
            for slot in p.moves.iter() {
                match DEX.move_(slot.id).category {
                    MoveCategory::Physical => physical = true,
                    MoveCategory::Special => special = true,
                    _ => {}
                }
            }
            let atk = if physical { boost.atk as f32 } else { 0. };
            let spa = if special { boost.spa as f32 } else { 0. };
            let offense = if physical && special {
                atk.max(spa)
            } else {
                atk + spa
            };
            let speed = boost.spe as f32
                * if b.state().field.trick_room_turns > 0 {
                    -1.
                } else {
                    1.
                };
            let def = (boost.def + boost.spd) as f32;
            let mut power = offense * 0.134
                + speed * 0.098
                + def * 0.066
                + (boost.evasion + boost.accuracy) as f32 * 0.087;
            if offense > 0. && speed > 0. {
                power += 0.14;
            }
            if v.has(V::PROTOSYNTHESIS | V::QUARK_DRIVE | V::UNBURDEN) {
                power += 0.135;
            }
            score += power.clamp(-0.41, 1.14) * (0.44 + 0.56 * hp);
            if v.has(V::SUBSTITUTE) {
                score += 0.33;
            }
            if v.has(V::MUST_RECHARGE) {
                score -= 0.29;
            }
            if v.has(V::CONFUSION | V::TAUNT | V::ENCORE | V::DISABLE) {
                score -= 0.076;
            }
            if v.has(V::YAWN | V::PERISH_SONG | V::CURSE) {
                score -= 0.17;
            }
            if v.has(V::LEECH_SEED | V::SALT_CURE) {
                score -= 0.21;
            }
        }
        total += score;
    }
    if !s.gimmicks_used.contains(Gimmick::Terastallize) {
        total += 0.31;
    }
    total += 0.045 * (c.reflect.min(5) + c.light_screen.min(5)) as f32
        + 0.084 * c.aurora_veil.min(5) as f32
        + 0.076 * c.tailwind.min(4) as f32;
    if alive > 0 && s.active[0].is_none() {
        total += 0.048;
    }
    total
}

fn first(f: &Field, u: &Unit, v: &Unit, h: Hit, r: Hit) -> f32 {
    if h.priority == r.priority {
        u.before(v, f)
    } else {
        flag(h.priority > r.priority)
    }
}

pub(crate) fn threat(f: &Field, u: &Unit, v: &Unit, h: Hit, r: Hit) -> f32 {
    let can_move = match u.status {
        StatusKind::Paralysis => 0.75,
        StatusKind::Sleep | StatusKind::Freeze => 0.26,
        _ => 1.,
    };
    let damage = h.expected(v.hp) * 0.69 + h.ko * 0.31;
    let before = first(f, u, v, h, r);
    damage * can_move * (0.67 + 0.33 * before) * (1. - (1. - before) * r.ko)
}

/// Value is signed from P1's perspective. Only the rules engine can
/// declare a win, draw, or loss with certainty.
pub struct Evaluation {
    pub value: f32,
    pub logits: [[f32; 15]; 2],
}
// Priors and the learned evaluator ask about many of the same matchups.
// Compute them once for this position. Nothing survives into the next leaf.
#[derive(Clone, Copy)]
pub(crate) struct Reserve {
    pub unit: Unit,
    pub cost: f32,
    pub attack: Hit,
    pub incoming: Hit,
    pub targeted: Option<Hit>,
}

#[derive(Clone, Copy, Default)]
struct Attacks {
    slots: [Option<Hit>; 4],
    strongest: (Hit, Option<MoveId>),
}

impl Attacks {
    fn collect(f: &Field, u: &Unit, v: &Unit) -> Self {
        let mut slots = [None; 4];
        let strongest = scan(f, u, v, |i, _, h| slots[i] = Some(h));
        Self { slots, strongest }
    }
}

pub(crate) struct Analysis<'a> {
    attacks: [Attacks; 2],
    transformed: [Option<(Attacks, Hit)>; 2],
    pub battle: &'a Battle,
    pub field: Field,
    pub current: [Unit; 2],
    pub hits: [(Hit, Option<MoveId>); 2],
    pub material: [f32; 2],
    reserves: [[Option<Reserve>; 6]; 2],
}

impl<'a> Analysis<'a> {
    pub fn new(b: &'a Battle) -> Self {
        let s = &b.state().sides;
        let f = &b.state().field;
        let field = Field {
            weather: f.weather,
            terrain: f.terrain,
            trick: f.trick_room_turns > 0,
            guards: std::array::from_fn(|k| C::ALL.map(|c| s[k].conditions.turns(c))),
            lost: std::array::from_fn(|k| s[k].total_fainted),
        };
        let current = std::array::from_fn(|k| unit(&s[k].team[0], k));
        let attacks =
            std::array::from_fn(|k| Attacks::collect(&field, &current[k], &current[1 - k]));
        let hits = attacks.map(|a| a.strongest);
        Self {
            attacks,
            transformed: [None; 2],
            battle: b,
            field,
            current,
            hits,
            material: [material(b, 0), material(b, 1)],
            reserves: [[None; 6]; 2],
        }
    }

    fn transformed(&mut self, k: usize) -> &(Attacks, Hit) {
        self.transformed[k].get_or_insert_with(|| {
            let me = self.current[k].tera();
            let foe = &self.current[1 - k];
            (
                Attacks::collect(&self.field, &me, foe),
                best(&self.field, foe, &me).0,
            )
        })
    }

    pub fn tera_hits(&mut self, k: usize) -> (Hit, Hit) {
        let (ours, theirs) = self.transformed(k);
        (ours.strongest.0, *theirs)
    }

    pub fn reserve(&mut self, k: usize, index: usize) -> Reserve {
        *self.reserves[k][index].get_or_insert_with(|| {
            let p = &self.battle.state().sides[k].team[index];
            let mut reserve = unit(p, k);
            // Revival Blessing can offer a fainted target.
            if p.hp == 0 {
                reserve.hp = 0.5;
            }
            let cost = self.field.entry(reserve);
            reserve.hp -= cost;
            let foe = &self.current[1 - k];
            let attack = best(&self.field, &reserve, foe).0;
            let threat = self.hits[1 - k].1;
            let mut targeted = None;
            let incoming = scan(&self.field, foe, &reserve, |_, id, h| {
                if Some(id) == threat {
                    targeted = Some(h);
                }
            })
            .0;
            Reserve {
                unit: reserve,
                cost,
                attack,
                incoming,
                targeted,
            }
        })
    }
}

pub fn evaluate(b: &Battle) -> Evaluation {
    evaluate_with(&mut Analysis::new(b))
}

pub(crate) fn evaluate_with(board: &mut Analysis<'_>) -> Evaluation {
    let b = board.battle;
    let s = &b.state().sides;
    let field = board.field;
    let u = board.current;
    let hits = board.hits;
    let mut diff = board.material[0] - board.material[1];
    let alive = s[0].pokemon_left() + s[1].pokemon_left();
    let mut logits = [[0.; 15]; 2];
    for k in 0..2 {
        let me = &u[k];
        let foe = &u[1 - k];
        let side = SideId::BOTH[k];
        let (hit, _) = hits[k];
        let (risk, danger) = hits[1 - k];
        if b.request(side) == Request::Move && b.request(side.foe()) == Request::Move {
            let scale = if alive <= 3 { 0.49 } else { 0.3 };
            diff += if k == 0 { scale } else { -scale } * threat(&field, me, foe, hit, risk);
        }
        let forced = matches!(b.request(side), Request::ForceSwitch { .. });

        for &act in b.legal_actions(side).slot(0) {
            let idx = crate::protocol::index(act);
            let score = if idx < 8 {
                let id = s[k].team[0]
                    .moves
                    .get(idx / 2)
                    .map(|m| m.id)
                    .unwrap_or(m::STRUGGLE);
                if idx % 2 == 1 {
                    let tera = me.tera();
                    let (attack, r) = board.transformed(k);
                    move_score(&field, &tera, foe, id, *r, alive, attack.slots[idx / 2])
                        - if alive > 3 { 0.285 } else { 0.095 }
                } else {
                    move_score(
                        &field,
                        me,
                        foe,
                        id,
                        risk,
                        alive,
                        board.attacks[k].slots[idx / 2],
                    )
                }
            } else if idx < 14 {
                let Reserve {
                    unit: other,
                    cost,
                    attack,
                    incoming,
                    targeted,
                } = board.reserve(k, idx - 8);
                if other.hp <= 0. {
                    -1.1
                } else {
                    let our = threat(&field, &other, foe, attack, incoming);
                    let enemy = threat(&field, foe, &other, incoming, attack);
                    let mut merit = 0.59 * (our - enemy) + 0.12 * other.hp - cost;
                    if !forced {
                        let expected = danger.map_or(0., |id| {
                            targeted
                                .unwrap_or_else(|| estimate(&field, foe, &other, id))
                                .score(other.hp)
                        });
                        merit += 0.15 - 0.42 * expected - 0.16 * incoming.score(other.hp)
                            + 0.17 * risk.ko;
                    }
                    merit
                }
            } else {
                0.
            };
            logits[k][idx] = score * 3.35;
        }
    }
    let value = (diff * (0.305 + 0.95 / (alive as f32 + 0.2)))
        .tanh()
        .clamp(-0.967, 0.967);
    Evaluation { value, logits }
}

fn move_score(
    f: &Field,
    us: &Unit,
    them: &Unit,
    id: MoveId,
    risk: Hit,
    alive: usize,
    prior: Option<Hit>,
) -> f32 {
    let md = DEX.move_(id);
    let h = prior.unwrap_or_else(|| estimate(f, us, them, id));
    let order = first(f, us, them, h, risk);
    if h.hit <= 0. {
        return -0.9;
    }
    let mut value = 0.89 * h.expected(them.hp) + 0.45 * h.ko;
    let mut avoids = order * h.ko;
    if md.category == MoveCategory::Status {
        value += match id {
            m::SPIKES if f.layers(them.side, C::Spikes) < 3. => 0.04 * alive as f32,
            m::STEALTH_ROCK if f.layers(them.side, C::StealthRock) == 0. => 0.054 * alive as f32,
            m::STICKY_WEB if f.layers(them.side, C::StickyWeb) == 0. => 0.042 * alive as f32,
            m::TOXIC_SPIKES if f.layers(them.side, C::ToxicSpikes) < 2. => 0.032 * alive as f32,
            m::PROTECT | m::BANEFUL_BUNKER | m::SPIKY_SHIELD | m::SILK_TRAP
                if us.last != Some(id) =>
            {
                avoids = 1.;
                if matches!(
                    them.status,
                    StatusKind::Poison | StatusKind::Toxic | StatusKind::Burn
                ) {
                    0.32
                } else {
                    0.035
                }
            }
            m::WILL_O_WISP | m::THUNDER_WAVE | m::TOXIC | m::LEECH_SEED => 0.37,
            m::SPORE | m::SLEEP_POWDER | m::HYPNOSIS | m::LOVELY_KISS => 0.66,
            m::REFLECT | m::LIGHT_SCREEN | m::AURORA_VEIL => 0.39,
            m::SHELL_SMASH
            | m::QUIVER_DANCE
            | m::DRAGON_DANCE
            | m::VICTORY_DANCE
            | m::SHIFT_GEAR => 0.64,
            m::REVIVAL_BLESSING if f.lost[us.side] > 0 => 0.76,
            m::SUBSTITUTE if us.hp > 0.3 && !us.effects.has(P::SUBSTITUTE) => 0.27,
            m::DESTINY_BOND if risk.ko > 0.5 && order > 0.5 && us.last != Some(id) => 0.64,
            m::ENCORE
                if them
                    .last
                    .is_some_and(|id| DEX.move_(id).category == MoveCategory::Status) =>
            {
                0.57
            }
            _ if md.heal.is_some() || matches!(id, m::WISH | m::STRENGTH_SAP | m::REST) => {
                (1. - us.hp).min(0.58) * 1.05
            }
            _ if md.target == MoveTarget::User && md.boosts.is_some() => 0.46,
            _ => 0.065,
        } * h.hit;
    }
    if md.self_switch.is_some() {
        value += 0.124;
    }
    if md.drain.is_some() {
        value += 0.24 * h.expected(them.hp).min(1. - us.hp);
    }
    if md.recoil.is_some() {
        value -= 0.074;
    }
    if md.self_destruct {
        value -= 0.37 * us.hp;
    }
    if id == m::KNOCK_OFF && them.item.is_some() {
        value += 0.13;
    }
    if id == m::FAKE_OUT {
        avoids = 1.;
        value += 0.3;
    }
    if matches!(id, m::RAPID_SPIN | m::DEFOG | m::MORTAL_SPIN)
        && f.layers(us.side, C::StealthRock) + f.layers(us.side, C::Spikes) > 0.
    {
        value += 0.34;
    }
    if id == m::SUCKER_PUNCH {
        value *= 0.86;
    }
    value * (1. - (1. - order) * risk.ko * 0.86) - 0.39 * risk.score(us.hp) * (1. - avoids)
}

#[cfg(test)]
mod reuse_tests {
    use super::*;
    use pikapro::{
        Format, PokemonSet, Seed, Team,
        data::{
            Type,
            gen9::species::{CORVIKNIGHT, MEW},
        },
    };

    fn compare(a: Hit, b: Hit) {
        let parts = |h: Hit| {
            (
                [h.damage, h.hit, h.ko, h.efficacy].map(f32::to_bits),
                h.priority,
                h.physical,
                h.stab,
            )
        };
        assert_eq!(parts(a), parts(b));
    }

    #[test]
    fn attack_slots_respect_target_tera_empty_pp_and_status() {
        let team = || {
            Team::new(vec![
                PokemonSet::new(MEW).with_moves(&[
                    m::EARTHQUAKE,
                    m::REST,
                    m::FIRE_BLAST,
                    m::ICE_BEAM,
                ]),
                PokemonSet::new(CORVIKNIGHT).with_moves(&[m::U_TURN]),
            ])
        };
        let b = Battle::from_sample(
            Format::gen9_random_battle(),
            [team(), team()],
            Seed::fast(41),
            |state| {
                state.turn = 4;
                for side in &mut state.sides {
                    side.active[0] = Some(0);
                    side.team[0].moves[3].pp = 0;
                    side.team[0].tera_type = Type::Fire;
                }
                [Request::Move; 2]
            },
        )
        .unwrap();
        let mut board = Analysis::new(&b);
        let f = board.field;
        for k in 0..2 {
            let us = board.current[k];
            let them = board.current[1 - k];
            for (actor, slots) in [(us, board.attacks[k]), (us.tera(), board.transformed(k).0)] {
                assert!(slots.slots[1].is_none() && slots.slots[3].is_none());
                for (slot, id) in [(0, m::EARTHQUAKE), (2, m::FIRE_BLAST)] {
                    compare(slots.slots[slot].unwrap(), estimate(&f, &actor, &them, id));
                }
                compare(slots.strongest.0, best(&f, &actor, &them).0);
            }
            let (attack, reply) = board.tera_hits(k);
            compare(attack, best(&f, &us.tera(), &them).0);
            compare(reply, best(&f, &them, &us.tera()).0);
            let bench = board.reserve(k, 1);
            let id = board.hits[1 - k].1.unwrap();
            compare(
                bench.targeted.unwrap(),
                estimate(&f, &them, &bench.unit, id),
            );
            let mut spent = us;
            spent.hp = 0.;
            assert!(
                Attacks::collect(&f, &spent, &them)
                    .slots
                    .iter()
                    .all(Option::is_none)
            );
        }
    }
}
