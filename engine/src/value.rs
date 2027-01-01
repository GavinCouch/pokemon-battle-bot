//! Symmetric position evaluator. The search caller supplies reconstructed
//! hypotheses only. Synthetic training labels are recorded after play.
use crate::{
    damage::{Field, Hit, Unit, flag},
    evaluate::{Analysis, Reserve, best, status_loss, threat},
    model::Linear,
    priors::REVISION,
};
use pikapro::{
    Battle, Gimmick, Request, SideId, Status,
    data::{
        MoveCategory as Category, MoveTarget, StatusId,
        gen9::{DEX, abilities as a, items as i, moves as m},
    },
    state::Volatiles as V,
};
use safetensors::SafeTensors;
use std::{error::Error, path::Path};

mod coverage;
pub const SIDE: usize = 192;
pub type Input = [[f32; SIDE]; 2];

fn tactics(u: &Unit, f: &Field, out: &mut [f32]) {
    for &id in u.moves.iter().flatten() {
        let d = DEX.move_(id);
        out[0] = out[0].max(flag(
            d.heal.is_some()
                || matches!(
                    id,
                    m::WISH | m::STRENGTH_SAP | m::REST | m::MORNING_SUN | m::SYNTHESIS
                ),
        ));
        out[1] = out[1].max(flag(d.drain.is_some()));
        out[2] = out[2].max(flag(d.self_switch.is_some()));
        out[3] = out[3].max(flag(d.priority > 0 && d.category != Category::Status));
        out[4] = out[4].max(flag(d.status.is_some()));
        out[5] = out[5].max(flag(d.status == Some(StatusId::Sleep)));
        out[6] = out[6].max(flag(d.boosts.is_some() && d.target == MoveTarget::User));
        out[7] = out[7].max(flag(matches!(
            id,
            m::SHELL_SMASH | m::DRAGON_DANCE | m::QUIVER_DANCE | m::SHIFT_GEAR | m::VICTORY_DANCE
        )));
        out[8] = out[8].max(flag(matches!(id, m::ENCORE | m::TAUNT | m::DISABLE)));
        out[9] = out[9].max(flag(matches!(
            id,
            m::PROTECT | m::SPIKY_SHIELD | m::BANEFUL_BUNKER
        )));
        out[10] = out[10].max(flag(id == m::KNOCK_OFF));
        out[11] = out[11].max(flag(id == m::SUBSTITUTE));
        out[12] = out[12].max(flag(matches!(id, m::LEECH_SEED | m::SALT_CURE)));
        out[13] = out[13].max(flag(d.side_condition.is_some()));
        out[14] = out[14].max(flag(matches!(
            id,
            m::RAPID_SPIN | m::DEFOG | m::COURT_CHANGE | m::MORTAL_SPIN
        )));
        out[15] = out[15].max(flag(id == m::REVIVAL_BLESSING && f.lost[u.side] > 0));
    }
}

