//! A view is the only input. Everything below is available to one player
//! both in training (typed event stream) and at inference (Showdown text).
use crate::damage;

use damage::{Field, Hit, Unit, estimate, flag};
use pikapro::data::{
    MoveCategory as Category, MoveFlags as F, MoveId, MoveTarget, StatusId, Type,
    gen9::{DEX, abilities as a, items as i, moves as m},
};
use pikapro::state::SideCondition as C;
use pikapro_rl::{
    encode::{Encoder, ViewCtx},
    tables::Tables,
};
use pikapro_view::{OwnRequest, PlayerView, PublicVolatiles as V, StatusKind as Status};

pub const GLOBAL: usize = 256;
pub const ROW: usize = 128;
pub const WIDTH: usize = GLOBAL + 14 * ROW;
pub struct Features;

/// Action classes are shared between supervision, evaluation and search.
/// Switches use 0 and actions spending Tera use 1.
pub fn move_class(id: MoveId) -> usize {
    let d = DEX.move_(id);
    if d.self_switch.is_some() {
        2
    } else if d.category != Category::Status {
        3 + d.ty as usize
    } else if d.heal.is_some()
        || matches!(
            id,
            m::WISH
                | m::STRENGTH_SAP
                | m::REST
                | m::SHORE_UP
                | m::SYNTHESIS
                | m::MOONLIGHT
                | m::MORNING_SUN
        )
    {
        22
    } else if matches!(
        id,
        m::PROTECT | m::BANEFUL_BUNKER | m::SPIKY_SHIELD | m::BURNING_BULWARK | m::KINGS_SHIELD
    ) {
        23
    } else if d.side_condition.is_some() {
        24
    } else if d.status.is_some() {
        25
    } else if d.boosts.is_some() {
        26
    } else {
        27
    }
}

#[derive(Default, Clone, Copy)]
struct Attack {
    best: Hit,
    main: Option<MoveId>,
    priority: f32,
    runner_up: f32,
    setup: bool,
    healing: bool,
}

fn potential(field: &Field, us: &Unit, them: &Unit) -> Attack {
    let mut result = Attack::default();
    for id in us.moves.into_iter().flatten() {
        if us.choice() && us.last.is_some_and(|last| last != id) {
            continue;
        }
        let md = DEX.move_(id);
        if md.category == Category::Status {
            result.setup |= md.target == MoveTarget::User && md.boosts.is_some();
            result.healing |= md.heal.is_some() || matches!(id, m::WISH | m::STRENGTH_SAP);
            continue;
        }
        let h = estimate(field, us, them, id);
        if h.priority > 0 {
            result.priority = result.priority.max(h.expected(them.hp));
        }
        if h.score(them.hp) > result.best.score(them.hp) {
            result.runner_up = result.best.expected(them.hp);
            result.best = h;
            result.main = Some(id);
        } else {
            result.runner_up = result.runner_up.max(h.expected(them.hp));
        }
    }
    result
}

fn encode_side(ctx: &ViewCtx<'_>, field: &Field, us: Unit, them: Unit, p: Attack, out: &mut [f32]) {
    let side = ctx.sides[us.side];
    out[0] = us.hp;
    out[1] = flag(us.hp >= 0.999);
    out[2] = flag(us.hp <= 0.);
    out[3] = us.stats[0] / 400.;
    for k in 1..=5 {
        out[3 + k] = (us.stat(k, false) / 350.).min(2.5);
    }
    out[8] = (us.speed(field) / 350.).min(2.5);
    for (k, b) in us.boosts.iter().enumerate() {
        out[9 + k] = *b as f32 / 3.;
    }
    out[16 + us.status as usize] = 1.;
    out[23] = flag(us.effects.has(V::SUBSTITUTE));
    out[24] = flag(us.effects.has(V::LEECH_SEED | V::SALT_CURE | V::CURSE));
    out[25] = flag(us.effects.has(V::CONFUSION));
    out[26] = flag(us.effects.has(V::YAWN | V::PERISH_SONG));
    out[27] = flag(
        us.effects
            .has(V::ENCORE | V::TAUNT | V::LOCKED_MOVE | V::MUST_RECHARGE),
    );
    out[28] = flag(us.choice());
    out[29] = flag(us.used);
    out[30] = flag(us.turns <= 1);
    out[31] = flag(us.item.is_some());
    for (k, c) in [
        C::Reflect,
        C::LightScreen,
        C::AuroraVeil,
        C::Tailwind,
        C::StealthRock,
        C::Spikes,
        C::ToxicSpikes,
        C::StickyWeb,
    ]
    .iter()
    .enumerate()
    {
        out[32 + k] = side.condition(*c).layers as f32;
    }
    out[40] = p.best.damage.min(2.);
    out[41] = p.best.ko;
    out[42] = p.priority;
    out[43] = p.runner_up;
    out[44] = flag(p.setup);
    out[45] = flag(p.healing);
    out[46] = flag(p.best.physical);
    out[47] = us.before(&them, field);
}

