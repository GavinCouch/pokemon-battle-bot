//! Resident inference for learning/expert_model.py. The predictor cannot
//! see a legal menu. Its forecast is projected onto legal choices later,
//! separately in each hypothetical world.
use super::{CONTEXT, Input, Position, ROW, base, mv_slot};
use crate::{
    features::move_class,
    model::{Linear, read},
    priors::REVISION,
};
use pikapro::{
    Battle, SideId,
    data::{MoveId, SpeciesId},
    request::MoveChoices,
};
use safetensors::SafeTensors;
use std::{error::Error, path::Path};

mod combination;
mod response;
pub use response::{Pending, Styles};

const MOVES: usize = 1024;
const SPECIES: usize = 2048;

pub struct Expert {
    sp: Vec<f32>,
    mv: Vec<f32>,
    member: Linear,
    context: Linear,
    refine: Linear,
    kind: Linear,
    move_head: Linear,
    family: Linear,
    query: Linear,
    key: Linear,
    destination: Linear,
    prior: Vec<f32>,
    tactical: Option<Tactical>,
    mechanics: Option<Mechanics>,
    pairs: Option<combination::Pairs>,
    partners: Option<combination::Pairs>,
    response: Option<response::Response>,
}

pub struct Forecast {
    pub kind: [f32; 3],
    pub moves: [f32; MOVES],
    pub switch: [f32; 5],
    pub family: [f32; 28],
}

fn relu(x: f32) -> f32 {
    x.max(0.)
}

impl Expert {
    pub fn load(path: &Path) -> Result<Self, Box<dyn Error>> {
        let bytes = std::fs::read(path)?;
        let (_, header) = SafeTensors::read_metadata(&bytes)?;
        let metadata = header
            .metadata()
            .as_ref()
            .ok_or("Missing expert manifest")?;
        for (key, expected) in [("revision", REVISION), ("format", "gen9ou")] {
            if metadata.get(key).map(String::as_str) != Some(expected) {
                return Err(format!("Expert {key} mismatch").into());
            }
        }
        let f = SafeTensors::deserialize(&bytes)?;
        let tactical = match metadata.get("architecture").map(String::as_str) {
            Some("ou-public-v1") => None,
            Some(
                "ou-public-v2"
                | "ou-public-v3"
                | "ou-public-v4"
                | "ou-public-v5"
                | "ou-public-v6"
                | "ou-public-v6-history",
            ) => Some(Tactical::load(&f)?),
            _ => return Err("Expert architecture mismatch".into()),
        };
        let version = metadata["architecture"].as_str();
        let pairs = matches!(version, "ou-public-v4" | "ou-public-v5");
        let partners = version == "ou-public-v5";
        let calibrated = matches!(version, "ou-public-v6" | "ou-public-v6-history");
        if !calibrated && f.names().iter().any(|k| k.starts_with("response.")) {
            return Err("Unexpected response weights".into());
        }
        if pairs != f.tensor("move_pairs").is_ok() || partners != f.tensor("move_partners").is_ok()
        {
            return Err("Unexpected forecast evidence tables".into());
        }
        Ok(Self {
            pairs: pairs
                .then(|| combination::Pairs::load(&f, combination::Key::Move))
                .transpose()?,
            partners: partners
                .then(|| combination::Pairs::load(&f, combination::Key::Teammate))
                .transpose()?,
            response: calibrated
                .then(|| response::Response::load(&f, version == "ou-public-v6-history"))
                .transpose()?,
            mechanics: if version == "ou-public-v3" || pairs || calibrated {
                Some(Mechanics::load(&f)?)
            } else {
                None
            },
            tactical,
            sp: read(&f, "sp.weight", &[SPECIES, 16])?,
            mv: read(&f, "mv.weight", &[MOVES, 12])?,
            member: Linear::load(&f, "member", ROW - 6 + 40, 64)?,
            context: Linear::load(&f, "context", 64 * 4 + CONTEXT, 128)?,
            refine: Linear::load(&f, "refine", 128, 96)?,
            kind: Linear::load(&f, "kind", 96, 3)?,
            move_head: Linear::load(&f, "move_head", 96, MOVES)?,
            family: Linear::load(&f, "family", 96, 28)?,
            query: Linear::load(&f, "query", 96, 32)?,
            key: Linear::load(&f, "key", 64, 32)?,
            destination: Linear::load(&f, "destination", 32, 1)?,
            prior: read(&f, "prior", &[SPECIES, MOVES])?,
        })
    }

