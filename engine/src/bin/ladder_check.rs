//! Independent logit check on a stream of fixed public observations.
use battle_engine::{ladder::Features, ladder_policy::Model};
use std::{
    io::{self, BufRead},
    path::Path,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("Pass a prior file")?;
    let model = Model::load(Path::new(&path))?;
    for line in io::stdin().lock().lines() {
        let row: Vec<f32> = serde_json::from_str(&line?)?;
        let x: Features = row.try_into().map_err(|_| "Wrong feature width")?;
        println!("{}", serde_json::to_string(&model.predict(&x))?);
    }
    Ok(())
}