fn global(
    ctx: &ViewCtx<'_>,
    field: &Field,
    us: Unit,
    them: Unit,
    our: Attack,
    enemy: Attack,
    out: &mut [f32],
) {
    for (i, side) in ctx.sides.iter().enumerate() {
        let mons = &ctx.mons[i];
        let alive = side.team_size.saturating_sub(side.fainted) as f32;
        let damage = mons
            .iter()
            .filter(|p| p.present() && !p.is_fainted())
            .map(|p| 1. - p.hp_frac())
            .sum::<f32>();
        out[i] = (alive - damage) / 6.;
        out[i + 2] = alive / 6.;
        out[i + 4] = flag(!side.tera_used);
        out[i + 6] = mons
            .iter()
            .filter(|p| p.present() && !p.is_fainted() && p.status() != Status::None)
            .count() as f32
            / 4.;
        out[i + 8] = mons.iter().filter(|p| p.is_revealed()).count() as f32 / 6.;
    }
    out[10] = out[0] - out[1];
    out[11] = out[2] - out[3];
    out[12] = flag(matches!(
        ctx.view.own.request,
        OwnRequest::ForceSwitch { .. }
    ));
    out[13] = flag(matches!(ctx.view.own.request, OwnRequest::Wait));
    out[14] = (ctx.view.turn() as f32 / 50.).min(1.);
    out[15] = flag(field.trick);
    if let Some(w) = field.weather {
        out[16 + w as usize] = 1.;
    }
    if let Some(t) = field.terrain {
        out[23 + t as usize] = 1.;
    }
    out[27] = ctx.view.field().weather_turns as f32 / 8.;
    out[28] = ctx.view.field().terrain_turns as f32 / 8.;
    out[29] = ctx.view.field().trick_room.unwrap_or_default() as f32 / 5.;
    out[30] = flag(ctx.view.own.active[0].is_some_and(|a| a.trapped));
    out[31] = flag(ctx.sides[1].slots[0].volatiles.has(V::MUST_RECHARGE));
    encode_side(ctx, field, us, them, our, &mut out[32..80]);
    encode_side(ctx, field, them, us, enemy, &mut out[80..128]);
}

fn summary(row: &mut [f32], field: &Field, us: &Unit, them: &Unit, attack: Hit, risk: Hit) {
    let order = if attack.priority != risk.priority {
        flag(attack.priority > risk.priority)
    } else {
        us.before(them, field)
    };
    row[4] = order;
    row[5] = us.hp;
    row[6] = them.hp;
    row[7] = flag(us.hp == 1.);
    row[8] = attack.hit;
    row[9] = attack.damage.min(2.);
    row[10] = attack.expected(them.hp);
    row[11] = attack.ko;
    row[12] = attack.efficacy / 2.;
    row[13] = attack.priority as f32 / 3.;
    row[14] = flag(attack.physical);
    row[15] = flag(attack.stab);
    row[16] = risk.damage.min(2.);
    row[17] = risk.expected(us.hp);
    row[18] = risk.ko;
    row[19] = risk.efficacy / 2.;
    row[20] = flag(risk.physical);
    row[21] = risk.priority as f32 / 3.;
    row[22] = order * attack.ko;
    row[23] = (1. - order) * risk.ko;
    row[24] = attack.expected(them.hp) * (1. - row[23]);
    row[25] = risk.expected(us.hp) * (1. - row[22]);
    row[26] = (us.hp - risk.damage).clamp(-1., 1.);
    row[27] = (them.hp - attack.damage).clamp(-1., 1.);
    row[28] = flag(attack.damage * 2. >= them.hp && attack.damage > 0.);
    row[29] = flag(risk.damage * 2. >= us.hp && risk.damage > 0.);
    row[30] = (us.speed(field) - them.speed(field)).clamp(-400., 400.) / 250.;
    row[31] = flag(us.choice());
}