fn active(b: &Battle, f: &Field, u: &Unit, foe: &Unit, h: Hit, r: Hit, row: &mut [f32]) {
    let p = &b.state().sides[u.side].team[0];
    row[32] = u.hp;
    row[33] = flag(u.hp == 1.);
    row[34] = flag(u.hp <= 0.);
    row[35] = flag(u.item.is_some());
    row[36] = flag(p.terastallized);
    row[37] = flag(u.turns <= 1);
    row[38] = flag(u.choice() && u.last.is_some());
    row[39] = status_loss(p);
    row[40] = flag(u.status == pikapro_view::StatusKind::Paralysis);
    row[41] = flag(matches!(
        p.status,
        Status::Sleep { .. } | Status::Freeze { .. }
    ));
    row[42] = flag(matches!(p.status, Status::Toxic { .. } | Status::Poison));
    row[43] = flag(p.status == Status::Burn);
    row[44] = u.stats[0] / 400.;
    for k in 1..5 {
        row[44 + k] = (u.stat(k, false) / 360.).min(2.5);
    }
    row[49] = (u.speed(f) / 400.).min(2.5);
    row[50] = u.before(foe, f);
    row[51] = u.offense() / 3.;
    for (idx, &v) in u.boosts.iter().enumerate() {
        row[52 + idx] = v as f32 / 3.;
    }
    row[59] = flag(p.volatiles.has(V::LEECH_SEED | V::SALT_CURE | V::CURSE));
    row[60] = flag(p.volatiles.has(V::CONFUSION));
    row[61] = flag(p.volatiles.has(V::YAWN | V::PERISH_SONG));
    row[62] = flag(p.volatiles.has(V::SUBSTITUTE));
    row[63] = flag(p.volatiles.has(V::MUST_RECHARGE));
    row[64] = flag(p.volatiles.has(V::ENCORE | V::DISABLE | V::TAUNT));
    row[65] = flag(p.volatiles.has(V::LOCKED_MOVE | V::TWO_TURN_MOVE));
    row[66] = flag(p.volatiles.has(V::DESTINY_BOND));
    row[67] = flag(
        p.volatiles
            .has(V::QUARK_DRIVE | V::UNBURDEN | V::PROTOSYNTHESIS),
    );
    row[68] = flag(u.ability == a::UNAWARE);
    row[69] = flag(u.ability == a::REGENERATOR);
    row[70] =
        flag(matches!(u.item, Some(i::LEFTOVERS | i::BLACK_SLUDGE)) || u.ability == a::POISON_HEAL);
    row[71] = flag(u.item == Some(i::LIFE_ORB));
    row[72] = h.damage.min(2.);
    row[73] = h.expected(foe.hp);
    row[74] = h.ko;
    row[75] = h.hit;
    row[76] = h.efficacy.min(4.) / 2.;
    row[77] = h.priority as f32 / 3.;
    row[78] = flag(h.damage > 0. && h.damage * 2. >= foe.hp);
    row[79] = threat(f, u, foe, h, r);
    tactics(u, f, &mut row[80..96]);
    let t = u.tera();
    let (attack, _) = best(f, &t, foe);
    let (defense, _) = best(f, foe, &t);
    row[96] = attack.damage.min(2.);
    row[97] = attack.ko;
    row[98] = defense.damage.min(2.);
    row[99] = defense.ko;
    row[100] = flag(p.trapped);
    row[101] =
        flag(u.ability == a::SPEED_BOOST || u.ability == a::MOXIE || u.ability == a::BEAST_BOOST);
    row[102] = flag(p.volatiles.has(V::PROTECT));
    row[103] = flag(u.ability == a::INTIMIDATE);
    row[104] = p.moves.iter().map(|mv| mv.pp as f32).sum::<f32>().min(64.) / 64.;
    row[105] = p.protect_counter.min(4) as f32 / 4.;
    row[106] = flag(h.physical);
    row[107] = flag(h.stab);
    row[108] = flag(u.item == Some(i::FOCUS_SASH) || u.ability == a::STURDY);
    row[109] = flag(u.item == Some(i::CHOICE_SCARF));
    row[110] = flag(u.ability == a::MAGIC_GUARD);
    row[111] = flag(matches!(u.ability, a::MULTISCALE | a::SHADOW_SHIELD));
}

pub fn encode(b: &Battle, full: bool) -> Input {
    encode_with(&mut Analysis::new(b), full)
}