    pub fn predict(&self, input: &Input) -> Option<Forecast> {
        self.predict_before(input, &Styles::default()).map(|v| v.0)
    }

    pub fn predict_before(
        &self,
        input: &Input,
        state: &Styles,
    ) -> Option<(Forecast, Option<Pending>)> {
        let mut out = self.uncalibrated(input)?;
        let observation = match &self.response {
            Some(m) => Some(m.apply(input, &mut out, state)?),
            None => None,
        };
        Some((out, observation))
    }

    pub fn update_after(
        &self,
        state: &mut Styles,
        observation: Option<Pending>,
        action: super::Label,
    ) {
        if let (Some(m), Some(pending)) = (&self.response, observation) {
            m.observe(state, pending, action);
        }
    }

    fn uncalibrated(&self, input: &Input) -> Option<Forecast> {
        let (members, g) = input.split_at(12 * ROW);
        let mut h = [[0.; 64]; 12];
        let mut board = [0.; 64 * 4 + CONTEXT];
        for (i, row) in members.as_chunks::<ROW>().0.iter().enumerate() {
            let mut v = [0.; ROW - 6 + 40];
            let sp = row[0] as usize;
            if !(1..SPECIES).contains(&sp) {
                return None;
            }
            v[..16].copy_from_slice(&self.sp[16 * sp..16 * (sp + 1)]);
            for (j, &token) in row[1..6].iter().enumerate() {
                let mv = token as usize;
                if mv >= MOVES {
                    return None;
                }
                let start = if j == 4 { 28 } else { 16 };
                let weight = if j == 4 { 1. } else { 0.5 };
                for k in 0..12 {
                    v[start + k] += self.mv[12 * mv + k] * weight;
                }
            }
            v[40..].copy_from_slice(&row[6..]);
            self.member.apply(&v, &mut h[i]);
            h[i] = h[i].map(relu);
            for j in 0..64 {
                board[128 + (i / 6) * 64 + j] += h[i][j] * row[7] / 6.;
            }
        }
        board[..64].copy_from_slice(&h[0]);
        board[64..128].copy_from_slice(&h[6]);
        board[256..].copy_from_slice(g);
        let mut context = [0.; 128];
        self.context.apply(&board, &mut context);
        let mut z = [0.; 96];
        self.refine.apply(&context.map(relu), &mut z);
        z = z.map(relu);
        let mut out = Forecast {
            kind: [0.; 3],
            moves: [0.; MOVES],
            switch: [-100.; 5],
            family: [0.; 28],
        };
        self.kind.apply(&z, &mut out.kind);
        if g[10] > 0.5 {
            out.kind[1] = -100.;
        }
        if g[14] > 0.5 {
            out.kind[2] = -100.;
        }
        self.move_head.apply(&z, &mut out.moves);
        let start = input[0] as usize * MOVES;
        for (a, b) in out.moves.iter_mut().zip(&self.prior[start..]) {
            *a += b;
        }
        self.family.apply(&z, &mut out.family);
        if let Some(extra) = &self.tactical {
            extra.adjust(input, &z, &mut out);
        }
        if let Some(extra) = &self.mechanics {
            extra.adjust(input, &z, &self.prior[start..], &mut out);
        }
        if let Some(pairs) = &self.pairs {
            pairs.apply(input, &mut out.moves);
        }
        if let Some(partners) = &self.partners {
            partners.apply(input, &mut out.moves);
        }
        let mut q = [0.; 32];
        self.query.apply(&z, &mut q);
        for j in 1..6 {
            if members[j * ROW + 7] < 0.5 {
                continue;
            }
            let mut k = [0.; 32];
            self.key.apply(&h[j], &mut k);
            for i in 0..32 {
                k[i] = relu(k[i] + q[i]);
            }
            self.destination.apply(&k, &mut out.switch[j - 1..j]);
        }
        out.kind
            .iter()
            .chain(&out.moves)
            .chain(&out.family)
            .chain(&out.switch)
            .all(|x| x.is_finite())
            .then_some(out)
    }

