//! Independent replay oracle. This binary is never linked into a player.
use pikapro::{Battle, BattleOptions, Format, Seed, SideId};
use pikapro_protocol::{Perspective, Renderer, parse_choice_for, unpack_team};
use serde::Deserialize;
use std::io::{self, BufRead};

#[derive(Deserialize)]
struct Game {
    format: String,
    unavailable: usize,
    teams: [String; 2],
    seed: [u16; 4],
    inputs: Vec<(String, String)>,
}

fn replay(game: Game) -> Result<Vec<String>, String> {
    let format = Format::by_id(&game.format).ok_or("Unsupported format")?;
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
    let mut unavailable = 0;
    for (name, cmd) in game.inputs {
        let side = if name == "p1" { SideId::P1 } else { SideId::P2 };
        let action = match parse_choice_for(&sim, side, &cmd, &[]) {
            Ok(a) => a,
            Err(e) if e.unavailable => {
                unavailable += 1;
                continue;
            }
            Err(e) => return Err(format!("{cmd}, turn {}: {e:?}", sim.turn())),
        };
        sim.submit(side, action).map_err(|e| format!("{e:?}"))?;
    }
    if !sim.is_over() {
        return Err("Unexpected incomplete battle".into());
    }
    if unavailable != game.unavailable {
        return Err("Mismatch in unavailable choices".into());
    }
    let mut result = renderer.header();
    result.extend(renderer.log(sim.events()));
    Ok(result)
}

fn main() {
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let output = serde_json::from_str(&line)
            .map_err(|e| e.to_string())
            .and_then(replay);
        println!("{}", serde_json::to_string(&output).unwrap());
    }
}