fn encode_move(
    row: &mut [f32],
    id: MoveId,
    field: &Field,
    us: &Unit,
    foe: &Unit,
    risk: Attack,
    tera: bool,
) {
    let md = DEX.move_(id);
    let status = md.category == Category::Status;
    let h = estimate(field, us, foe, id);
    summary(row, field, us, foe, h, risk.best);
    row[1] = 1.;
    row[2] = flag(tera);
    row[32] = flag(status);
    row[33] = flag(md.self_switch.is_some());
    row[34] = flag(md.force_switch);
    row[35] = md.base_power as f32 / 150.;
    row[36] = flag(md.flags.contains(F::CONTACT));
    row[37] = flag(md.flags.contains(F::SOUND));
    row[38] = flag(md.multihit.is_some());
    row[39] = flag(us.last == Some(id));
    row[40] = flag(
        md.heal.is_some()
            || matches!(
                id,
                m::WISH
                    | m::STRENGTH_SAP
                    | m::REST
                    | m::SHORE_UP
                    | m::SYNTHESIS
                    | m::MOONLIGHT
                    | m::MORNING_SUN
            ),
    );
    row[41] = flag(md.drain.is_some());
    row[42] = flag(md.recoil.is_some());
    row[43] = flag(md.self_destruct);
    row[44] = flag(md.flags.contains(F::CHARGE));
    row[45] = flag(md.flags.contains(F::RECHARGE));
    row[46] = flag(matches!(id, m::KNOCK_OFF | m::TRICK | m::SWITCHEROO));
    row[47] = flag(matches!(
        id,
        m::PROTECT | m::BANEFUL_BUNKER | m::SPIKY_SHIELD | m::BURNING_BULWARK | m::KINGS_SHIELD
    ));
    row[48] = flag(md.side_condition.is_some());
    row[49] = flag(matches!(
        id,
        m::RAPID_SPIN | m::DEFOG | m::MORTAL_SPIN | m::TIDY_UP | m::COURT_CHANGE
    ));
    row[50] = flag(matches!(id, m::STEALTH_ROCK | m::STONE_AXE));
    row[51] = flag(matches!(id, m::SPIKES | m::CEASELESS_EDGE));
    row[52] = flag(id == m::TOXIC_SPIKES);
    row[53] = flag(id == m::STICKY_WEB);
    row[54] = flag(matches!(id, m::REFLECT | m::LIGHT_SCREEN | m::AURORA_VEIL));
    row[55] = flag(matches!(id, m::TRICK_ROOM | m::TAILWIND));
    row[56] = flag(matches!(id, m::ENCORE | m::TAUNT | m::DISABLE));
    row[57] = flag(matches!(id, m::LEECH_SEED | m::SALT_CURE));
    row[58] = flag(id == m::SUBSTITUTE);
    row[59] = flag(matches!(id, m::HAZE | m::CLEAR_SMOG));
    row[60] = flag(id == m::SUCKER_PUNCH);
    row[61] = flag(id == m::FAKE_OUT);
    row[62] = flag(matches!(id, m::SLEEP_TALK | m::SNORE));
    row[63] = flag(id == m::DESTINY_BOND);
    if let Some(s) = md.status {
        row[64 + s as usize] = 1.;
    }
    let mut gain = 0.;
    for effect in md.secondaries {
        let p = effect.chance as f32 * 0.01;
        if let Some(s) = effect.status {
            row[64 + s as usize] += p;
        }
        if effect.volatile_status == Some("flinch") {
            row[70] += p;
        }
        if effect.boosts.is_some() {
            row[71] += p;
        }
        if let Some(b) = effect.self_boosts {
            for k in 0..5 {
                row[72 + k] += p * b.stages[k] as f32;
            }
        }
        if effect.status.is_some() && foe.status == Status::None {
            gain += 0.25 * p;
        }
    }
    let self_boost = if md.target == MoveTarget::User {
        md.boosts
    } else {
        md.self_boosts
    };
    if let Some(b) = self_boost {
        for k in 0..5 {
            row[72 + k] += b.stages[k] as f32;
        }
    }
    if id == m::BELLY_DRUM {
        row[72] = 3.;
    }
    if !status && md.flags.contains(F::CHARGE) && us.item != Some(i::POWER_HERB) {
        gain -= 0.24;
    }
    row[77] = flag(md.target == MoveTarget::User);
    row[78] = flag(md.weather.is_some() || md.terrain.is_some());
    row[79] = flag(us.turns <= 1);
    row[80] = flag(us.status == Status::Sleep);
    row[81] = flag(foe.status != Status::None);
    row[82] = flag(us.status != Status::None);
    row[83] = flag(us.ability == a::CONTRARY);
    row[84] = flag(us.item == Some(i::LIFE_ORB));
    row[85] = flag(us.item == Some(i::POWER_HERB));
    row[86] = flag(foe.item.is_some());
    row[87] = risk.priority;
    row[88] = flag(us.effects.has(V::SUBSTITUTE));
    row[89] = flag(foe.effects.has(V::SUBSTITUTE));
    row[90] = us.offense() / 3.;
    row[91] = foe.offense() / 3.;
    row[92] = flag(
        foe.last
            .is_some_and(|m| DEX.move_(m).category == Category::Status),
    );
    row[93] = flag(
        us.last
            .is_some_and(|m| DEX.move_(m).category == Category::Status),
    );
    row[94] = id.index() as f32;
    row[95] = if tera { 1. } else { move_class(id) as f32 };

    // A modest prior lowers early exploration cost. Learned logits can
    // override every term, including the recommendation to save Tera.
    let mut prevents = h.ko;
    if status {
        if row[40] > 0. {
            gain += (1. - us.hp).min(0.5) * 1.05 - 0.15 * row[39];
        }
        if matches!(md.status, Some(StatusId::Sleep)) {
            gain += 0.8;
            prevents = h.hit;
        } else if md.status.is_some() {
            gain += 0.42;
        }
        if row[57] > 0. && !foe.effects.has(V::LEECH_SEED) {
            gain += 0.36;
        }
        if row[54] > 0. {
            gain += 0.35;
        }
        gain += 0.45 * row[50] * flag(field.layers(1, C::StealthRock) == 0.);
        gain += 0.32 * row[51] + 0.32 * row[52] * flag(field.layers(1, C::ToxicSpikes) == 0.);
        gain += 0.4 * row[53] * flag(field.layers(1, C::StickyWeb) == 0.);
        let setup = row[72].max(row[74]) + 0.5 * row[76];
        if us.offense() < 3. {
            gain += setup * 0.32 * (us.hp - row[17] + 0.25).clamp(0.1, 1.);
        }
        gain = gain * h.hit - 0.1 * row[39];
        if row[62] > 0. && us.status == Status::Sleep {
            gain += 1.;
        }
    } else {
        gain += row[10] + 0.58 * h.ko + row[33] * 0.1 + row[46] * 0.13 + row[57] * 0.22;
        gain += row[41] * row[10].min(1. - us.hp) * 0.5 - row[42] * row[10] * 0.23;
        gain -= row[43] * (us.hp + 0.25) + row[45] * 0.25;
        if id == m::FAKE_OUT && h.hit > 0. {
            prevents = h.hit;
            gain += 0.29;
        }
    }
    let cost = (1. - row[4] * prevents) * (row[17] * 0.75 + 0.4 * risk.best.ko);
    let tera_cost = if tera {
        0.05 + 0.043 * (5 - field.lost[0].min(5)) as f32
    } else {
        0.
    };
    let score = gain * (1. - row[23]) - cost - tera_cost - 0.65 * flag(h.hit == 0.);
    row[0] = score.clamp(-1.4, 1.8);
}