    /// The history is oriented by the real seat. The simulated battle,
    /// by contrast, always puts the requesting player in position zero.
    pub fn advice(&self, history: &[String], seat: SideId, weights: [f32; 2]) -> Option<Advice> {
        let me = usize::from(seat == SideId::P2);
        let mut p = Position::default();
        let mut styles = [Styles::default(), Styles::default()];
        // Local to this query. An earlier game, a replay rewind and an
        // unsubmitted order can never carry evidence into this history.
        if let Some(r) = self.response.as_ref().filter(|r| r.dynamic) {
            let mut ordinal = 0;
            let mut turns = history
                .iter()
                .enumerate()
                .filter(|(_, s)| s.starts_with("|turn|"))
                .map(|(i, _)| i)
                .peekable();
            for (i, line) in history.iter().enumerate() {
                p.observe(line);
                if turns.peek() != Some(&i) {
                    continue;
                }
                turns.next();
                let Some(&next) = turns.peek() else { continue };
                for (k, &w) in weights.iter().enumerate() {
                    if w <= 0. {
                        continue;
                    }
                    let side = me ^ k;
                    let Some(action) = p.label(side, &history[i + 1..next]) else {
                        continue;
                    };
                    let Some(input) = p.input(side) else { continue };
                    let pending = r.memo.get(ordinal, side, &input, || {
                        self.predict_before(&input, &Styles::default())?.1
                    })?;
                    r.observe(&mut styles[k], pending, action);
                }
                ordinal += 1;
            }
        } else {
            for line in history {
                p.observe(line);
            }
        }
        let mut advice = Advice {
            forecasts: [None, None],
            weights,
        };
        for (k, &weight) in weights.iter().enumerate() {
            if weight <= 0. {
                continue;
            }
            let side = me ^ k;
            let (forecast, _) = self.predict_before(&p.input(side)?, &styles[k])?;
            let members = std::array::from_fn(|i| base(p.teams[side].members[i].id));
            advice.forecasts[k] = Some((forecast, members));
        }
        Some(advice)
    }
}

pub struct Advice {
    forecasts: [Option<(Forecast, [SpeciesId; 6])>; 2],
    weights: [f32; 2],
}

fn normalize(logits: &[f32], mask: u16) -> [f32; 14] {
    let mut out = [0.; 14];
    let high = logits
        .iter()
        .enumerate()
        .filter(|(i, _)| mask & (1 << i) != 0)
        .map(|(_, x)| *x)
        .fold(f32::NEG_INFINITY, f32::max);
    let mut sum = 0.;
    for (i, &logit) in logits.iter().enumerate() {
        if mask & (1 << i) != 0 {
            out[i] = (logit - high).max(-14.).exp();
            sum += out[i];
        }
    }
    if sum > 0. {
        for v in &mut out {
            *v /= sum;
        }
    }
    out
}

