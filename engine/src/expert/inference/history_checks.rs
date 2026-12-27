//! Optional local parity check. Supply a dynamic model in OU_HISTORY_MODEL
//! and newline-delimited arrays of spectator events in OU_PUBLIC_HISTORIES.
use super::*;
use std::io::{BufRead, BufReader};

fn same(a: &Forecast, b: &Forecast) {
    assert_eq!(a.kind.map(f32::to_bits), b.kind.map(f32::to_bits));
    assert_eq!(a.switch.map(f32::to_bits), b.switch.map(f32::to_bits));
    assert_eq!(a.moves.map(f32::to_bits), b.moves.map(f32::to_bits));
    assert_eq!(a.family.map(f32::to_bits), b.family.map(f32::to_bits));
}

#[test]
#[ignore = "requires a local v6-history model and spectator logs"]
fn chronological_prefixes_in_reversed_and_repeated_games() {
    let model = Expert::load(Path::new(&std::env::var("OU_HISTORY_MODEL").unwrap())).unwrap();
    assert!(model.response.as_ref().unwrap().dynamic);
    let file = std::fs::File::open(std::env::var("OU_PUBLIC_HISTORIES").unwrap()).unwrap();
    let mut seen = 0;
    let mut unsupported = 0;
    let mut games = 0;
    let mut differences = 0;
    let mut rewinds = 0;
    for line in BufReader::new(file).lines() {
        let h: Vec<String> = serde_json::from_str(&line.unwrap()).unwrap();
        let mut history = Position::default();
        let mut states = [Styles::default(), Styles::default()];
        let mut prefixes = Vec::new();
        let mut pending = [None; 2];
        let mut last = None;
        // One update per earlier revealed choice, advancing each event once.
        // This oracle uses predict_before directly without the advice memo.
        for (t, event) in h.iter().enumerate() {
            if event.starts_with("|turn|") {
                if let Some(start) = last {
                    for side in 0..2 {
                        if let Some(label) = history.label(side, &h[start..t]) {
                            model.update_after(&mut states[side], pending[side], label);
                        }
                    }
                    for e in &h[start..t] {
                        history.observe(e);
                    }
                }
                history.observe(event);
                last = Some(t + 1);
                let expected: [_; 2] = std::array::from_fn(|side| {
                    pending[side] = None;
                    let x = history.input(side)?;
                    let (f, obs) = model.predict_before(&x, &states[side])?;
                    pending[side] = obs;
                    let raw = model.predict(&x).unwrap();
                    differences += usize::from(f.kind != raw.kind || f.moves != raw.moves);
                    let members: [_; 6] =
                        std::array::from_fn(|j| base(history.teams[side].members[j].id));
                    Some((f, members))
                });
                prefixes.push((t + 1, expected));
            } else if last.is_none() {
                history.observe(event);
            }
        }
        for (end, expected) in prefixes
            .iter()
            .chain(prefixes.iter().rev().take(3))
            .chain(prefixes.first())
        {
            for (seat, weights) in [
                (SideId::P1, [0.5, 0.5]),
                (SideId::P2, [0.5, 0.5]),
                (SideId::P1, [1., 0.]),
                (SideId::P2, [0., 1.]),
            ] {
                let side = usize::from(seat == SideId::P2);
                let actual = model.advice(&h[..*end], seat, weights);
                if (0..2).any(|k| weights[k] > 0. && expected[side ^ k].is_none()) {
                    assert!(actual.is_none());
                    unsupported += 1;
                    continue;
                }
                let a = actual.unwrap();
                for (k, &w) in weights.iter().enumerate() {
                    if w <= 0. {
                        assert!(a.forecasts[k].is_none());
                        continue;
                    }
                    let (want, roster) = expected[side ^ k].as_ref().unwrap();
                    let (got, actual_roster) = a.forecasts[k].as_ref().unwrap();
                    assert_eq!(actual_roster, roster);
                    same(got, want);
                    seen += 1;
                }
            }
        }
        rewinds += usize::from(prefixes.len() >= 3);
        games += 1;
    }
    eprintln!(
        "{games} games, {seen} matching forecasts, {unsupported} unsupported requests, {differences} changed by posterior, {rewinds} rewinds"
    );
    assert!(seen > 0 && differences > 0 && rewinds > 0);
}
