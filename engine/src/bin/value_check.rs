//! Compare CPU inference to the training implementation on the same rows.
use battle_engine::value::{SIDE, Value};
use std::io::{self, BufRead};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let path = args
        .first()
        .map(PathBuf::from)
        .ok_or("Expected a value model")?;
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
    let model = Value::load_for(&path, format)?;
    for line in io::stdin().lock().lines() {
        let row: Vec<f32> = serde_json::from_str(&line?)?;
        if row.len() != model.width * 2 || row.iter().any(|v| !v.is_finite()) {
            return Err("Expected two finite input rows".into());
        }
        let mut x = [[0.; SIDE]; 2];
        for (side, v) in x.iter_mut().zip(row.chunks_exact(model.width)) {
            side[..model.width].copy_from_slice(v);
        }
        let value = model.predict(&x);
        x.swap(0, 1);
        let reverse = model.predict(&x);
        if (value + reverse).abs() > 2.0e-6 || !value.is_finite() || !reverse.is_finite() {
            return Err("Inconsistent evaluation".into());
        }
        println!("{value}");
    }
    Ok(())
}