impl Advice {
    /// Preserve group mass (Tera vs normal attack vs voluntary switch).
    /// Merely having five bench choices must not multiply switch odds.
    /// Menus come only from this player's request or a sampled opponent.
    pub fn project(&self, b: &Battle, k: usize, mask: u16) -> Option<(f32, [f32; 14])> {
        let team = &b.state().sides[k].team;
        if !team[0].has_usable_move() {
            return None;
        }
        let MoveChoices::Moves(list) = b.active_request(SideId::BOTH[k], 0)?.moves else {
            return None;
        };
        self.distribute(
            k,
            mask,
            |i| list.get(i).map(|m| m.id),
            |i| team.get(i).map(|m| m.species),
        )
    }

    /// Direct imitation sees the legal menu only after both public tensors
    /// have been sealed. Neither side's private features enter the prediction.
    pub fn own(&self, ctx: &pikapro_rl::encode::ViewCtx<'_>, mask: u16) -> Option<[f32; 14]> {
        let actor = ctx.active_in(0, 0)?;
        let pikapro_view::OwnMoves::Moves(list) = actor.request?.moves else {
            return None;
        };
        self.distribute(
            0,
            mask,
            |i| list.get(i).map(|m| m.id),
            |i| {
                ctx.mons[0]
                    .iter()
                    .find(|m| m.team_pos == Some(i as u8))?
                    .species()
            },
        )
        .map(|(_, p)| p)
    }

    fn distribute(
        &self,
        k: usize,
        mask: u16,
        moves: impl Fn(usize) -> Option<MoveId>,
        roster: impl Fn(usize) -> Option<SpeciesId>,
    ) -> Option<(f32, [f32; 14])> {
        let (f, members) = self.forecasts.get(k)?.as_ref()?;
        if mask & 0x55 == 0
            || mask.is_power_of_two()
            || mask & !0x3fff != 0
            || members[0] != base(roster(0)?)
        {
            return None;
        }
        let mut logits = [0.; 14];
        let legal = [mask & 0x55, mask & 0xaa, mask & 0x3f00];
        for (i, v) in logits.iter_mut().enumerate() {
            if mask & (1 << i) == 0 {
                continue;
            }
            *v = if i < 8 {
                let id = moves(i / 2)?;
                // A small family contribution backs off across related moves.
                0.65 * f.moves.get(mv_slot(id))? + 0.17 * f.family.get(move_class(id))?
            } else {
                let id = base(roster(i - 8)?);
                let j = members[1..].iter().position(|&s| s == id)?;
                f.switch[j]
            };
        }
        let groups = legal
            .iter()
            .enumerate()
            .fold(0_u16, |m, (i, &v)| m | (u16::from(v != 0) << i));
        let mass = normalize(&f.kind, groups);
        let mut out = [0.; 14];
        for (g, &m) in legal.iter().enumerate() {
            if m == 0 {
                continue;
            }
            for (v, p) in out.iter_mut().zip(normalize(&logits, m)) {
                *v += mass[g] * p;
            }
        }
        Some((self.weights[k], out))
    }
}

pub type Tags = [[usize; 2]; MOVES];
pub fn vocabulary() -> (Tags, [[f32; 18]; 18]) {
    use pikapro::data::{MoveCategory, Type, TypeSet, gen9::DEX};
    let mut tags = [[0_usize, 18]; MOVES];
    for m in DEX.moves {
        if let Some(id) = DEX.move_by_name(m.name) {
            let t = if m.category == MoveCategory::Status {
                18
            } else {
                (m.ty as usize).min(18)
            };
            tags[mv_slot(id)] = [move_class(id), t];
        }
    }
    let chart =
        Type::ALL.map(|t| Type::ALL.map(|d| t.against_set(TypeSet::mono(d)).apply(4) as f32 / 4.));
    (tags, chart)
}

