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
    // A diagnostic may reseed after both leads, before either regular
    // order. Ordinary recorded games continue the original chance stream.
    opening_seed: Option<[u16; 4]>,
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
    if game.opening_seed.is_some()
        && (game.format != "gen9ou"
            || game.inputs.len() < 4
            || game.inputs[0] != ("p1".into(), "team 1".into())
            || game.inputs[1] != ("p2".into(), "team 1".into())
            || game.inputs[2].0 != "p1"
            || game.inputs[3].0 != "p2")
    {
        return Err("Expected a simultaneous OU opening".into());
    }
    let mut unavailable = 0;
    for (index, (name, cmd)) in game.inputs.into_iter().enumerate() {
        if index == 2
            && let Some(seed) = game.opening_seed
        {
            if sim.turn() != 1 {
                return Err("Expected turn one after preview".into());
            }
            sim = sim.fork(Seed::ShowdownGen5(seed));
        }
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
