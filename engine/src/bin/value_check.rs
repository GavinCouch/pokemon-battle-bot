//! Compare CPU inference to the training implementation on the same rows.
use battle_engine::value::{SIDE, Value};
use std::io::{self, BufRead};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("Expected a value model")?;
    let model = Value::load(&path)?;
    for line in io::stdin().lock().lines() {
        let row: Vec<f32> = serde_json::from_str(&line?)?;
        if row.len() != SIDE * 2 || row.iter().any(|v| !v.is_finite()) {
            return Err("Expected two finite input rows".into());
        }
        let mut x = [row[..SIDE].try_into()?, row[SIDE..].try_into()?];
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