struct Tactical {
    factors: Linear,
    tags: Box<Tags>,
    chart: Vec<f32>,
}
impl Tactical {
    fn load(file: &SafeTensors<'_>) -> Result<Self, Box<dyn Error>> {
        let (tags, chart) = vocabulary();
        let tensor = file.tensor("tags")?;
        if tensor.shape() != [MOVES, 2]
            || tensor.dtype() != safetensors::Dtype::I64
            || !tensor
                .data()
                .as_chunks::<8>()
                .0
                .iter()
                .zip(tags.iter().flatten())
                .all(|(a, &b)| i64::from_le_bytes(*a) == b as i64)
        {
            return Err("Expert vocabulary mismatch".into());
        }
        let expected: Vec<f32> = chart
            .iter()
            .flatten()
            .map(|x| x.max(1. / 32.).log2())
            .collect();
        let chart = read(file, "chart", &[18, 18])?;
        if expected != chart {
            return Err("Expert type chart mismatch".into());
        }
        Ok(Self {
            factors: Linear::load(file, "factors", 96, 8)?,
            tags: Box::new(tags),
            chart,
        })
    }

    fn adjust(&self, x: &Input, z: &[f32; 96], out: &mut Forecast) {
        let mut c = [0.; 8];
        self.factors.apply(z, &mut c);
        let mut types = [0.; 19];
        for (t, score) in types.iter_mut().enumerate().take(18) {
            let chart = &self.chart[t * 18..(t + 1) * 18];
            let mut resist = 0.;
            let mut weak = 0.;
            for j in 6..12 {
                let row = &x[j * ROW..(j + 1) * ROW];
                if row[7] <= 0. {
                    continue;
                }
                let effect = chart
                    .iter()
                    .zip(&row[17..35])
                    .map(|(a, b)| a * b)
                    .sum::<f32>();
                if j == 6 {
                    *score = c[0] * super::flag(effect <= -3.)
                        + c[1] * (-effect).clamp(0., 2.)
                        + c[2] * effect.clamp(0., 2.)
                        + c[3] * x[17 + t];
                } else {
                    resist += super::flag(effect < 0.);
                    weak += super::flag(effect > 0.);
                }
            }
            *score += c[4] * (resist / 5.) + c[5] * (weak / 5.);
        }
        for (v, &[family, ty]) in out.moves.iter_mut().zip(self.tags.iter()) {
            *v += types[ty] + out.family[family] * 0.35;
        }
        for (j, &tok) in x[1..6].iter().enumerate() {
            if tok > 0. {
                out.moves[tok as usize] += c[6 + usize::from(j == 4)];
            }
        }
    }
}

pub type Qualities = [[f32; 24]; MOVES];

/// Tactical properties shared across species. These come entirely from
/// the pinned move vocabulary, never from an opponent's hidden four slots.
pub fn move_qualities() -> Box<Qualities> {
    use super::flag;
    use pikapro::data::{
        MoveCategory as C, MoveTarget,
        gen9::{DEX, moves as m},
    };
    let mut out = Box::new([[0.; 24]; MOVES]);
    for a in DEX.moves {
        let Some(id) = DEX.move_by_name(a.name) else {
            continue;
        };
        out[mv_slot(id)] = [
            flag(a.category == C::Physical),
            flag(a.category == C::Special),
            flag(a.category == C::Status),
            a.base_power as f32 / 120.,
            flag(a.priority > 0),
            flag(a.priority < 0),
            flag(a.self_switch.is_some()),
            flag(a.heal.is_some() || matches!(id, m::REST | m::STRENGTH_SAP | m::WISH)),
            flag(a.target == MoveTarget::User && a.boosts.is_some()),
            flag(a.status.is_some()),
            flag(a.multihit.is_some()),
            flag(a.recoil.is_some() || a.self_destruct),
            flag(a.side_condition.is_some()),
            flag(matches!(
                id,
                m::RAPID_SPIN | m::DEFOG | m::MORTAL_SPIN | m::COURT_CHANGE
            )),
            flag(a.accuracy.unwrap_or(100) < 100),
            flag(a.force_switch),
            flag(a.drain.is_some()),
            flag(matches!(id, m::ENCORE | m::TAUNT | m::DISABLE)),
            flag(a.self_boosts.is_some()),
            flag(matches!(id, m::KNOCK_OFF | m::TRICK | m::SWITCHEROO)),
            flag(matches!(
                id,
                m::PROTECT | m::SPIKY_SHIELD | m::BANEFUL_BUNKER | m::SILK_TRAP
            )),
            flag(a.pp <= 5),
            flag(a.base_power >= 100),
            flag(!a.secondaries.is_empty()),
        ];
    }
    out
}