pub(crate) fn encode_with(board: &mut Analysis<'_>, full: bool) -> Input {
    let mut obs = [[0.; SIDE]; 2];
    let b = board.battle;
    let sides = &b.state().sides;
    let f = &b.state().field;
    let field = board.field;
    let current = board.current;
    let hits = board.hits.map(|pair| pair.0);
    for k in 0..2 {
        let side = SideId::BOTH[k];
        let row = &mut obs[k];
        let s = &sides[k];
        let foe = &current[1 - k];
        let c = s.conditions;
        row[0] = board.material[k] / 6.;
        row[1] = s.pokemon_left() as f32 / 6.;
        row[2] = if b.format().gimmicks.contains(Gimmick::MegaEvolve) {
            let dex = b.format().dex;
            let mega_alive = s.team.iter().any(|p| {
                p.hp > 0
                    && p.item
                        .is_some_and(|it| dex.item(it).mega.iter().any(|&(_, mega)| mega == p.species))
            });
            let mega_ready = !s.gimmicks_used.contains(Gimmick::MegaEvolve)
                && s.team.iter().any(|p| p.hp > 0 && p.can_mega_evo.is_some());
            flag(mega_alive || mega_ready)
        } else {
            flag(!s.gimmicks_used.contains(Gimmick::Terastallize))
        };
        row[3] = flag(matches!(b.request(side), Request::ForceSwitch { .. }));
        row[4] = flag(b.request(side) == Request::Wait);
        row[5] = (b.state().turn as f32 / 50.).min(1.);
        row[6] = f.trick_room_turns as f32 / 5.;
        row[7] = c.tailwind as f32 / 4.;
        row[8] = c.reflect as f32 / 8.;
        row[9] = c.light_screen as f32 / 8.;
        row[10] = c.aurora_veil as f32 / 8.;
        row[11] = c.stealth_rock as f32;
        row[12] = c.spikes as f32 / 3.;
        row[13] = c.toxic_spikes as f32 / 2.;
        row[14] = c.sticky_web as f32;
        row[15] = flag(s.future_moves[0].is_some());
        active(b, &field, &current[k], foe, hits[k], hits[1 - k], row);
        let mut alternatives = 0.;
        for (index, p) in s.team.iter().enumerate() {
            if p.hp == 0 {
                continue;
            }
            let hp = p.hp as f32 / p.max_hp().max(1) as f32;
            row[16] += hp / 6.;
            row[17] += flag(hp == 1.) / 6.;
            row[18] += flag(hp < 0.25) / 6.;
            row[19] += flag(p.status != Status::None) / 6.;
            row[20] += status_loss(p) / 3.;
            row[21] += flag(p.item.is_some()) / 6.;
            row[22] += flag(p.ability == a::REGENERATOR);
            row[23] += flag(p.ability == a::INTIMIDATE);
            row[24] += flag(p.ability == a::UNAWARE);
            row[25] += flag(
                p.moves
                    .iter()
                    .any(|mv| mv.id == m::REVIVAL_BLESSING && mv.pp > 0),
            );
            row[26] += flag(p.moves.iter().any(|mv| {
                matches!(mv.id, m::STEALTH_ROCK | m::SPIKES | m::STICKY_WEB) && mv.pp > 0
            }));
            row[27] +=
                flag(p.moves.iter().any(|mv| {
                    matches!(mv.id, m::RAPID_SPIN | m::DEFOG | m::MORTAL_SPIN) && mv.pp > 0
                }));
            row[28] = row[28].max(p.stats.0[5] as f32 / 350.);
            row[29] += flag(p.item == Some(i::HEAVY_DUTY_BOOTS)) / 6.;
            row[30] += flag(
                p.moves
                    .iter()
                    .any(|mv| DEX.move_(mv.id).heal.is_some() && mv.pp > 0),
            ) / 6.;
            row[31] += flag(p.moves.iter().any(|mv| {
                DEX.move_(mv.id).priority > 0 && DEX.move_(mv.id).category != Category::Status
            })) / 6.;
            if index == 0 {
                continue;
            }
            let Reserve {
                unit: reserve,
                cost,
                attack: out,
                incoming: risk,
            } = board.reserve(k, index);
            row[112] += cost;
            if reserve.hp <= 0. {
                row[113] += 1.;
                continue;
            }
            let ahead = reserve.before(foe, &field);
            let quality =
                threat(&field, &reserve, foe, out, risk) - threat(&field, foe, &reserve, risk, out);
            row[114] = row[114].max(reserve.hp);
            row[115] = row[115].max(out.damage.min(2.));
            row[116] = row[116].max(out.ko);
            row[117] = row[117].max(out.ko * ahead);
            row[118] = row[118].max((1. - risk.ko) * out.ko);
            row[119] = row[119].max((1. - risk.damage).max(0.));
            row[120] = row[120].max(quality + 1.);
            row[121] += quality;
            row[122] += ahead;
            row[123] += risk.ko;
            row[124] += out.ko;
            row[125] += (reserve.hp - risk.damage).max(0.);
            row[126] += flag(risk.damage < 0.33 && out.damage > 0.33);
            alternatives += 1.;
        }
        row[127] = alternatives / 5.;
        if alternatives > 0. {
            for x in &mut row[121..127] {
                *x /= alternatives;
            }
        }
    }
    if full {
        coverage::encode(board, &mut obs);
    }
    obs
}

pub struct Value {
    pub width: usize,
    hidden: usize,
    compare_hidden: usize,
    shared: Linear,
    compare: Linear,
    output: Linear,
}

impl Value {
    pub fn load(path: &Path) -> Result<Self, Box<dyn Error>> {
        Self::load_for(path, "gen9randombattle")
    }

