//! Predict held items from one seat's messages. The scorer is a separate
//! process and matches these distributions to the labels after each game.
use battle_engine::{evidence::Posterior, illusion, protocol};
use pikapro::data::gen9::DEX;
use pikapro_view::ItemState;
use serde_json::json;
use std::collections::BTreeMap;

fn main() {
    if std::env::args().any(|a| a == "--ou-speed") {
        return protocol::run_ou(false, |pos| {
            let ctx = pos.channel.view_ctx();
            let mut out = json!({"action":pos.legal[0]});
            let Some(foe) = ctx.active_in(1, 0) else {
                return Ok(out);
            };
            if foe.is_fainted() {
                return Ok(out);
            }
            let mut distribution = Posterior::from_view(&ctx, pos.history, true);
            let before = distribution.weights(foe).to_vec();
            if before.len() < 2 {
                return Ok(out);
            }
            out["eligible"] = json!(true);
            distribution.apply_speed(&ctx, pos.history);
            let mut changed = false;
            let sets = before
                .iter()
                .zip(distribution.weights(foe))
                .map(|((set, p), (_, q))| {
                    changed |= (p - q).abs() > 0.0001;
                    json!([
                        p,
                        q,
                        battle_engine::speed::from_set(set),
                        set.item.map_or("", |i| DEX.item(i).name),
                        set.moves
                            .iter()
                            .map(|&m| DEX.move_(m).name)
                            .collect::<Vec<_>>()
                    ])
                })
                .collect::<Vec<_>>();
            if changed {
                out["species"] = json!(foe.species().map(|id| DEX.species(id).name));
                out["sets"] = json!(sets);
            }
            Ok(out)
        });
    }
    let habits = std::env::args().any(|a| a == "--habits");
    let sets = std::env::args().any(|a| a == "--sets");
    let infer = std::env::args().any(|a| a == "--illusion");
    protocol::run_projected(infer, |pos| {
        let ctx = pos.channel.view_ctx();
        let mut out = json!({"action":pos.legal[0]});
        let Some(foe) = ctx.active_in(1, 0) else {
            return Ok(out);
        };
        if foe.is_fainted() {
            return Ok(out);
        }
        if habits {
            out["repeat"] = json!(battle_engine::search::attack_samples(
                pos.history,
                ctx.view.me.foe(),
                8
            ));
            out["last"] = json!(
                foe.active
                    .and_then(|x| x.last_move)
                    .map(|id| DEX.move_(id).name)
            );
            return Ok(out);
        }
        if sets {
            out["shown"] = json!(foe.species().map(|id| DEX.species(id).name));
            let hypothesis = infer
                .then(|| illusion::project(&ctx, pos.history))
                .flatten();
            let inferred = hypothesis.as_deref().map(|p| illusion::projected(&ctx, p));
            if let Some(other) = inferred.as_ref().and_then(|c| c.active_in(1, 0)) {
                out["inferred"] = json!(other.species().map(|id| DEX.species(id).name));
            }
            let ctx = inferred.as_ref().unwrap_or(&ctx);
            let Some(foe) = ctx.active_in(1, 0) else {
                return Ok(out);
            };
            let mut distribution = Posterior::from_view(ctx, pos.history, true);
            distribution.group();
            let known = foe
                .moves()
                .map(|m| m.slot.id().map(|id| DEX.move_(id).name));
            out["known"] = json!(known);
            out["sets"] = json!(
                distribution
                    .weights(foe)
                    .iter()
                    .map(|(s, p)| {
                        let moves = s
                            .moves
                            .iter()
                            .map(|&id| DEX.move_(id).name)
                            .collect::<Vec<_>>();
                        (p, moves, s.item.map_or("", |id| DEX.item(id).name))
                    })
                    .collect::<Vec<_>>()
            );
            return Ok(out);
        }
        if foe.item() != ItemState::Unknown || foe.active.is_some_and(|a| a.item_received) {
            return Ok(out);
        }
        let Some(id) = foe.species() else {
            return Ok(out);
        };
        let dist = [false, true].map(|history| {
            let mut items = BTreeMap::<_, f32>::new();
            for (s, p) in Posterior::from_view(&ctx, pos.history, history).weights(foe) {
                *items
                    .entry(s.item.map_or("", |i| DEX.item(i).name))
                    .or_default() += p;
            }
            items
        });
        if !dist[0].is_empty() {
            out["items"] = json!(dist);
            out["species"] = json!(DEX.species(id).name);
        }
        Ok(out)
    });
}
