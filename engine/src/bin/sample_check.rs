//! Compare hypothetical battles against player-visible Showdown requests.
use battle_engine::{
    protocol::{self, command, index},
    sample,
};
use pikapro::{BattleRng, Seed, SideId};
use serde_json::json;

fn main() {
    protocol::run(|pos| {
        let mut rng = BattleRng::new(Seed::fast(pos.seed));
        let ctx = pos.channel.view_ctx();
        let mut missing = vec![];
        let mut extra = vec![];
        for _ in 0..3 {
            let mut b = sample::draw(&ctx, &mut rng).map_err(|e| format!("{e:?}"))?;
            let actions: Vec<String> = b
                .legal_actions(SideId::P1)
                .slot(0)
                .iter()
                .map(|a| command(index(*a)))
                .collect();
            for a in pos.legal {
                if !actions.contains(a) && !missing.contains(a) {
                    missing.push(a.clone());
                }
            }
            for a in actions {
                if !pos.legal.contains(&a) && !extra.contains(&a) {
                    extra.push(a);
                }
            }
            // A forced switch can leave the other side waiting. Snapshot
            // the pair before submitting the first choice.
            for _ in 0..10 {
                if b.result().is_some() {
                    break;
                }
                let pair = SideId::BOTH.map(|s| {
                    let l = b.legal_actions(s);
                    (!l.is_waiting()).then(|| l.sample(&mut rng))
                });
                for (s, c) in SideId::BOTH.into_iter().zip(pair) {
                    if let Some(c) = c {
                        b.submit(s, c).map_err(|e| format!("{e:?}"))?;
                    }
                }
            }
        }
        Ok(json!({"action":pos.legal[0],"missing":missing,"extra":extra,"turn":ctx.view.turn()}))
    });
}
