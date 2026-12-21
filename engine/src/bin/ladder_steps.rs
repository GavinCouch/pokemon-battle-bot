//! Write two pre-order observations for each eligible public turn.
use battle_engine::ladder::{Position, labels};
use std::error::Error;
use std::io::{self, BufRead, BufWriter, Write};

fn main() -> Result<(), Box<dyn Error>> {
    let mut out = BufWriter::new(io::stdout().lock());
    let mut counts = [0u64; 3];
    for (index, line) in io::stdin().lock().lines().enumerate() {
        let line = line?;
        let (fold, events): (usize, Vec<String>) = serde_json::from_str(&line)?;
        if fold >= 3 || events.is_empty() || events.len() > 100_000 {
            return Err("Invalid episode".into());
        }
        let mut p = Position::default();
        let mut last = 0;
        for i in 0..=events.len() {
            if i < events.len() && !events[i].starts_with("|turn|") {
                continue;
            }
            // Both feature vectors are complete before inspecting either action.
            if p.turn > 0
                && let (Some(a), Some(b)) = (p.features(0), p.features(1))
                && let Some(y) = labels(&events[last..i])
            {
                for (x, t) in [a, b].into_iter().zip(y) {
                    out.write_all(&(index as u32).to_le_bytes())?;
                    out.write_all(&[fold as u8, t.kind, t.family.unwrap_or(255), 0])?;
                    for v in x {
                        out.write_all(&v.to_le_bytes())?;
                    }
                    counts[fold] += 1;
                }
            }
            if i < events.len() {
                for event in &events[last..=i] {
                    p.observe(event);
                }
            }
            last = i + 1;
        }
    }
    out.flush()?;
    eprintln!("Training, validation, test rows {counts:?}");
    Ok(())
}