struct Mechanics {
    effects: Linear,
    qualities: Box<Qualities>,
}
impl Mechanics {
    fn load(file: &SafeTensors<'_>) -> Result<Self, Box<dyn Error>> {
        let qualities = move_qualities();
        let check = read(file, "qualities", &[MOVES, 24])?;
        if !check.iter().eq(qualities.iter().flatten()) {
            return Err("Expert move properties mismatch".into());
        }
        Ok(Self {
            effects: Linear::load(file, "effects", 96, 24)?,
            qualities,
        })
    }
    fn adjust(&self, x: &Input, z: &[f32; 96], prior: &[f32], out: &mut Forecast) {
        let mut c = [0.; 24];
        self.effects.apply(z, &mut c);
        for (v, row) in out.moves.iter_mut().zip(self.qualities.iter()) {
            *v += c.iter().zip(row).map(|(a, b)| a * b).sum::<f32>();
        }
        let seen = &x[1..5];
        let n = seen.iter().filter(|&&t| t > 0.).count();
        let scarcity = (1. - n as f32 * 0.25).max(1. / 128.).ln();
        for &tok in seen {
            if tok > 0. {
                let k = tok as usize;
                out.moves[k] += -0.8 * (prior[k] + 2.) - scarcity;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro::data::gen9::{moves, species};

    #[test]
    fn probability_follows_identity_and_legal_groups() {
        let mut f = Forecast {
            kind: [0., 0., 0.],
            moves: [0.; MOVES],
            switch: [0.; 5],
            family: [0.; 28],
        };
        f.moves[mv_slot(moves::EARTHQUAKE)] = 10.;
        f.switch[1] = 8.;
        let members = [
            species::GARCHOMP,
            species::SLOWKING,
            species::DRAGONITE,
            species::KINGAMBIT,
            species::GHOLDENGO,
            species::TORKOAL,
        ];
        let advice = Advice {
            forecasts: [Some((f, members)), None],
            weights: [0.92, 0.],
        };
        let mut team = members;
        team.swap(1, 2);
        let roster = |i| team.get(i).copied();
        let attack = |i| [moves::EARTHQUAKE, moves::TOXIC].get(i).copied();
        let mask = 0x00f | 0x0600;
        let (weight, p) = advice.distribute(0, mask, attack, roster).unwrap();
        assert_eq!(weight, 0.92);
        assert!((p.iter().sum::<f32>() - 1.).abs() < 0.00001);
        assert!((p[0] + p[2] - 1. / 3.).abs() < 0.00001);
        assert!((p[1] + p[3] - 1. / 3.).abs() < 0.00001);
        assert!(p[0] > p[2] && p[1] > p[3] && p[9] > p[10]);
        for (i, &v) in p.iter().enumerate() {
            assert_eq!(v > 0., mask & (1 << i) != 0);
        }
        let (_, q) = advice.distribute(0, mask & !3, attack, roster).unwrap();
        assert_eq!(q[0], 0.);
        assert!((q[2] - 1. / 3.).abs() < 0.00001);
        assert!(advice.distribute(0, 0x600, attack, roster).is_none());
        assert!(advice.distribute(1, mask, attack, roster).is_none());
        team.swap(0, 1);
        assert!(
            advice
                .distribute(0, mask, attack, |i| team.get(i).copied())
                .is_none()
        );
    }
}

#[cfg(test)]
mod history_checks;