    pub fn load_for(path: &Path, format: &str) -> Result<Self, Box<dyn Error>> {
        if !matches!(format, "gen9randombattle" | "gen9ou" | "gen9championsou") {
            return Err("Unsupported model format".into());
        }
        let data = std::fs::read(path)?;
        let (_, header) = SafeTensors::read_metadata(&data)?;
        let metadata = header.metadata().as_ref().ok_or("Missing value manifest")?;
        let (width, hidden, compare_hidden) =
            match metadata.get("architecture").map(String::as_str) {
                Some("value-v1") => (128, 64, 32),
                Some("value-v2") => (SIDE, 64, 32),
                Some("value-v3") => (SIDE, 192, 96),
                _ => return Err("Invalid evaluator architecture".into()),
            };
        for (key, expected) in [("revision", REVISION), ("format", format)] {
            if metadata.get(key).map(String::as_str) != Some(expected) {
                return Err(format!("Value {key} mismatch").into());
            }
        }
        let file = SafeTensors::deserialize(&data)?;
        Ok(Self {
            width,
            hidden,
            compare_hidden,
            shared: Linear::load(&file, "shared", width, hidden)?,
            compare: Linear::load(&file, "compare", hidden * 2, compare_hidden)?,
            output: Linear::load(&file, "output", compare_hidden, 1)?,
        })
    }

    pub fn predict(&self, x: &Input) -> f32 {
        let mut h = [0.; 384];
        let pair = &mut h[..self.hidden * 2];
        for k in 0..2 {
            self.shared.apply(
                &x[k][..self.width],
                &mut pair[k * self.hidden..(k + 1) * self.hidden],
            );
        }
        for a in pair.iter_mut() {
            *a = a.max(0.);
        }
        let mut y_buf = [0.; 96];
        let y = &mut y_buf[..self.compare_hidden];
        let mut z = [0.];
        let mut score = 2. * (x[0][0] - x[1][0]);
        for k in 0..2 {
            self.compare.apply(pair, y);
            for a in y.iter_mut() {
                *a = a.max(0.);
            }
            self.output.apply(y, &mut z);
            score += if k == 0 { z[0] } else { -z[0] };
            pair.rotate_left(self.hidden);
        }
        score.tanh()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::{
        Format, PokemonSet, Seed, Team,
        data::champions::{
            abilities as ca, items as ci, moves as cm,
            species::{LATIOS, LATIOS_MEGA, ROTOM_WASH},
        },
    };

    #[test]
    fn champions_mega_feature_stays_active_while_mega_lives() {
        let mut format = Format::gen9_champions_ou();
        format.team_size = (1, 6);
        let latios = PokemonSet::new(LATIOS)
            .with_level(50)
            .with_ability(ca::LEVITATE)
            .with_item(ci::LATIOSITE)
            .with_investment(pikapro::Investment::StatPoints(pikapro::data::Stats([0; 6])))
            .with_moves(&[cm::DRACO_METEOR, cm::LUSTER_PURGE]);
        let rotom = PokemonSet::new(ROTOM_WASH)
            .with_level(50)
            .with_ability(ca::LEVITATE)
            .with_investment(pikapro::Investment::StatPoints(pikapro::data::Stats([0; 6])))
            .with_moves(&[cm::HYDRO_PUMP]);
        let before = Battle::from_sample(
            format.clone(),
            [Team::new(vec![latios.clone()]), Team::new(vec![rotom.clone()])],
            Seed::fast(1),
            |state| {
                state.turn = 1;
                state.sides[0].active[0] = Some(0);
                state.sides[1].active[0] = Some(0);
                state.sides[0].team[0].can_mega_evo = Some(LATIOS_MEGA);
                [Request::Move; 2]
            },
        )
        .unwrap();
        let after = Battle::from_sample(
            format.clone(),
            [Team::new(vec![latios.clone()]), Team::new(vec![rotom.clone()])],
            Seed::fast(1),
            |state| {
                state.turn = 1;
                state.sides[0].active[0] = Some(0);
                state.sides[1].active[0] = Some(0);
                state.sides[0].gimmicks_used.insert(Gimmick::MegaEvolve);
                state.sides[0].team[0].species = LATIOS_MEGA;
                state.sides[0].team[0].can_mega_evo = None;
                [Request::Move; 2]
            },
        )
        .unwrap();
        let fainted = Battle::from_sample(
            format,
            [Team::new(vec![latios]), Team::new(vec![rotom])],
            Seed::fast(1),
            |state| {
                state.turn = 1;
                state.sides[0].active[0] = Some(0);
                state.sides[1].active[0] = Some(0);
                state.sides[0].gimmicks_used.insert(Gimmick::MegaEvolve);
                state.sides[0].team[0].species = LATIOS_MEGA;
                state.sides[0].team[0].hp = 0;
                [Request::Move; 2]
            },
        )
        .unwrap();
        assert_eq!(encode(&before, true)[0][2], 1.0);
        assert_eq!(encode(&after, true)[0][2], 1.0);
        assert_eq!(encode(&after, true)[0][36], 0.0);
        assert_eq!(encode(&fainted, true)[0][2], 0.0);
    }
}
