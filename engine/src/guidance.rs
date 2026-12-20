//! Model-guided search. The policy is consulted once on the live player
//! view. The value network only sees the search's independent hypotheses.
use crate::{
    evaluate::{Analysis, Evaluation, evaluate_with},
    model::Prediction,
    protocol,
    search::Scorer,
    value,
};
use pikapro::{
    Battle, SideId, SlotAction,
    data::{
        MoveCategory, MoveId,
        gen9::{DEX, moves as m},
    },
};

pub struct Guidance<'a> {
    pub prediction: Option<Prediction>,
    pub value: Option<&'a value::Value>,
    pub policy_weight: f32,
    pub rival_weight: f32,
    pub blend: f32,
}

fn label(id: MoveId) -> usize {
    let d = DEX.move_(id);
    if d.self_switch.is_some() {
        2
    } else if d.category != MoveCategory::Status {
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

impl Scorer for Guidance<'_> {
    fn evaluate(&self, b: &Battle, root: bool) -> Evaluation {
        let mut board = Analysis::new(b);
        let mut e = evaluate_with(&mut board);
        if let Some(value) = self.value
            && self.blend > 0.
        {
            let learned =
                value.predict(&value::encode_with(&mut board, value.width == value::SIDE));
            e.value += self.blend * (learned - e.value);
        }
        if !root {
            return e;
        }
        if let Some(p) = self.prediction {
            let max = p.logits.into_iter().fold(f32::NEG_INFINITY, f32::max);
            for (h, v) in e.logits[0].iter_mut().zip(p.logits) {
                *h = (*h) * (1. - self.policy_weight * 0.65)
                    + self.policy_weight * 0.53 * (v - max).max(-10.);
            }
            let rival = p.opponent.into_iter().fold(f32::NEG_INFINITY, f32::max);
            for &action in b.legal_actions(SideId::P2).slot(0) {
                let idx = protocol::index(action);
                let class = match action {
                    SlotAction::Switch(_) => 0,
                    SlotAction::Move {
                        gimmick: Some(_), ..
                    } => 1,
                    SlotAction::Move { index, .. } => b.state().sides[1].team[0]
                        .moves
                        .get(index as usize)
                        .map(|v| label(v.id))
                        .unwrap_or(27),
                    SlotAction::Pass => continue,
                };
                e.logits[1][idx] += self.rival_weight * (p.opponent[class] - rival).max(-6.);
            }
        }
        e
    }
}
