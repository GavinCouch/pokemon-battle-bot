//! Exact two-seat turn-one feature parity. No order, outcome or model input.
use battle_engine::expert::{Position, WIDTH};
use std::{
    error::Error,
    io::{self, BufRead, Write},
};

fn encode(history: &[String]) -> Option<Vec<u8>> {
    if history.last()?.as_str() != "|turn|1"
        || history.iter().filter(|e| e.starts_with("|turn|")).count() != 1
    {
        return None;
    }
    let mut p = Position::default();
    for e in history {
        p.observe(e);
    }
    let mut both = Vec::with_capacity(8 * WIDTH);
    for k in 0..2 {
        for v in p.input(k)? {
            both.extend(v.to_le_bytes());
        }
    }
    Some(both)
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let [public, a, b]: [Vec<String>; 3] = serde_json::from_str(&line?)?;
        let x = encode(&public);
        if encode(&a) != x || encode(&b) != x {
            return Err("Private observation changed opening features".into());
        }
        if let Some(bytes) = x {
            for b in bytes {
                write!(out, "{b:02x}")?;
            }
        }
        writeln!(out)?;
        out.flush()?;
    }
    Ok(())
}
