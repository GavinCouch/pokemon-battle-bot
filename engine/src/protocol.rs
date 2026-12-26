//! Local newline-delimited JSON protocol. The engine never opens a socket.
use crate::priors::{REVISION, ou_priors, priors};
use pikapro::{Gimmick, SideId, SlotAction};
use pikapro_rl::session::{ChannelSession, SessionOptions};
use pikapro_rl::vec::{MaskLayout, SwitchBy};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{self, BufRead};
use std::time::Instant;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", rename_all_fields = "camelCase")]
enum Call {
    Start {
        format: String,
        side: String,
        revision: String,
        seed: String,
    },
    Decide {
        request: Value,
        events: Vec<String>,
        legal: Vec<String>,
        budget_ms: u64,
    },
}

pub struct Position<'a> {
    pub channel: &'a mut ChannelSession,
    pub legal: &'a [String],
    pub history: &'a [String],
    pub seed: u64,
    pub start: Instant,
    pub budget_ms: u64,
}

pub fn index(action: SlotAction) -> usize {
    match action {
        SlotAction::Move { index, gimmick, .. } => {
            2 * index as usize + usize::from(gimmick.is_some())
        }
        SlotAction::Switch(k) => 8 + k as usize,
        SlotAction::Pass => 14,
    }
}

pub fn slot(n: usize) -> SlotAction {
    if n < 8 {
        SlotAction::Move {
            index: (n / 2) as u8,
            target: None,
            gimmick: (n % 2 == 1).then_some(Gimmick::Terastallize),
        }
    } else if n < 14 {
        SlotAction::Switch((n - 8) as u8)
    } else {
        SlotAction::Pass
    }
}

pub fn command(n: usize) -> String {
    if n < 8 {
        format!(
            "move {}{}",
            n / 2 + 1,
            if n % 2 == 1 { " terastallize" } else { "" }
        )
    } else if n < 14 {
        format!("switch {}", n - 7)
    } else {
        String::from("pass")
    }
}

/// The singles UI always offers a revival target when there is one.
/// Native simulation also permits a pass when no bench member is healthy.
/// Never expose a fifteenth policy choice when a replacement exists.
pub fn playable(mask: u16) -> u16 {
    let actions = mask & ((1 << 14) - 1);
    if actions == 0 { mask } else { actions }
}

pub fn mask(legal: &[String]) -> [bool; 14] {
    std::array::from_fn(|i| legal.contains(&command(i)))
}

struct Game {
    channel: ChannelSession,
    side: String,
    events: Vec<String>,
    seed: u64,
}

/// A trained worker only accepts the rules its weights were tested on.
pub fn run(decide: impl FnMut(Position<'_>) -> Result<Value, String>) {
    run_projected(false, decide);
}

pub fn run_projected(illusion: bool, decide: impl FnMut(Position<'_>) -> Result<Value, String>) {
    run_inner(&["gen9randombattle"], illusion, decide);
}

/// Unguided search also supports post-preview OU with its own set prior.
pub fn run_search(illusion: bool, decide: impl FnMut(Position<'_>) -> Result<Value, String>) {
    run_inner(&["gen9randombattle", "gen9ou"], illusion, decide);
}

pub fn run_ou(illusion: bool, decide: impl FnMut(Position<'_>) -> Result<Value, String>) {
    run_inner(&["gen9ou"], illusion, decide);
}

fn run_inner(
    allowed: &[&str],
    illusion: bool,
    mut decide: impl FnMut(Position<'_>) -> Result<Value, String>,
) {
    let mut game: Option<Game> = None;
    for raw in io::stdin().lock().lines().map_while(Result::ok) {
        let start = Instant::now();
        let mut id = Value::Null;
        let mut process = || -> Result<Value, String> {
            let data: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            id = data["id"].clone();
            let call: Call = serde_json::from_value(data).map_err(|e| e.to_string())?;
            match call {
                Call::Start {
                    format,
                    side,
                    revision,
                    seed,
                } => {
                    game = None;
                    if !allowed.contains(&format.as_str()) || revision != REVISION {
                        return Err("Engine format or rules revision mismatch".into());
                    }
                    let player = match side.as_str() {
                        "p1" => SideId::P1,
                        "p2" => SideId::P2,
                        _ => return Err("Invalid side".into()),
                    };
                    let mut channel = ChannelSession::new(
                        &format,
                        SessionOptions::default()
                            .with_switch_by(SwitchBy::Position)
                            .with_masks(MaskLayout::Joint),
                    )?;
                    channel.set_side(player);
                    let seed = u64::from_str_radix(
                        seed.strip_prefix("gen5,").ok_or("Invalid player seed")?,
                        16,
                    )
                    .map_err(|e| e.to_string())?;
                    if format == "gen9ou" {
                        ou_priors();
                        // Decode before ready. A newly seen form or item can require
                        // the larger fallback table even late in a timed game.
                        crate::priors::ou_usage();
                    } else {
                        priors();
                    }
                    game = Some(Game {
                        channel,
                        side,
                        events: vec![],
                        seed,
                    });
                    Ok(json!({"ready":true}))
                }
                Call::Decide {
                    request,
                    events,
                    legal,
                    budget_ms,
                } => {
                    let current = game.as_mut().ok_or("Missing start message")?;
                    if request["side"]["id"] != current.side
                        || !events.starts_with(&current.events)
                        || legal.is_empty()
                        || !(1..=600_000).contains(&budget_ms)
                    {
                        return Err("Invalid or stale local request".into());
                    }
                    if request["teamPreview"] == true
                        || legal.iter().any(|action| action.starts_with("team "))
                    {
                        return Err("Team preview requires the search player’s lead selector. Use --a search or --b search for this worker.".into());
                    }
                    let channel = &mut current.channel;
                    if illusion {
                        crate::illusion::feed(channel, &events, current.events.len());
                    } else {
                        channel.feed_many(&events[current.events.len()..]);
                    }
                    channel.feed(&format!("|request|{request}"));
                    current.events = events;
                    if let Some(e) = channel.error() {
                        return Err(e.to_string());
                    }
                    if !channel.needs_action() {
                        return Err("No decision requested".into());
                    }
                    current.seed = current.seed.wrapping_add(0x9e3779b97f4a7c15);
                    let answer = decide(Position {
                        channel,
                        legal: &legal,
                        history: &current.events,
                        seed: current.seed,
                        start,
                        budget_ms,
                    })?;
                    if !legal.iter().any(|s| answer["action"] == *s) {
                        return Err("Unoffered choice".into());
                    }
                    Ok(answer)
                }
            }
        };
        let mut result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(&mut process))
            .unwrap_or_else(|_| Err("Could not evaluate this position".into()))
            .unwrap_or_else(|e| json!({"error":e}));
        result["id"] = id;
        println!("{result}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slots_and_tera_are_stable() {
        for i in 0..15 {
            assert_eq!(index(slot(i)), i);
        }
        assert_eq!(command(1), "move 1 terastallize");
        assert_eq!(command(13), "switch 6");
        assert_eq!(command(7), "move 4 terastallize");
    }
}
