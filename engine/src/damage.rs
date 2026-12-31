//! Cheap features for the policy. Actual rolls in a search use the simulator.
use pikapro::data::{
    AbilityId, ItemId, MoveCategory, MoveFlags, MoveId, MoveTarget, SpeciesId, Type, TypeSet,
    gen9::{DEX, abilities as a, items as i, moves as m},
};
use pikapro::state::{SideCondition as Cond, Terrain, Weather};
use pikapro_rl::{
    encode::{MonRef, ViewCtx},
    tables::Tables,
};
use pikapro_view::{ItemState, PublicVolatiles as V, StatusKind as Status};

use crate::priors::Evidence;

#[derive(Clone, Copy)]
pub struct Field {
    pub weather: Option<Weather>,
    pub terrain: Option<Terrain>,
    pub trick: bool,
    pub guards: [[u8; 15]; 2],
    pub lost: [u8; 2],
}

impl Field {
    pub fn from_view(ctx: &ViewCtx<'_>) -> Self {
        let f = ctx.view.field();
        Self {
            weather: f.weather,
            terrain: f.terrain,
            trick: f.trick_room.is_some(),
            guards: ctx.sides.map(|s| Cond::ALL.map(|c| s.condition(c).layers)),
            lost: ctx.sides.map(|s| s.fainted),
        }
    }

    pub fn layers(&self, side: usize, condition: Cond) -> f32 {
        self.guards[side][condition as usize] as f32
    }

    pub fn entry(&self, u: Unit) -> f32 {
        if u.item == Some(i::HEAVY_DUTY_BOOTS) || u.ability == a::MAGIC_GUARD {
            return 0.;
        }
        let rocks = self.layers(u.side, Cond::StealthRock) * 0.125 * effect(Type::Rock, u.types);
        let spikes = if u.grounded() {
            [0., 0.125, 1. / 6., 0.25][self.layers(u.side, Cond::Spikes).min(3.) as usize]
        } else {
            0.
        };
        rocks + spikes
    }
}

#[derive(Clone, Copy)]
pub struct Unit {
    pub side: usize,
    pub id: SpeciesId,
    pub level: u8,
    pub hp: f32,
    pub original: TypeSet,
    pub types: TypeSet,
    pub tera: Option<Type>,
    pub used: bool,
    pub stats: [f32; 6],
    pub boosts: [i8; 7],
    pub ability: AbilityId,
    pub item: Option<ItemId>,
    pub moves: [Option<MoveId>; 4],
    pub status: Status,
    pub effects: V,
    pub last: Option<MoveId>,
    pub turns: u8,
}

pub fn flag(b: bool) -> f32 {
    u8::from(b) as f32
}
fn stage(n: i8) -> f32 {
    if n >= 0 {
        1. + n as f32 * 0.5
    } else {
        2. / (2. - n as f32)
    }
}
fn effect(ty: Type, def: TypeSet) -> f32 {
    ty.against_set(def).apply(16) as f32 / 16.
}

/// This array includes HP at zero. BoostId and the simulator do not.
pub(crate) fn paradox_bonus(stats: &mut [f32; 6], stat: u8) {
    let index = usize::from(stat) + 1;
    if let Some(value) = stats.get_mut(index) {
        *value *= if index == 5 { 1.5 } else { 5325. / 4096. };
    }
}

impl Unit {
    pub fn use_spread(&mut self, set: &pikapro::PokemonSet, dex: &pikapro::data::Dex) {
        let base = dex.species(self.id).base_stats;
        let (evs, ivs) = set.investment.effective();
        self.stats = pikapro::data::Stat::ALL.map(|st| {
            pikapro::stats::calc_stat(st, base[st], ivs[st], evs[st], self.level, set.nature) as f32
        })
    }

