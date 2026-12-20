//! Small shared action model for positions reached *inside* a simulation.
//! For training, save the actor's distribution after committing both sides.
//! At inference the encoder only sees the engine's sampled battle.
use crate::{
    damage::{estimate, flag},
    evaluate::{Analysis, Evaluation, best, evaluate_with, status_loss},
    features::move_class,
    model::Linear,
    priors::REVISION,
    protocol,
};
use pikapro::{
    Battle, Request, SideId,
    data::{
        MoveCategory,
        gen9::{DEX, moves as m},
    },
    state::SideCondition as C,
};
use safetensors::SafeTensors;
use std::{error::Error, path::Path};

pub const WIDTH: usize = 48;
const HIDDEN: usize = 16;
pub const COLUMNS: usize = 2 + 14 * (1 + WIDTH);
type Row = [f32; WIDTH];

fn encode(board: &mut Analysis<'_>, e: &Evaluation, k: usize, idx: usize) -> Row {
    let b = board.battle;
    let f = board.field;
    let me = board.current[k];
    let foe = board.current[1 - k];
    let (outgoing, _) = board.hits[k];
    let (risk, danger) = board.hits[1 - k];
    let s = &b.state().sides;
    let mut x = [0.; WIDTH];
    let us = SideId::BOTH[k];
    x[0] = e.logits[k][idx].clamp(-8., 8.);
    x[1] = flag(matches!(b.request(us), Request::ForceSwitch { .. }));
    x[2] = me.hp;
    x[3] = foe.hp;
    x[4] = outgoing.expected(foe.hp);
    x[5] = outgoing.ko;
    x[6] = risk.expected(me.hp);
    x[7] = risk.ko;
    x[8] = me.before(&foe, &f);
    x[9] = status_loss(&s[k].team[0]);
    x[10] = status_loss(&s[1 - k].team[0]);
    x[11] = s[k].pokemon_left() as f32 / 6.;
    x[12] = s[1 - k].pokemon_left() as f32 / 6.;
    x[13] = f.entry(me);
    x[14] = f.layers(1 - k, C::StealthRock) + 0.3 * f.layers(1 - k, C::Spikes);
    x[15] = flag(me.choice());
    if idx >= 8 {
        let r = board.reserve(k, idx - 8);
        x[16] = 1.;
        x[18] = r.unit.hp;
        x[19] = r.cost;
        x[20] = r.attack.expected(foe.hp);
        x[21] = r.attack.ko;
        x[22] = r.incoming.expected(r.unit.hp.max(0.));
        x[23] = r.incoming.ko;
        x[24] = r.unit.before(&foe, &f);
        x[25] = status_loss(&s[k].team[idx - 8]);
        if let Some(id) = danger {
            let h = estimate(&f, &foe, &r.unit, id);
            x[26] = h.expected(r.unit.hp.max(0.));
            x[27] = h.ko;
        }
    } else {
        let Some(id) = s[k].team[0].moves.get(idx / 2).map(|v| v.id) else {
            return x;
        };
        let d = DEX.move_(id);
        let tera = idx % 2 == 1;
        let u = if tera { me.tera() } else { me };
        let hit = estimate(&f, &u, &foe, id);
        let incoming = if tera { best(&f, &foe, &u).0 } else { risk };
        x[17] = flag(tera);
        x[20] = hit.expected(foe.hp);
        x[21] = hit.ko;
        x[22] = incoming.expected(u.hp);
        x[23] = incoming.ko;
        x[24] = if hit.priority == incoming.priority {
            u.before(&foe, &f)
        } else {
            flag(hit.priority > incoming.priority)
        };
        x[28] = hit.damage.clamp(0., 1.5);
        x[29] = hit.hit;
        x[30] = flag(hit.priority > 0);
        x[31] = flag(hit.priority < 0);
        x[32] = flag(d.category == MoveCategory::Status);
        x[33] = flag(hit.stab);
        x[34] = flag(d.drain.is_some());
        x[35] = flag(d.self_switch.is_some());
        let class = move_class(id);
        if (22..=27).contains(&class) {
            x[class + 14] = 1.;
        }
        x[42] = flag(matches!(
            id,
            m::RAPID_SPIN | m::DEFOG | m::MORTAL_SPIN | m::COURT_CHANGE
        ));
        x[43] = flag(matches!(id, m::KNOCK_OFF | m::TRICK | m::SWITCHEROO));
        x[44] = flag(matches!(id, m::ENCORE | m::TAUNT | m::DISABLE));
        x[45] = flag(me.last == Some(id));
        x[46] = flag(matches!(id, m::SUBSTITUTE | m::LEECH_SEED | m::SALT_CURE));
        x[47] = flag(matches!(
            id,
            m::DRAGON_DANCE | m::QUIVER_DANCE | m::SHELL_SMASH | m::SHIFT_GEAR
        ));
    }
    x
}

