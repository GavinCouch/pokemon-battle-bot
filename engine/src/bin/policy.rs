use battle_engine::{
    features::{Features, GLOBAL, ROW, WIDTH},
    model::Network,
    protocol,
};
use pikapro_rl::encode::Encoder;
use serde_json::json;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let path = args
        .first()
        .map(PathBuf::from)
        .ok_or("Expected a .safetensors checkpoint")?;
    let format = args
        .windows(2)
        .find_map(|w| (w[0] == "--format").then(|| w[1].as_str()))
        .unwrap_or_else(|| {
            if args.iter().any(|s| s == "--ou") {
                "gen9ou"
            } else {
                "gen9randombattle"
            }
        });
    let model = Network::load_for(&path, format)?;
    let gimmick = protocol::format_gimmick(format);
    let inspect = args.iter().any(|s| s == "--inspect");
    let forecast = args.iter().any(|s| s == "--forecast");
    let decide = |pos: protocol::Position<'_>| {
        let view = pos.channel.view();
        let mut x = [0.; WIDTH];
        Features.encode(&view, pos.channel.tables(), &mut x);
        let mask = protocol::mask_for(pos.legal, gimmick);
        let pred = model.predict(&x, &mask);
        let action = (0..14)
            .filter(|&i| mask[i])
            .max_by(|&i, &j| pred.logits[i].total_cmp(&pred.logits[j]))
            .ok_or("No supported action")?;
        let mut result = json!({
            "action":protocol::command_for(action, gimmick),
            "probability":(1.+pred.value)/2.,
            "reason":"Highest-scoring legal action from the self-play policy",
        });
        if inspect {
            result["inputs"] = json!(&x[..]);
            result["mask"] = json!(mask);
            result["logits"] = json!(pred.logits);
        }
        if forecast || inspect {
            let classes: serde_json::Map<_, _> = (0..14)
                .filter(|&i| mask[i])
                .map(|i| {
                    (
                        protocol::command_for(i, gimmick),
                        json!(x[GLOBAL + i * ROW + 95] as usize),
                    )
                })
                .collect();
            result["classes"] = json!(classes);
            result["opponent"] = json!(pred.opponent);
        }
        Ok(result)
    };
    protocol::run_format(format, false, decide);
    Ok(())
}
