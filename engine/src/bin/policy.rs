use battle_engine::{
    features::{Features, GLOBAL, ROW, WIDTH},
    model::Network,
    protocol,
};
use pikapro_rl::encode::Encoder;
use serde_json::json;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("Expected a .safetensors checkpoint")?;
    let ou = std::env::args().any(|s| s == "--ou");
    let model = Network::load_for(&path, if ou { "gen9ou" } else { "gen9randombattle" })?;
    let inspect = std::env::args().any(|s| s == "--inspect");
    let forecast = std::env::args().any(|s| s == "--forecast");
    let decide = |pos: protocol::Position<'_>| {
        let view = pos.channel.view();
        let mut x = [0.; WIDTH];
        Features.encode(&view, pos.channel.tables(), &mut x);
        let mask = protocol::mask(pos.legal);
        let pred = model.predict(&x, &mask);
        let action = (0..14)
            .filter(|&i| mask[i])
            .max_by(|&i, &j| pred.logits[i].total_cmp(&pred.logits[j]))
            .ok_or("No supported action")?;
        let mut result = json!({
            "action":protocol::command(action),
            "probability":(1.+pred.value)/2.,
            "reason":"Highest-scoring legal action from the self-play policy",
        });
        if inspect {
            result["inputs"] = json!(&x[..]);
            result["mask"] = json!(mask);
            result["logits"] = json!(pred.logits);
            if let Some(attrs) = pred.attributes {
                result["attributes"] = json!(attrs);
            }
        }
        if forecast || inspect {
            let classes: serde_json::Map<_, _> = (0..14)
                .filter(|&i| mask[i])
                .map(|i| {
                    (
                        protocol::command(i),
                        json!(x[GLOBAL + i * ROW + 95] as usize),
                    )
                })
                .collect();
            result["classes"] = json!(classes);
            result["opponent"] = json!(pred.opponent);
        }
        Ok(result)
    };
    if ou {
        protocol::run_ou(false, decide);
    } else {
        protocol::run(decide);
    }
    Ok(())
}