fn encode_switch(
    row: &mut [f32],
    field: &Field,
    mut unit: Unit,
    foe: &Unit,
    previous: &Unit,
    incoming: Attack,
    forced: bool,
) {
    let entry = field.entry(unit);
    let before = unit.hp;
    unit.hp = (unit.hp - entry).max(0.);
    let outgoing = potential(field, &unit, foe);
    let danger = potential(field, foe, &unit);
    let predicted = incoming
        .main
        .map(|id| estimate(field, foe, &unit, id))
        .unwrap_or_default();
    summary(row, field, &unit, foe, outgoing.best, danger.best);
    row[3] = 1.;
    row[32] = flag(forced);
    row[33] = entry;
    row[34] = flag(unit.hp == 0.);
    row[35] = flag(before > 0.);
    row[36] = predicted.damage.min(2.);
    row[37] = predicted.ko;
    row[38] = predicted.expected(unit.hp);
    row[39] = predicted.efficacy / 2.;
    row[40] = outgoing.priority;
    row[41] = outgoing.runner_up;
    row[42] = flag(outgoing.setup);
    row[43] = flag(outgoing.healing);
    row[44] = danger.priority;
    row[45] = flag(unit.ability == a::INTIMIDATE);
    row[46] = flag(unit.ability == a::REGENERATOR);
    row[47] = flag(unit.ability == a::IMPOSTER);
    row[48] = flag(previous.ability == a::REGENERATOR);
    row[49] = flag(previous.choice());
    row[50] = flag(unit.status != Status::None);
    row[51] = flag(unit.status == Status::Sleep);
    row[52] = flag(unit.grounded());
    row[53] = flag(unit.item == Some(i::HEAVY_DUTY_BOOTS));
    row[54] = flag(unit.item == Some(i::CHOICE_SCARF));
    row[55] = flag(unit.item == Some(i::LEFTOVERS));
    row[56] = flag(unit.item == Some(i::FOCUS_SASH));
    row[57] = flag(unit.ability == a::STURDY);
    row[58] = flag(unit.ability == a::UNAWARE);
    row[59] = flag(unit.ability == a::LEVITATE);
    row[60] = flag(unit.ability == a::MAGIC_GUARD);
    row[61] = flag(unit.ability == a::MAGIC_BOUNCE);
    row[62] = flag(unit.types.contains(Type::Poison));
    row[63] = flag(unit.types.contains(Type::Steel));
    row[64] = unit.stats[0] / 450.;
    for k in 1..=5 {
        row[64 + k] = (unit.stat(k, false) / 350.).min(2.5);
    }
    row[70] = unit.speed(field) / 400.;
    row[71] = flag(unit.used);
    row[72] = flag(unit.ability == a::NATURAL_CURE);
    row[73] = flag(previous.ability == a::NATURAL_CURE);
    row[74] = flag(previous.ability == a::INTIMIDATE);
    row[75] = flag(unit.ability == a::SPEED_BOOST);
    row[76] = previous.offense() / 3.;
    row[77] = foe.offense() / 3.;
    row[78] = flag(
        foe.last
            .is_some_and(|id| DEX.move_(id).category == Category::Status),
    );
    row[79] = flag(previous.status != Status::None);
    row[80] = flag(foe.status != Status::None);
    row[81] = flag(
        previous
            .effects
            .has(V::LEECH_SEED | V::SALT_CURE | V::YAWN | V::PERISH_SONG),
    );
    row[82] = flag(foe.effects.has(V::SUBSTITUTE));
    row[83] = field.entry(*previous);
    row[84] = flag(unit.types.contains(Type::Ground));
    row[85] = flag(unit.types.contains(Type::Flying));
    row[86] = flag(unit.types.contains(Type::Ghost));
    row[87] = flag(unit.types.contains(Type::Dark));
    row[88] = flag(unit.types.contains(Type::Fairy));
    row[89] = flag(unit.types.contains(Type::Normal));
    row[90] = flag(unit.types.contains(Type::Fire));
    row[91] = flag(unit.types.contains(Type::Water));
    row[92] = flag(unit.types.contains(Type::Grass));
    row[93] = flag(unit.types.contains(Type::Dragon));
    row[94] = 1024. + unit.id.index() as f32;
    row[95] = 0.;
    let matchup =
        0.62 * (row[10] + 0.5 * row[11]) + 0.22 * row[4] - 0.54 * row[17] * (1. - row[4] * 0.58);
    let score = if forced {
        matchup + 0.22 * unit.hp - 0.38 * row[18] * (1. - row[4]) - entry
    } else {
        0.4 * matchup - 0.21 - row[38] - row[37] * 0.4 - entry - 0.14 * previous.offense()
            + 0.16 * row[48]
            + 0.09 * row[45]
            + 0.13 * row[81]
    };
    row[0] = (score - 1.2 * row[34]).clamp(-1.4, 1.8);
}

