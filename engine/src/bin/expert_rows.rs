//! Read a local, sanitized JSONL stream. The input is frozen at the
//! public turn marker, before the separate observer reads either order.
use battle_engine::expert::{Position, WIDTH};
use serde_json::json;
use std::{
    error::Error,
    io::{self, BufRead, Write},
};

fn main() -> Result<(), Box<dyn Error>> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut counts = [[0_usize; 6]; 3];
    let mut invalid = 0;
    let mut n = 0;
    for (id, line) in io::stdin().lock().lines().enumerate() {
        let (split, tiers, full, winner, events): (usize, [usize; 2], bool, usize, Vec<String>) =
            serde_json::from_str(&line?)?;
        if split >= 3 || winner > 1 || tiers.iter().any(|&x| x > 2) || id > 10_000_000 {
            return Err("Invalid game metadata".into());
        }
        let mut state = Position::default();
        let mut turns = 0;
        let mut game = vec![];
        let mut stats = [0; 6];
        for (i, line) in events.iter().enumerate() {
            state.observe(line);
            if !line.starts_with("|turn|") {
                continue;
            }
            turns += 1;
            for (k, &tier) in tiers.iter().enumerate() {
                let Some(input) = state.input(k) else {
                    stats[4] += 1;
                    continue;
                };
                let Some(label) = state.label(k, &events[i + 1..]) else {
                    stats[3] += 1;
                    continue;
                };
                stats[label.kind] += 1;
                let header = [
                    id,
                    split,
                    tier,
                    full as usize,
                    turns,
                    k,
                    label.kind,
                    label.mv,
                    label.target,
                    label.family,
                ];
                game.extend(header.map(|n| n as f32));
                game.extend(input);
            }
        }
        if stats[4] > 0 || game.is_empty() {
            invalid += 1;
            continue;
        }
        stats[5] = 1;
        for (dst, v) in counts[split].iter_mut().zip(stats) {
            *dst += v;
        }
        n += game.len() / (WIDTH + 10);
        for f in game {
            out.write_all(&f.to_le_bytes())?;
        }
    }
    out.flush()?;
    eprintln!(
        "{}",
        json!({"schema":"ou-public-rows-v2","counts":counts,"columns":["move","tera","switch","ambiguous","missing","games"],"width":WIDTH+10,"discarded":invalid,"rows":n})
    );
    Ok(())
}