    pub fn read(mon: &MonRef<'_>, tables: &Tables) -> Self {
        let id = mon.species().unwrap_or_default();
        let species = tables.dex.species(id);
        let evidence = Evidence::from_mon(mon, tables.format);
        let set = if !mon.own && mon.present() {
            evidence.mode()
        } else {
            None
        };
        let ability = mon
            .ability()
            .known()
            .or(set.map(|s| s.ability))
            .unwrap_or(species.abilities.primary);
        let item = match mon.item() {
            ItemState::Unknown => set.and_then(|s| s.item),
            ItemState::Known(i) => Some(i),
            _ => None,
        };
        let level = mon.level().max(1);
        let mut stats = mon
            .exact_stats()
            .map(|s| s.map(f32::from))
            .unwrap_or_else(|| {
                let mut n = species
                    .base_stats
                    .0
                    .map(|v| ((2. * v as f32 + 52.) * level as f32 * 0.01).floor() + 5.);
                n[0] += level as f32 + 5.;
                n
            });
        for n in &mut stats {
            *n = (*n).max(1.);
        }
        if let Some(stat) = mon.active.and_then(|a| a.boosted_stat) {
            paradox_bonus(&mut stats, stat as u8);
        }
        let mut moves = evidence.moves;
        if let Some(s) = set {
            for &id in s.moves.iter() {
                if !moves.contains(&Some(id))
                    && let Some(x) = moves.iter_mut().find(|x| x.is_none())
                {
                    *x = Some(id);
                }
            }
        }
        let champions = tables.mechanics == pikapro::Mechanics::Champions;
        let types = mon.types(tables).map_or(species.types, |t| t.set);
        let mut result = Self {
            side: usize::from(!mon.own),
            id,
            level,
            hp: mon.hp_frac(),
            original: species.types,
            types,
            tera: if champions {
                None
            } else {
                mon.tera_type(tables)
                    .or_else(|| set.and_then(|s| s.tera_type))
            },
            used: mon.terastallized()
                || (champions
                    && mon
                        .public
                        .is_some_and(|p| p.flags.has(pikapro_view::MonFlags::MEGA))),
            stats,
            boosts: mon.boosts(),
            ability,
            item,
            moves,
            status: mon.status(),
            effects: mon.active.map(|s| s.volatiles).unwrap_or_default(),
            last: mon.active.and_then(|s| s.last_move),
            turns: mon.active.map_or(0, |s| s.turns_active),
        };
        if evidence.ou
            && let Some(s) = set
        {
            result.use_spread(s, tables.dex);
        }
        result
    }

    pub fn tera(mut self) -> Self {
        if let Some(t) = self.tera {
            self.used = true;
            if t != Type::Stellar {
                self.types = TypeSet::mono(t);
            }
        }
        self
    }

    pub fn gimmick(mut self, dex: &pikapro::data::Dex, champions: bool) -> Self {
        if !champions {
            return self.tera();
        }
        let Some(item) = self.item else {
            return self;
        };
        let old = dex.species(self.id);
        let stone = dex.item(item);
        let mega_id = stone
            .mega
            .iter()
            .find(|&&(base, _)| base == self.id)
            .or_else(|| stone.mega.iter().find(|&&(base, _)| base == old.base_species))
            .map(|&(_, mega)| mega);
        let Some(mega_id) = mega_id else {
            return self;
        };
        let form = dex.species(mega_id);
        self.used = true;
        self.id = mega_id;
        self.types = form.types;
        self.ability = form.abilities.primary;
        let scale = 2. * self.level as f32 * 0.01;
        for k in 1..6 {
            let delta = (form.base_stats.0[k] as f32 - old.base_stats.0[k] as f32) * scale;
            self.stats[k] = (self.stats[k] + delta.round()).max(1.);
        }
        self
    }

    pub fn grounded(&self) -> bool {
        !self.types.contains(Type::Flying)
            && self.ability != a::LEVITATE
            && self.item != Some(i::AIR_BALLOON)
    }

    pub fn choice(&self) -> bool {
        matches!(
            self.item,
            Some(i::CHOICE_BAND | i::CHOICE_SPECS | i::CHOICE_SCARF)
        ) || self.ability == a::GORILLA_TACTICS
    }

