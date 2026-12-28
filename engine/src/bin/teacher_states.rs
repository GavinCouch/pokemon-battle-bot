//! Separate observer for completed Showdown teacher games. Never launched
//! as a player. A disagreement rejects the whole trajectory. Its symmetric
//! perfect-state rows train a leaf evaluation on hypothetical worlds only.
use battle_engine::value;
use pikapro::{Battle, BattleOptions, Format, Request, Seed, SideId};
use pikapro_protocol::{Perspective, Renderer, parse_choice_for, unpack_team};
use serde::Deserialize;
use std::io::{self, BufRead};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Game {
    teams: [String; 2],
    seed: [u16; 4],
    batches: Vec<Vec<(String, String)>>,
    events: Vec<String>,
    winner: String,
    turns: usize,
}

fn observe(game: Game) -> Result<Vec<Vec<f32>>, String> {
    let format = Format::gen9_ou();
    let team = |i: usize| unpack_team(&game.teams[i], &format).map_err(|e| e.to_string());
    let a = team(0)?;
    let b = team(1)?;
    let renderer = Renderer::new(&format, Perspective::Spectator).with_sheets([&a, &b], &format);
    let mut sim = Battle::new(
        format,
        [a.team, b.team],
        BattleOptions::new(Seed::ShowdownGen5(game.seed)),
    )
    .map_err(|e| format!("{e:?}"))?;
    let mut rows = Vec::new();
    if !(8..=200).contains(&game.turns) || game.batches.is_empty() {
        return Err("Not a qualifying trajectory".into());
    }
    for (index, batch) in game.batches.iter().enumerate() {
        if sim.is_over() {
            return Err("Extra actions".into());
        }
        let mut wanted = SideId::BOTH.map(|k| sim.request(k) != Request::Wait);
        if matches!(sim.request(SideId::P1), Request::TeamPreview { .. }) != (index == 0) {
            return Err("Unexpected preview".into());
        }
        if index > 0 {
            // Capture the board before submitting either simultaneous order.
            let encoded = value::encode(&sim, true);
            let mut row = vec![sim.turn() as f32];
            row.extend_from_slice(&encoded[0]);
            row.extend_from_slice(&encoded[1]);
            if !row.iter().all(|x| x.is_finite()) {
                return Err("Nonfinite leaf feature".into());
            }
            rows.push(row);
        }
        let mut choices = vec![];
        for (name, cmd) in batch {
            let side = match name.as_str() {
                "p1" => SideId::P1,
                "p2" => SideId::P2,
                _ => return Err("Invalid side".into()),
            };
            if !wanted[side.index()] {
                return Err("Unknown or duplicate order".into());
            }
            wanted[side.index()] = false;
            let action = parse_choice_for(&sim, side, cmd, &[])
                .map_err(|e| format!("Unexpected choice at batch {index}: {e:?}"))?;
            choices.push((side, action));
        }
        if choices.is_empty() || wanted.contains(&true) {
            return Err("Incomplete batch".into());
        }
        for (side, choice) in choices {
            sim.submit(side, choice).map_err(|e| format!("{e:?}"))?;
        }
    }
    let mut events = renderer.header();
    events.extend(renderer.log(sim.events()));
    events.retain(|s| !s.starts_with("|t:|"));
    if events != game.events {
        return Err("Public events diverged".into());
    }
    let result = sim.result().ok_or("Incomplete outcome")?;
    let winner = match result.winner {
        Some(SideId::P1) => "p1",
        Some(SideId::P2) => "p2",
        None => return Err("Unresolved game".into()),
    };
    if winner != game.winner || sim.turn() as usize != game.turns || rows.is_empty() {
        return Err("Inconsistent final state".into());
    }
    Ok(rows)
}

fn main() {
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let result = serde_json::from_str(&line)
            .map_err(|e| e.to_string())
            .and_then(observe);
        println!(
            "{}",
            serde_json::to_string(&result).expect("encode checked output")
        );
    }
}