// Context for both active Pokémon. Token identifiers are embedded by the
// model and never fed in as ordinal numbers. An opponent's unrevealed
// details are estimates from Evidence, just as they are at play time.
fn context(ctx: &ViewCtx<'_>, f: &Field, us: Unit, them: Unit, out: &mut [f32]) {
    for p in [us, them] {
        let k = p.side;
        let start = 128 + k * 4;
        out[start] = 1024. + p.id.index() as f32;
        out[start + 1] = 3072. + p.ability.index() as f32;
        out[start + 2] = 4096. + p.item.map_or(0, |i| 1 + i.index()) as f32;
        out[start + 3] = p.last.map_or(0., |id| id.index() as f32);
        let base = 136 + k * 60;
        let r = &mut out[base..base + 60];
        for t in Type::ALL {
            r[t as usize] = flag(p.types.contains(t));
        }
        if let Some(t) = p.tera {
            r[18 + (t as usize).min(18)] = 1.;
        }
        r[37] = f.entry(p);
        r[38] = (p.turns as f32 / 8.).min(1.);
        r[39] = flag(p.ability == a::REGENERATOR);
        r[40] = flag(p.ability == a::INTIMIDATE);
        r[41] = flag(p.ability == a::UNAWARE);
        r[42] = flag(p.item == Some(i::HEAVY_DUTY_BOOTS));
        r[43] = flag(p.item == Some(i::LEFTOVERS));
        r[44] = flag(p.item == Some(i::CHOICE_SCARF));
        r[45] = flag(p.item == Some(i::FOCUS_SASH) || p.ability == a::STURDY);
        r[46] = flag(p.item == Some(i::LIFE_ORB));
        r[47] = flag(p.effects.has(V::SLOW_START | V::PARADOX_BOOST));
        r[48] = flag(p.effects.has(V::ENCORE | V::LOCKED_MOVE));
        r[49] = flag(p.effects.has(V::TAUNT));
        r[50] = flag(p.effects.has(V::MUST_RECHARGE));
        r[51] = flag(p.effects.has(V::DESTINY_BOND));
        r[52] = flag(p.effects.has(V::CHARGING));
        if let Some(mon) = ctx.active_in(k, 0) {
            r[53] = mon.status_turns() as f32 / 8.;
            r[54] = mon.moves().iter().filter(|m| m.revealed).count() as f32 / 4.;
            r[55] = flag(mon.ability().known().is_some());
            r[56] = flag(mon.item() != pikapro_view::ItemState::Unknown);
        }
        for id in p.moves.into_iter().flatten() {
            let md = DEX.move_(id);
            r[57] = r[57].max(flag(md.self_switch.is_some()));
            r[58] = r[58].max(flag(md.status.is_some()));
            r[59] = r[59].max(flag(matches!(
                id,
                m::ENCORE | m::TAUNT | m::PROTECT | m::SUBSTITUTE
            )));
        }
    }
}