    pub fn stat(&self, idx: usize, unaware: bool) -> f32 {
        let mut v = self.stats[idx];
        if !unaware {
            v *= stage(self.boosts[idx - 1]);
        }
        if idx == 1 {
            if matches!(self.ability, a::HUGE_POWER | a::PURE_POWER) {
                v *= 2.;
            }
            if self.ability == a::GUTS && self.status != Status::None {
                v *= 1.5;
            }
            if self.item == Some(i::CHOICE_BAND) || self.ability == a::GORILLA_TACTICS {
                v *= 1.5;
            }
        }
        if idx == 2 && self.ability == a::FUR_COAT {
            v *= 2.;
        }
        if idx == 3 && self.item == Some(i::CHOICE_SPECS) {
            v *= 1.5;
        }
        if idx == 4 && self.item == Some(i::ASSAULT_VEST) {
            v *= 1.5;
        }
        if matches!(idx, 2 | 4) && self.item == Some(i::EVIOLITE) {
            v *= 1.5;
        }
        v
    }

    pub fn speed(&self, field: &Field) -> f32 {
        let mut v = self.stat(5, false);
        if self.status == Status::Paralysis && self.ability != a::QUICK_FEET {
            v *= 0.5;
        }
        if self.item == Some(i::CHOICE_SCARF)
            || self.ability == a::QUICK_FEET && self.status != Status::None
        {
            v *= 1.5;
        }
        if field.layers(self.side, Cond::Tailwind) > 0. {
            v *= 2.;
        }
        if matches!(
            (field.weather, self.ability),
            (Some(Weather::Sun), a::CHLOROPHYLL)
                | (Some(Weather::Rain), a::SWIFT_SWIM)
                | (Some(Weather::Sand), a::SAND_RUSH)
                | (Some(Weather::Snow), a::SLUSH_RUSH)
        ) || field.terrain == Some(Terrain::Electric) && self.ability == a::SURGE_SURFER
        {
            v *= 2.;
        }
        v.floor()
    }

    pub fn before(&self, foe: &Self, field: &Field) -> f32 {
        let n = self.speed(field) - foe.speed(field);
        if n == 0. {
            0.5
        } else {
            flag((n > 0.) != field.trick)
        }
    }

