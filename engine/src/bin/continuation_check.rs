//! Recalculate logits from offline rows for a training/inference parity test.
use battle_engine::continuation::{Continuation, WIDTH};
use std::{
    io::{self, BufRead},
    path::Path,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("Expected a model file")?;
    let fmt = if std::env::args().any(|arg| arg == "--ou") {
        "gen9ou"
    } else {
        "gen9randombattle"
    };
    let model = Continuation::load(Path::new(&path), fmt)?;
    for line in io::stdin().lock().lines() {
        let row: Vec<f32> = serde_json::from_str(&line?)?;
        if row.len() != WIDTH || row.iter().any(|x| !x.is_finite()) {
            return Err("Invalid continuation features".into());
        }
        let y = model.predict(row.as_slice().try_into()?);
        if !y.is_finite() {
            return Err("Invalid continuation output".into());
        }
        println!("{y}");
    }
    Ok(())
}
