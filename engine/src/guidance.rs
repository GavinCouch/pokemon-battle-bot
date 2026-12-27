//! Model-guided search. The policy is consulted once on the live player
//! view. The value network only sees the search's independent hypotheses.
use crate::{
    evaluate::{Analysis, Evaluation, evaluate_with},
    features::{Features, WIDTH},
    model::{Network, Prediction},
    protocol, sample,
    search::Scorer,
    value,
};
use pikapro::{Battle, SideId, SlotAction};
use pikapro_rl::encode::{Encoder, ViewCtx};
use pikapro_view::{OwnOverlay, OwnTeam, PlayerView};

pub struct Guidance<'a> {
    pub prediction: Option<Prediction>,
    pub reply: Option<(&'a Network, f32)>,
    pub value: Option<&'a value::Value>,
    pub policy_weight: f32,
    pub rival_weight: f32,
    pub blend: f32,
}

impl Scorer for Guidance<'_> {
    fn evaluate(&self, b: &Battle, root: Option<&ViewCtx<'_>>) -> Evaluation {
        self.assess(b, root, None)
    }
    fn leaf(&self, b: &Battle, cache: &mut value::Matchups) -> Evaluation {
        self.assess(b, None, Some(cache))
    }
}
impl Guidance<'_> {
    fn assess(
        &self,
        b: &Battle,
        root: Option<&ViewCtx<'_>>,
        cache: Option<&mut value::Matchups>,
    ) -> Evaluation {
        let mut board = Analysis::new(b);
        let mut e = evaluate_with(&mut board);
        if let Some(value) = self.value
            && self.blend > 0.
        {
            let learned = value.predict(&value::encode_with(
                &mut board,
                value.width == value::SIDE,
                cache,
            ));
            e.value += self.blend * (learned - e.value);
        }
        let Some(observation) = root else {
            return e;
        };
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
                        .map(|v| crate::features::move_class(v.id))
                        .unwrap_or(27),
                    SlotAction::Pass => continue,
                };
                e.logits[1][idx] += self.rival_weight * (p.opponent[class] - rival).max(-6.);
            }
        }
        if let Some((net, weight)) = self.reply
            && let Some(pred) = project_reply(b, observation, net)
        {
            let high = pred.logits.into_iter().fold(f32::NEG_INFINITY, f32::max);
            for (h, v) in e.logits[1].iter_mut().zip(pred.logits) {
                *h = *h * (1. - weight * 0.65) + weight * 0.53 * (v - high).max(-10.);
            }
        }
        e
    }
}

// Ask the policy to act for a hypothetical opponent. Their own set and
// legal actions come from the sampled position. Our actual request and
// private team are never passed to this predictor.
fn project_reply(b: &Battle, ctx: &ViewCtx<'_>, net: &Network) -> Option<Prediction> {
    let legal = b.legal_actions(SideId::P2);
    if legal.is_waiting() || legal.slot(0).len() < 2 {
        return None;
    }
    let mut mask = [false; 14];
    for &act in legal.slot(0) {
        *mask.get_mut(protocol::index(act))? = true;
    }
    with_reply_view(b, ctx, |view| {
        let mut inputs = [0.; WIDTH];
        Features.encode(view, ctx.tables, &mut inputs);
        Some(net.predict(&inputs, &mask))
    })
}

pub(crate) fn with_reply_view<T>(
    b: &Battle,
    ctx: &ViewCtx<'_>,
    f: impl FnOnce(&PlayerView<'_>) -> Option<T>,
) -> Option<T> {
    let mut own = OwnOverlay::from_battle(b, SideId::P2);
    own.side = ctx.view.me.foe();
    // draw() puts the active Pokémon first. Public rows retain reveal
    // order even after a switch, so map them back by identity.
    let view = PlayerView::new(own.side, ctx.view.public, &own);
    let mut ids = [None; 6];
    let mut free = 0b111111_u8;
    for (i, seen) in sample::foe_order(ctx).into_iter().enumerate() {
        if let Some(id) = view.own_id_of_row(seen.row) {
            if id >= 6 || free & (1 << id) == 0 {
                return None;
            }
            ids[i] = Some(id);
            free &= !(1 << id);
        }
    }
    for (slot, id) in own.mons.iter_mut().zip(ids) {
        slot.id = id.unwrap_or_else(|| {
            let fresh = free.trailing_zeros() as u8;
            free &= free.wrapping_sub(1);
            fresh
        });
    }
    let mut team = OwnTeam::default();
    team.observe(&own);
    let view = PlayerView::new(own.side, ctx.view.public, &own).with_team(&team);
    f(&view)
}