// All moves in the same Tera state share these five matchups. Cached
// values live in one call to the encoder and never cross observations.
#[derive(Clone, Copy)]
struct Matchups {
    reply: Attack,
    tera_outgoing: Attack,
    tera_incoming: Attack,
    outgoing: Attack,
    incoming: Attack,
}

// Evaluate plausible responses to each choice. A revealed switch-in,
// a predicted defensive Tera, and a speed reversal change safe options.
fn replies(
    row: &mut [f32],
    f: &Field,
    us: Unit,
    foe: Unit,
    move_id: Option<MoveId>,
    reserve: &[Unit],
    can_tera: bool,
    cached: Option<Matchups>,
) {
    let alternate = if can_tera { foe.tera() } else { foe };
    let alt = move_id.map_or_else(
        || potential(f, &us, &alternate).best,
        |id| estimate(f, &us, &alternate, id),
    );
    let reply = cached.map_or_else(|| potential(f, &alternate, &us), |v| v.reply);
    row[96] = alt.damage.min(2.);
    row[97] = alt.ko;
    row[98] = reply.best.damage.min(2.);
    row[99] = reply.best.ko;
    row[100] = reply.priority;
    row[101] = flag(can_tera);
    let mut highest = 0f32;
    let mut lowest = 1.5f32;
    let mut total = 0.;
    let mut kos = 0.;
    let mut revenge = 0f32;
    for p in reserve {
        let h = move_id.map_or_else(|| potential(f, &us, p).best, |id| estimate(f, &us, p, id));
        let amt = h.expected(p.hp);
        highest = highest.max(amt);
        lowest = lowest.min(amt);
        total += amt;
        kos += h.ko;
        if move_id.is_none() {
            let risk = potential(f, p, &us).best;
            revenge = revenge.max(risk.ko * (1. - us.before(p, f) * h.ko));
        }
    }
    row[102] = highest;
    row[103] = if reserve.is_empty() { 0. } else { lowest };
    row[104] = total / reserve.len().max(1) as f32;
    row[105] = kos / 5.;
    row[106] = revenge;
    row[107] = reserve.len() as f32 / 5.;
    let tera = us.tera();
    let after = cached.map_or_else(|| potential(f, &tera, &foe).best, |v| v.tera_outgoing.best);
    let risk = cached.map_or_else(|| potential(f, &foe, &tera).best, |v| v.tera_incoming.best);
    row[108] = after.damage.min(2.);
    row[109] = after.ko;
    row[110] = risk.damage.min(2.);
    row[111] = risk.ko;
    if let Some(id) = move_id {
        let md = DEX.move_(id);
        let mut boosted = us;
        for k in 0..5 {
            boosted.boosts[k] = (us.boosts[k] + row[72 + k].round() as i8).clamp(-6, 6);
        }
        let (attacked, danger) = if let Some(c) = cached.filter(|_| boosted.boosts == us.boosts) {
            (c.outgoing, c.incoming)
        } else {
            (potential(f, &boosted, &foe), potential(f, &foe, &boosted))
        };
        row[112] = attacked.best.damage.min(2.);
        row[113] = attacked.best.ko;
        row[114] = danger.best.damage.min(2.);
        row[115] = danger.best.ko;
        row[116] = boosted.before(&foe, f);
        row[117] = flag(id == m::REVIVAL_BLESSING);
        row[118] = flag(id == m::REST);
        row[119] = flag(id == m::TRICK || id == m::SWITCHEROO);
        row[120] = flag(foe.last.is_some_and(|m| DEX.move_(m).heal.is_some()));
        row[121] = flag(md.status == Some(StatusId::Sleep));
        row[122] = flag(id == m::ENCORE);
        row[123] = flag(id == m::TAUNT);
        row[124] = flag(id == m::WISH);
    } else {
        row[112] = flag(us.ability == a::MAGIC_GUARD);
        row[113] = flag(us.ability == a::PRANKSTER);
        row[114] = flag(us.ability == a::DROUGHT || us.ability == a::DRIZZLE);
        row[115] = flag(us.ability == a::WATER_ABSORB || us.ability == a::STORM_DRAIN);
        row[116] = flag(us.ability == a::VOLT_ABSORB || us.ability == a::LIGHTNING_ROD);
        row[117] = flag(us.ability == a::FLASH_FIRE);
        row[118] = flag(us.ability == a::DISGUISE);
        row[119] = flag(us.item == Some(i::AIR_BALLOON));
        row[120] = flag(us.item == Some(i::LIFE_ORB));
        row[121] =
            flag(us.moves.contains(&Some(m::RAPID_SPIN)) || us.moves.contains(&Some(m::DEFOG)));
        row[122] = flag(us.moves.contains(&Some(m::REVIVAL_BLESSING)));
        row[123] = flag(us.moves.contains(&Some(m::WISH)));
        row[124] = flag(us.moves.contains(&Some(m::STEALTH_ROCK)));
    }
    row[125] = flag(foe.effects.has(V::TAUNT | V::ENCORE | V::LOCKED_MOVE));
    row[126] = flag(foe.effects.has(V::MUST_RECHARGE));
    row[127] = flag(foe.effects.has(V::DESTINY_BOND));
}

