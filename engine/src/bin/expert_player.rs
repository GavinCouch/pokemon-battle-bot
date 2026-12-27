//! Experimental offline imitation opponent. The legal OU actor handles
//! forced replacements and unsupported public histories. This blend has
//! no human rating and is not a proxy for a named player.
use battle_engine::{
    expert::Expert,
    features::{Features, WIDTH},
    model::Network,
    protocol,
};
use pikapro_rl::encode::Encoder;
use serde_json::json;
use std::{error::Error, path::Path};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 2 {
        return Err("Expected EXPERT OU_POLICY".into());
    }
    let expert = Expert::load(Path::new(&args[0]))?;
    let policy = Network::load_for(Path::new(&args[1]), "gen9ou")?;
    protocol::run_ou(false, |pos| {
        if pos.legal.len() == 1 {
            return Ok(
                json!({"action":pos.legal[0],"reason":"Only legal choice","observation":"forced"}),
            );
        }
        let mask = protocol::mask(pos.legal);
        let bits = mask
            .iter()
            .enumerate()
            .fold(0_u16, |m, (i, &ok)| m | (u16::from(ok) << i));
        let ctx = pos.channel.view_ctx();
        let predicted = expert
            .advice(pos.history, ctx.view.me, [1., 0.])
            .and_then(|a| a.own(&ctx, bits));
        let (scores, source, reason) = if let Some(p) = predicted {
            (
                p,
                "expert",
                "Highest scoring legal action from the public replay model",
            )
        } else {
            let mut x = [0.; WIDTH];
            Features.encode(&pos.channel.view(), pos.channel.tables(), &mut x);
            (
                policy.predict(&x, &mask).logits,
                "policy",
                "OU actor handles unsupported and replacement decisions",
            )
        };
        let k = (0..14)
            .filter(|&i| mask[i])
            .max_by(|&i, &j| scores[i].total_cmp(&scores[j]))
            .ok_or("No supported action")?;
        Ok(json!({"action":protocol::command(k),"observation":source,"reason":reason}))
    });
    Ok(())
}
