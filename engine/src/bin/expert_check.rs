//! Binary stdin/stdout parity harness for public-action logits.
use battle_engine::expert::{Expert, WIDTH};
use std::{
    error::Error,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
};

// Compare decision-time tensors, not strings. Private exact HP, requests
// and channel-specific cosmetic events must not affect the forecast.
fn compare() -> Result<(), Box<dyn Error>> {
    use battle_engine::expert::Position;
    let mut compared = 0;
    let mut unsupported = 0;
    for line in io::stdin().lock().lines() {
        let channels: [Vec<String>; 3] = serde_json::from_str(&line?)?;
        let mut states = channels.map(|history| {
            let mut p = Position::default();
            let mut turns = Vec::new();
            for e in history {
                p.observe(&e);
                if e.starts_with("|turn|") {
                    turns.push([p.input(0), p.input(1)]);
                }
            }
            turns
        });
        let [public, p1, p2] = &mut states;
        for private in [p1, p2] {
            if private.len() > public.len() {
                return Err("Invalid channel length".into());
            }
            for (t, (a, b)) in private.iter().zip(public.iter()).enumerate() {
                if a != b {
                    return Err(format!(
                        "Private channel changed expert features at turn {}",
                        t + 1
                    )
                    .into());
                }
                if a.iter().any(Option::is_none) {
                    unsupported += 1;
                } else {
                    compared += 1;
                }
            }
        }
    }
    println!(
        "{}",
        serde_json::json!({"compared":compared,"unsupported":unsupported})
    );
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    let path = PathBuf::from(std::env::args_os().nth(1).ok_or("Expected model path")?);
    if path.as_os_str() == "--compare" {
        return compare();
    }
    if path.as_os_str() == "--token-names" {
        use battle_engine::priors::REVISION;
        use pikapro::data::gen9::DEX;
        let names = serde_json::json!({
            "revision": REVISION,
            "species": DEX.species.iter().map(|s|s.name).collect::<Vec<_>>(),
            "moves": DEX.moves.iter().map(|m|m.name).collect::<Vec<_>>()
        });
        println!("{names}");
        return Ok(());
    }
    if path.as_os_str() == "--vocabulary" {
        use battle_engine::priors::REVISION;
        let (tags, chart) = battle_engine::expert::vocabulary();
        println!(
            "{}",
            serde_json::json!({"qualities":battle_engine::expert::move_qualities().as_slice(),"chart":chart,"tags":tags.as_slice(),"revision":REVISION})
        );
        return Ok(());
    }
    let expert = Expert::load(&path)?;
    let mut inp = io::stdin().lock();
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut buf = [0_u8; WIDTH * 4];
    while !inp.fill_buf()?.is_empty() {
        inp.read_exact(&mut buf)?;
        let x =
            std::array::from_fn(|i| f32::from_le_bytes(buf[4 * i..4 * i + 4].try_into().unwrap()));
        let preds = expert.predict(&x).ok_or("Unsupported observation")?;
        for f in preds
            .kind
            .iter()
            .chain(&preds.moves)
            .chain(&preds.switch)
            .chain(&preds.family)
        {
            out.write_all(&f.to_le_bytes())?;
        }
    }
    out.flush()?;
    Ok(())
}
