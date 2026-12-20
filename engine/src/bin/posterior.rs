//! Predict held items from one seat's messages. The scorer is a separate
//! process and matches these distributions to the labels after each game.
use battle_engine::{evidence::Posterior, protocol};
use pikapro::data::gen9::DEX;
use pikapro_view::ItemState;
use serde_json::json;
use std::collections::BTreeMap;

fn main() {
    protocol::run(|pos| {
        let ctx = pos.channel.view_ctx();
        let mut out = json!({"action":pos.legal[0]});
        let Some(foe) = ctx.active_in(1, 0) else {
            return Ok(out);
        };
        if foe.is_fainted()
            || foe.item() != ItemState::Unknown
            || foe.active.is_some_and(|a| a.item_received)
        {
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