impl Encoder for Features {
    fn size(&self) -> usize {
        WIDTH
    }

    fn encode(&self, view: &PlayerView<'_>, tables: &Tables, out: &mut [f32]) {
        self.encode_legal(view, tables, out, u16::MAX);
    }
}

impl Features {
    // The policy masks unavailable rows before pooling. Only the native
    // league skips their feature work. Other consumers keep all rows.
    pub fn encode_legal(&self, view: &PlayerView<'_>, tables: &Tables, out: &mut [f32], mask: u16) {
        out.fill(0.);
        let ctx = ViewCtx::new(view, tables);
        let field = Field::from_view(&ctx);
        let Some(user) = ctx
            .active_in(0, 0)
            .or_else(|| ctx.mons[0].iter().find(|r| r.team_pos == Some(0)))
        else {
            return;
        };
        let our = Unit::read(user, tables);
        let foe = Unit::read(ctx.active_in(1, 0).unwrap_or(&ctx.mons[1][0]), tables);
        let incoming = potential(&field, &foe, &our);
        let best = potential(&field, &our, &foe);
        global(&ctx, &field, our, foe, best, incoming, &mut out[..GLOBAL]);
        let forced = matches!(view.own.request, OwnRequest::ForceSwitch { .. });
        context(&ctx, &field, our, foe, out);
        let can_tera = !ctx.sides[1].tera_used;
        let mut reserves = [foe; 6];
        let mut n = 0;
        for m in &ctx.mons[1] {
            if m.present() && !m.is_fainted() && !m.is_active() {
                reserves[n] = Unit::read(m, tables);
                n += 1;
            }
        }
        let possible = &reserves[..n];
        let transformed = our.tera();
        let after = potential(&field, &foe, &transformed);
        // Tera is idempotent. These terms are shared across moves in a
        // single observation and never cross a request or a player.
        let tera_attack = potential(&field, &transformed, &foe);
        let mut cached = [None, None];
        for (idx, row) in out[GLOBAL..].chunks_exact_mut(ROW).enumerate() {
            if mask & (1 << idx) == 0 {
                continue;
            }
            if idx < 8 {
                let Some(id) = our.moves[idx / 2] else {
                    continue;
                };
                let tera = idx % 2 == 1;
                let u = if tera { &transformed } else { &our };
                encode_move(
                    row,
                    id,
                    &field,
                    u,
                    &foe,
                    if tera { after } else { incoming },
                    tera,
                );
                let entry = cached[usize::from(tera)].get_or_insert_with(|| {
                    let response = if can_tera {
                        potential(&field, &foe.tera(), u)
                    } else if tera {
                        after
                    } else {
                        incoming
                    };
                    Matchups {
                        reply: response,
                        tera_outgoing: tera_attack,
                        tera_incoming: after,
                        outgoing: if tera { tera_attack } else { best },
                        incoming: if tera { after } else { incoming },
                    }
                });
                replies(
                    row,
                    &field,
                    *u,
                    foe,
                    Some(id),
                    possible,
                    can_tera,
                    Some(*entry),
                );
            } else if let Some(mon) = ctx.mons[0]
                .iter()
                .find(|m| m.team_pos == Some((idx - 8) as u8))
            {
                if mon.is_active() || !mon.present() {
                    continue;
                }
                let unit = Unit::read(mon, tables);
                encode_switch(row, &field, unit, &foe, &our, incoming, forced);
                replies(row, &field, unit, foe, None, possible, can_tera, None);
            }
        }
    }
}