    pub fn offense(&self) -> f32 {
        self.boosts[if self.stats[1] > self.stats[3] { 0 } else { 2 }] as f32
    }
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Hit {
    pub damage: f32,
    pub hit: f32,
    pub ko: f32,
    pub priority: i8,
    pub efficacy: f32,
    pub physical: bool,
    pub stab: bool,
}

impl Hit {
    pub fn expected(self, hp: f32) -> f32 {
        self.hit * self.damage.min(hp)
    }
    pub fn score(self, hp: f32) -> f32 {
        self.expected(hp) + self.ko * 0.48
    }
}

pub fn estimate(field: &Field, us: &Unit, them: &Unit, id: MoveId) -> Hit {
    use Type::*;
    let md = DEX.move_(id);
    let at = us.ability;
    let ab = if matches!(at, a::MOLD_BREAKER | a::TURBOBLAZE | a::TERAVOLT)
        || matches!(id, m::SUNSTEEL_STRIKE | m::MOONGEIST_BEAM)
    {
        AbilityId::NONE
    } else {
        them.ability
    };
    let status = md.category == MoveCategory::Status;
    let mut ty = md.ty;
    let mut physical = md.category == MoveCategory::Physical;
    if id == m::TERA_BLAST && us.used {
        ty = us.tera.unwrap_or(Normal);
        physical = us.stat(1, false) > us.stat(3, false);
    } else if id == m::WEATHER_BALL {
        ty = match field.weather {
            Some(Weather::Sun) => Fire,
            Some(Weather::Rain) => Water,
            Some(Weather::Sand) => Rock,
            Some(Weather::Snow) => Ice,
            _ => Normal,
        }
    } else if ty == Normal {
        ty = match at {
            a::PIXILATE => Fairy,
            a::REFRIGERATE => Ice,
            a::AERILATE => Flying,
            a::GALVANIZE => Electric,
            _ => ty,
        };
    }
    let priority = md.priority
        + i8::from(
            status && at == a::PRANKSTER
                || id == m::GRASSY_GLIDE && field.terrain == Some(Terrain::Grassy) && us.grounded()
                || ty == Flying && at == a::GALE_WINGS && us.hp == 1.,
        );
    let def = them.types;
    let flags = md.flags;
    let blocked = Hit {
        priority,
        physical,
        ..Hit::default()
    };
    let mut chance = md.accuracy.unwrap_or(100) as f32 * 0.01;
    if at == a::COMPOUND_EYES {
        chance *= 1.3;
    }
    if us.item == Some(i::WIDE_LENS) {
        chance *= 1.1;
    }
    if md.accuracy.is_some() {
        chance *= stage(us.boosts[5] - them.boosts[6]);
    }
    if at == a::NO_GUARD
        || ab == a::NO_GUARD
        || matches!(id, m::THUNDER | m::HURRICANE) && field.weather == Some(Weather::Rain)
        || id == m::BLIZZARD && field.weather == Some(Weather::Snow)
    {
        chance = 1.;
    }
    chance = chance.min(1.);
    let foe = !matches!(
        md.target,
        MoveTarget::User | MoveTarget::AllySide | MoveTarget::All | MoveTarget::Allies
    );
    if foe
        && (priority > 0
            && (field.terrain == Some(Terrain::Psychic) && them.grounded()
                || matches!(ab, a::ARMOR_TAIL | a::QUEENLY_MAJESTY | a::DAZZLING)
                || at == a::PRANKSTER && status && def.contains(Dark))
            || flags.contains(MoveFlags::SOUND) && ab == a::SOUNDPROOF
            || flags.contains(MoveFlags::BULLET) && ab == a::BULLETPROOF
            || flags.contains(MoveFlags::POWDER)
                && (def.contains(Grass)
                    || ab == a::OVERCOAT
                    || them.item == Some(i::SAFETY_GOGGLES)))
    {
        return blocked;
    }
    if status {
        let immune = foe
            && (ab == a::GOOD_AS_GOLD
                || ab == a::MAGIC_BOUNCE && flags.contains(MoveFlags::REFLECTABLE)
                || md.status.is_some()
                    && (them.status != Status::None || them.effects.has(V::SUBSTITUTE))
                || id == m::TOXIC && (def.contains(Poison) || def.contains(Steel))
                || id == m::THUNDER_WAVE && (def.contains(Ground) || def.contains(Electric))
                || id == m::WILL_O_WISP && def.contains(Fire)
                || id == m::LEECH_SEED && (def.contains(Grass) || them.effects.has(V::LEECH_SEED)));
        return Hit {
            hit: if immune { 0. } else { chance },
            ..blocked
        };
    }
    if matches!(id, m::FAKE_OUT | m::FIRST_IMPRESSION) && us.turns > 1 {
        return blocked;
    }
    let mut eff = if ty == Stellar {
        1. + flag(them.used)
    } else {
        effect(ty, def)
    };
    if id == m::FREEZE_DRY && def.contains(Water) {
        eff *= 4.;
    }
    if eff == 0.
        && (at == a::SCRAPPY && matches!(ty, Normal | Fighting) || id == m::THOUSAND_ARROWS)
    {
        eff = 1.;
    }
    if eff == 0.
        || matches!(
            (ty, ab),
            (Fire, a::FLASH_FIRE | a::WELL_BAKED_BODY)
                | (Water, a::DRY_SKIN | a::STORM_DRAIN | a::WATER_ABSORB)
                | (Grass, a::SAP_SIPPER)
                | (Electric, a::VOLT_ABSORB | a::LIGHTNING_ROD | a::MOTOR_DRIVE)
                | (Ground, a::EARTH_EATER | a::LEVITATE)
        )
        || ty == Ground && them.item == Some(i::AIR_BALLOON)
        || id == m::POLTERGEIST && them.item.is_none()
        || ab == a::WONDER_GUARD && eff <= 1.
    {
        return blocked;
    }

    let mut power = md.base_power as f32;
    match id {
        m::ACROBATICS if us.item.is_none() => power *= 2.,
        m::KNOCK_OFF if them.item.is_some() => power *= 1.5,
        m::FACADE if us.status != Status::None => power *= 2.,
        m::HEX | m::INFERNAL_PARADE if them.status != Status::None => power *= 2.,
        m::WATER_SPOUT | m::ERUPTION | m::DRAGON_ENERGY => power *= us.hp,
        m::GRASS_KNOT | m::LOW_KICK => {
            power = match DEX.species(them.id).weight_hg {
                0..=99 => 20.,
                100..=249 => 40.,
                250..=499 => 60.,
                500..=999 => 80.,
                1000..=1999 => 100.,
                _ => 120.,
            }
        }
        m::HEAVY_SLAM | m::HEAT_CRASH => {
            power = match DEX.species(us.id).weight_hg / DEX.species(them.id).weight_hg.max(1) {
                0..=1 => 40.,
                2 => 60.,
                3 => 80.,
                4 => 100.,
                _ => 120.,
            }
        }
        m::STORED_POWER | m::POWER_TRIP => {
            power = 20. * (1. + us.boosts.iter().map(|&b| b.max(0) as f32).sum::<f32>())
        }
        m::GYRO_BALL => power = (25. * them.speed(field) / us.speed(field).max(1.) + 1.).min(150.),
        m::ELECTRO_BALL => power = 80.,
        m::LAST_RESPECTS => power = 50. * (1. + field.lost[us.side] as f32),
        m::RAGE_FIST => power = if us.hp < 0.94 { 100. } else { 50. },
        m::WEATHER_BALL if field.weather.is_some() => power = 100.,
        _ => {}
    }
    let attack = if id == m::BODY_PRESS {
        us.stat(2, ab == a::UNAWARE)
    } else if id == m::FOUL_PLAY {
        them.stat(1, false)
    } else {
        us.stat(if physical { 1 } else { 3 }, ab == a::UNAWARE)
    };
    let def_stat = if physical || matches!(id, m::PSYSHOCK | m::PSYSTRIKE | m::SECRET_SWORD) {
        2
    } else {
        4
    };
    let mut defense = them.stat(def_stat, at == a::UNAWARE || id == m::SACRED_SWORD);
    if def_stat == 2 && def.contains(Ice) && field.weather == Some(Weather::Snow)
        || def_stat == 4 && def.contains(Rock) && field.weather == Some(Weather::Sand)
    {
        defense *= 1.5;
    }
    if at == a::TECHNICIAN && power <= 60. {
        power *= 1.5;
    }
    if at == a::SHARPNESS && flags.contains(MoveFlags::SLICING)
        || at == a::STRONG_JAW && flags.contains(MoveFlags::BITE)
    {
        power *= 1.5;
    }
    if at == a::SHEER_FORCE && !md.secondaries.is_empty()
        || at == a::TOUGH_CLAWS && flags.contains(MoveFlags::CONTACT)
    {
        power *= 1.3;
    }
    let stab = us.original.contains(ty);
    let mut mult =
        eff * 0.925 * (1. + flag(stab) * 0.5 + flag(us.used && us.tera == Some(ty)) * 0.5);
    if us.item == Some(i::LIFE_ORB) {
        mult *= 1.3;
    }
    if us.item == Some(i::EXPERT_BELT) && eff > 1. {
        mult *= 1.2;
    }
    if us.item == Some(i::LIGHT_BALL) {
        mult *= 2.;
    }
    if at == a::SUPREME_OVERLORD {
        mult *= 1. + 0.1 * field.lost[us.side] as f32;
    }
    if at == a::ADAPTABILITY && us.types.contains(ty)
        || at == a::SWORD_OF_RUIN && physical
        || at == a::BEADS_OF_RUIN && !physical
        || at == a::TRANSISTOR && ty == Electric
    {
        mult *= 1.33;
    }
    if at == a::TINTED_LENS && eff < 1. || at == a::WATER_BUBBLE && ty == Water {
        mult *= 2.;
    }
    if (at == a::DRAGONS_MAW && ty == Dragon)
        || (us.hp < 0.334
            && matches!(
                (at, ty),
                (a::OVERGROW, Grass) | (a::BLAZE, Fire) | (a::TORRENT, Water) | (a::SWARM, Bug)
            ))
    {
        mult *= 1.5;
    }
    if physical && us.status == Status::Burn && id != m::FACADE && at != a::GUTS {
        mult *= 0.5;
    }
    if matches!(ab, a::MULTISCALE | a::SHADOW_SHIELD) && them.hp == 1.
        || ab == a::THICK_FAT && matches!(ty, Fire | Ice)
        || ab == a::ICE_SCALES && !physical
    {
        mult *= 0.5;
    }
    if matches!(ab, a::SOLID_ROCK | a::PRISM_ARMOR | a::FILTER) && eff > 1. {
        mult *= 0.75;
    }
    match (field.weather, ty) {
        (Some(Weather::Sun), Fire) | (Some(Weather::Rain), Water) => mult *= 1.5,
        (Some(Weather::Sun), Water) | (Some(Weather::Rain), Fire) => mult *= 0.5,
        _ => {}
    }
    if us.grounded()
        && matches!(
            (field.terrain, ty),
            (Some(Terrain::Electric), Electric)
                | (Some(Terrain::Psychic), Psychic)
                | (Some(Terrain::Grassy), Grass)
        )
    {
        mult *= 1.3;
    }
    let screen = if physical {
        Cond::Reflect
    } else {
        Cond::LightScreen
    };
    if at != a::INFILTRATOR
        && (field.layers(them.side, screen) + field.layers(them.side, Cond::AuroraVeil) > 0.)
        && !matches!(id, m::BRICK_BREAK | m::PSYCHIC_FANGS)
    {
        mult *= 0.5;
    }
    let hits = match md.multihit {
        Some((lo, hi)) if lo == hi || at == a::SKILL_LINK => hi as f32,
        Some(_) => {
            if us.item == Some(i::LOADED_DICE) {
                4.5
            } else {
                3.1
            }
        }
        None => 1.,
    };
    let mut damage = if power > 0. {
        ((0.4 * us.level as f32 + 2.) * power * attack / defense / 50. + 2.) * mult * hits
            / them.stats[0]
    } else {
        0.
    };
    match id {
        m::SEISMIC_TOSS | m::NIGHT_SHADE => damage = us.level as f32 / them.stats[0],
        m::ENDEAVOR => damage = (them.hp - us.hp * us.stats[0] / them.stats[0]).max(0.),
        m::NATURES_MADNESS | m::SUPER_FANG | m::RUINATION => damage = them.hp * 0.5,
        m::FINAL_GAMBIT => damage = us.hp * us.stats[0] / them.stats[0],
        m::TRIPLE_AXEL => damage *= 1.8,
        m::POPULATION_BOMB => damage *= 0.78,
        m::SURGING_STRIKES | m::WICKED_BLOW | m::FLOWER_TRICK => damage *= 1.5,
        _ => {}
    }
    if ab == a::DISGUISE && them.id == pikapro::data::gen9::species::MIMIKYU && hits <= 1. {
        damage = 0.125;
    }
    let protected = hits <= 1.
        && (them.hp == 1. && (ab == a::STURDY || them.item == Some(i::FOCUS_SASH))
            || them.effects.has(V::SUBSTITUTE)
                && at != a::INFILTRATOR
                && !flags.contains(MoveFlags::SOUND));
    let ko = if protected || damage <= 0. {
        0.
    } else {
        chance * ((damage - them.hp) / (0.165 * damage) + 0.5).clamp(0., 1.)
    };
    Hit {
        hit: chance,
        damage,
        ko,
        priority,
        efficacy: eff,
        physical,
        stab,
    }
}