// Labels come from the player's policy before temperature sampling. Mask
// unavailable actions here (trapping or a disabled move may be hidden).
pub fn demonstration(b: &Battle, side: SideId, logits: &[f32; 14]) -> Option<Vec<f32>> {
    let legal = b.legal_actions(side);
    let mut allowed = [false; 14];
    for &a in legal.slot(0) {
        let i = protocol::index(a);
        if i < 14 && logits[i].is_finite() && logits[i] > -1e3 {
            allowed[i] = true;
        }
    }
    if allowed.iter().filter(|&&yes| yes).count() < 2 {
        return None;
    }
    let mut board = Analysis::new(b);
    let e = evaluate_with(&mut board);
    let high = (0..14)
        .filter(|&i| allowed[i])
        .map(|i| logits[i])
        .fold(f32::NEG_INFINITY, f32::max);
    let mut row = Vec::with_capacity(COLUMNS - 2);
    for (i, &is_legal) in allowed.iter().enumerate() {
        row.push(if is_legal {
            (logits[i] - high).max(-20.)
        } else {
            -100.
        });
    }
    for (i, &is_legal) in allowed.iter().enumerate() {
        if is_legal {
            row.extend(encode(&mut board, &e, side.index(), i));
        } else {
            row.extend([0.; WIDTH]);
        }
    }
    Some(row)
}

pub struct Continuation {
    hidden: Linear,
    out: Linear,
}

impl Continuation {
    pub fn load(path: &Path, format: &str) -> Result<Self, Box<dyn Error>> {
        if !matches!(format, "gen9ou" | "gen9randombattle")
            || std::fs::metadata(path)?.len() > 65_536
        {
            return Err("Invalid continuation format or checkpoint size".into());
        }
        let data = std::fs::read(path)?;
        let (_, header) = SafeTensors::read_metadata(&data)?;
        let metadata = header
            .metadata()
            .as_ref()
            .ok_or("Missing continuation manifest")?;
        for (key, expected) in [
            ("revision", REVISION),
            ("format", format),
            ("architecture", "continuation-v1"),
        ] {
            if metadata.get(key).map(String::as_str) != Some(expected) {
                return Err(format!("Continuation {key} mismatch").into());
            }
        }
        let file = SafeTensors::deserialize(&data)?;
        if file.len() != 4 {
            return Err("Unexpected continuation tensors".into());
        }
        Ok(Self {
            hidden: Linear::load(&file, "hidden", WIDTH, HIDDEN)?,
            out: Linear::load(&file, "out", HIDDEN, 1)?,
        })
    }

    pub fn predict(&self, x: &Row) -> f32 {
        let mut h = [0.; HIDDEN];
        self.hidden.apply(x, &mut h);
        h.iter_mut().for_each(|v| *v = v.max(0.));
        let mut y = [0.];
        self.out.apply(&h, &mut y);
        y[0] + x[0]
    }

    pub(crate) fn apply(&self, board: &mut Analysis<'_>, e: &mut Evaluation, weight: f32) {
        for side in SideId::BOTH {
            let legal = board.battle.legal_actions(side);
            let actions = legal.slot(0);
            if actions.len() < 2 {
                continue;
            }
            let k = side.index();
            for &act in actions {
                let i = protocol::index(act);
                if i >= 14 {
                    continue;
                }
                let prior = self.predict(&encode(board, e, k, i));
                let base = e.logits[k][i];
                if prior.is_finite() {
                    e.logits[k][i] = base + weight * (prior - base);
                }
            }
        }
    }
}
