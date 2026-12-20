//! Alternative public EV hypotheses for Gen 9 OU. Preserve every known
//! move, ability, held item and Tera clue. Only EVs and nature may change.
use crate::{priors::REVISION, sample, speed::Bounds};
use flate2::read::GzDecoder;
use pikapro::{
    BattleRng, Investment, PokemonSet,
    data::{Nature, Stats, gen9::DEX},
};
use pikapro_rl::encode::{MonRef, ViewCtx};
use serde::Deserialize;
use std::{collections::HashMap, sync::OnceLock};

#[derive(Deserialize)]
struct File {
    revision: String,
    format: String,
    month: String,
    cutoff: u16,
    profiles: HashMap<String, Vec<(String, [u8; 6], f32)>>,
}
#[derive(Clone, Copy)]
struct Build {
    evs: Stats<u8>,
    nature: Nature,
    cumulative: f32,
}

fn profiles() -> &'static [Vec<Build>] {
    static DB: OnceLock<Vec<Vec<Build>>> = OnceLock::new();
    DB.get_or_init(|| {
        let bytes = include_bytes!("../../models/ou-spreads.json.gz");
        let file: File =
            serde_json::from_reader(GzDecoder::new(&bytes[..])).expect("Invalid EV table");
        assert!(
            file.format == "gen9ou"
                && file.revision == REVISION
                && file.month == "2026-11"
                && file.cutoff == 1695
        );
        let mut groups = vec![vec![]; DEX.species.len()];
        for (name, rows) in file.profiles {
            let id = DEX.species_by_name(&name).expect(&name);
            let mut cumulative = 0.;
            assert!(groups[id.index()].is_empty());
            for (nature, evs, probability) in rows {
                assert!(probability.is_finite() && probability > 0.);
                assert!(
                    evs.iter().all(|&v| v <= 252 && v % 4 == 0)
                        && evs.iter().map(|&n| u32::from(n)).sum::<u32>() <= 510
                );
                cumulative += probability;
                let nature = Nature::from_name(&nature).expect(&nature);
                groups[id.index()].push(Build {
                    evs: Stats(evs),
                    nature,
                    cumulative,
                });
            }
            assert!((cumulative - 1.).abs() < 0.0001);
        }
        groups
    })
}

fn propose(base: &PokemonSet, x: f32) -> Option<PokemonSet> {
    let pool = profiles().get(base.species.index())?;
    let profile = pool
        .iter()
        .find(|e| e.cumulative >= x)
        .or_else(|| pool.last())?;
    let mut other = base.clone();
    let (_, ivs) = other.investment.effective();
    other.nature = profile.nature;
    other.investment = Investment::Evs {
        evs: profile.evs,
        ivs,
    };
    Some(other)
}

// Penalize changes that would contradict the apparent attacking role.
// Speed and bulk can move freely across the observed spectrum.
fn compatibility(base: &PokemonSet, trial: &PokemonSet) -> f32 {
    let (a, _) = base.investment.effective();
    let (b, _) = trial.investment.effective();
    let delta = f32::from(a.0[1].abs_diff(b.0[1])) + f32::from(a.0[3].abs_diff(b.0[3]));
    1. / (1. + (delta / 240.).powi(2))
}

fn uniform(rng: &mut BattleRng) -> f32 {
    (rng.next_u32() >> 8) as f32 / 16777216.
}

pub(crate) fn refine(
    ctx: &ViewCtx<'_>,
    mon: &MonRef<'_>,
    rng: &mut BattleRng,
    base: &PokemonSet,
    bound: Bounds,
) -> Option<PokemonSet> {
    if ctx.tables.format != "gen9ou" || mon.own || mon.is_fainted() || base.level != 100 {
        return None;
    }
    let likelihood = |s: &PokemonSet| {
        let damage = if mon.is_active() {
            sample::likelihood(ctx, mon, s)
        } else {
            1.
        };
        bound.weight(s) * damage
    };
    let base_likelihood = likelihood(base);
    // Preserve most of the joint prior when no evidence contradicts it.
    // If nearly ruled out, try more proposals within the same time budget.
    let count = if base_likelihood < 0.3 { 12 } else { 4 };
    let mut total = 0.8 * base_likelihood;
    let mut best = None;
    let offset = uniform(rng);
    for i in 0..count {
        let trial = propose(base, (i as f32 + offset) / count as f32)?;
        let mass = 0.2 * likelihood(&trial) * compatibility(base, &trial) / count as f32;
        total += mass;
        if uniform(rng) * total < mass {
            best = Some(trial);
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn observed_profiles_respect_caps_and_include_multistat_investments() {
        let profiles = profiles();
        assert_eq!(profiles.iter().filter(|r| !r.is_empty()).count(), 292);
        assert_eq!(profiles.iter().flatten().count(), 11471);
        assert_eq!(
            profiles
                .iter()
                .flatten()
                .filter(|b| b.evs.0.iter().filter(|&&x| x > 0).count() >= 4)
                .count(),
            2411
        );
    }
    #[test]
    fn unseen_spreads_can_change_move_order_without_replacing_known_facts() {
        let db = crate::priors::ou_priors();
        let id = DEX.species_by_name("greattusk").unwrap();
        let base = &db.entries[id.index()].as_ref().unwrap().sets[0].0;
        let mut speeds = vec![];
        for j in 0..100 {
            let trial = propose(base, j as f32 / 100.).unwrap();
            assert_eq!(
                trial.investment.effective().1,
                base.investment.effective().1
            );
            assert_eq!(trial.item, base.item);
            assert_eq!(trial.ability, base.ability);
            assert_eq!(trial.moves, base.moves);
            assert_eq!(trial.tera_type, base.tera_type);
            speeds.push(crate::speed::from_set(&trial).unwrap());
        }
        assert!(speeds.iter().max() > speeds.iter().min());
    }
}
