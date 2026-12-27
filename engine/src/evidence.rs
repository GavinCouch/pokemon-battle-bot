//! Persistent *public* clues about unrevealed equipment. Absence of
//! an expected effect changes likelihood without ruling out a legal set.
//! Rebuild from this player's preceding channel, including past switches.
use crate::{priors::Evidence, sample};
use pikapro::{
    BattleRng, PokemonSet, SideId,
    data::{
        SpeciesId,
        gen9::{DEX, abilities as a, items as i},
    },
};
use pikapro_rl::encode::{MonRef, ViewCtx};
use std::collections::HashMap;

#[derive(Default, Debug, Clone, Copy)]
struct Clues {
    missed_heals: u8,
    clean_hits: u8,
    free_entry: bool,
    free_grounded_entry: bool,
    took_rocks: bool,
    changed_move: bool,
    used_status_move: bool,
    entered: bool,
    traded: bool,
    changed_ability: bool,
}

impl Clues {
    fn weight(self, known: &Evidence, set: &PokemonSet) -> f32 {
        let mut w = 1.;
        let ignores = set.ability == a::MAGIC_GUARD;
        if known.item.is_none() && !self.traded {
            match set.item {
                Some(i::LEFTOVERS | i::BLACK_SLUDGE) if self.missed_heals > 0 => {
                    w *= if self.missed_heals >= 2 { 0.008 } else { 0.05 };
                }
                Some(i::LIFE_ORB)
                    if self.clean_hits > 0 && !ignores && set.ability != a::SHEER_FORCE =>
                {
                    w *= if self.clean_hits >= 2 { 0.006 } else { 0.04 };
                }
                Some(i::CHOICE_BAND | i::CHOICE_SCARF | i::CHOICE_SPECS) if self.changed_move => {
                    w *= 0.018
                }
                Some(i::ASSAULT_VEST) if self.used_status_move => w *= 0.006,
                Some(i::AIR_BALLOON) if self.entered => w *= 0.035,
                Some(i::HEAVY_DUTY_BOOTS) if self.took_rocks => w *= 0.008,
                _ => {}
            }
            if self.free_entry && !ignores && set.item != Some(i::HEAVY_DUTY_BOOTS) {
                w *= 0.02;
            }
            if self.free_grounded_entry
                && !ignores
                && set.item != Some(i::HEAVY_DUTY_BOOTS)
                && set.item != Some(i::AIR_BALLOON)
                && set.ability != a::LEVITATE
                && !DEX
                    .species(set.species)
                    .types
                    .contains(pikapro::data::Type::Flying)
            {
                w *= 0.025;
            }
        }
        if self.entered
            && !self.changed_ability
            && known.ability.is_none()
            && matches!(
                set.ability,
                a::INTIMIDATE
                    | a::MOLD_BREAKER
                    | a::PRESSURE
                    | a::UNNERVE
                    | a::DROUGHT
                    | a::DRIZZLE
                    | a::SAND_STREAM
                    | a::SNOW_WARNING
                    | a::DOWNLOAD
                    | a::FRISK
            )
        {
            w *= 0.09;
        }
        w
    }
}

#[derive(Default)]
struct Visit<'a> {
    id: Option<SpeciesId>,
    last: Option<&'a str>,
    hurt: bool,
    pending_rocks: bool,
    pending_spikes: bool,
    dealt_damage: bool,
    attacking: bool,
    recovered: bool,
    magic_room: bool,
}

fn injured(hp: &str) -> bool {
    let Some((n, d)) = hp.split(' ').next().unwrap_or("").split_once('/') else {
        return false;
    };
    n != d && n != "0"
}

fn scan(lines: &[String], foe: SideId, refine: bool) -> HashMap<SpeciesId, Clues> {
    let (them, us) = if foe == SideId::P2 {
        ("p2", "p1")
    } else {
        ("p1", "p2")
    };
    let mut all = HashMap::<SpeciesId, Clues>::new();
    let mut active = Visit::default();
    let mut rocks = [false; 2];
    let mut spikes = [false; 2];
    for line in lines {
        let mut parts = line.split('|').skip(1);
        let kind = parts.next().unwrap_or("");
        let who = parts.next().unwrap_or("");
        let arg = parts.next().unwrap_or("");
        let rival = who.starts_with(them);
        if let Some(id) = active.id
            && matches!(
                kind,
                "move" | "cant" | "upkeep" | "turn" | "switch" | "drag" | "faint"
            )
        {
            let clues = all.entry(id).or_default();
            // Both forced replacements may be announced before hazards.
            // Our switch (or a faint) cannot prove a clean opponent entry.
            if !refine
                || matches!(kind, "move" | "cant" | "upkeep" | "turn")
                || rival && matches!(kind, "switch" | "drag")
            {
                if !active.magic_room {
                    clues.free_entry |= active.pending_rocks;
                    clues.free_grounded_entry |= active.pending_spikes;
                }
                active.pending_rocks = false;
                active.pending_spikes = false;
            }
            if active.dealt_damage && !active.magic_room {
                clues.clean_hits = clues.clean_hits.saturating_add(1);
            }
            active.attacking = false;
            active.dealt_damage = false;
            if kind == "upkeep" && active.hurt && !active.recovered && !active.magic_room {
                clues.missed_heals = clues.missed_heals.saturating_add(1);
            }
            if kind == "turn" {
                active.recovered = false;
            }
        }
        match kind {
            "-fieldstart" | "-fieldend" if who.ends_with("Magic Room") => {
                active.magic_room = kind == "-fieldstart";
                // An interrupted item effect is not evidence of a broken lock.
                if refine {
                    active.last = None;
                }
            }
            "-sidestart" | "-sideend" if arg.ends_with("Stealth Rock") => {
                rocks[usize::from(rival)] = kind == "-sidestart";
            }
            "-sidestart" | "-sideend"
                if arg.ends_with("Spikes") && !arg.ends_with("Toxic Spikes") =>
            {
                spikes[usize::from(rival)] = kind == "-sidestart";
            }
            "-swapsideconditions" => {
                rocks.swap(0, 1);
                spikes.swap(0, 1);
            }
            "switch" | "drag" | "replace" if rival => {
                // Discard suspect evidence rather than assigning the
                // disguised Pokémon's decisions to an innocent teammate.
                if kind == "replace"
                    && let Some(id) = active.id
                {
                    all.remove(&id);
                }
                let id = DEX.species_by_name(arg.split(',').next().unwrap_or(""));
                let hp = parts.next().unwrap_or("");
                active = Visit {
                    id,
                    pending_rocks: rocks[1] && kind != "replace",
                    pending_spikes: refine
                        && spikes[1]
                        && kind != "replace"
                        && !arg.split(", ").any(|detail| detail == "tera:Flying"),
                    hurt: injured(hp),
                    magic_room: active.magic_room,
                    ..Visit::default()
                };
                if let Some(id) = id {
                    all.entry(id).or_default().entered = kind != "replace";
                }
            }
            "faint" if rival => {
                active = Visit {
                    magic_room: active.magic_room,
                    ..Visit::default()
                }
            }
            "move" if rival && !line.contains("[from]") && arg != "Struggle" => {
                if (!refine || !active.magic_room)
                    && let Some(id) = active.id
                {
                    let entry = all.entry(id).or_default();
                    if active.last.is_some_and(|m| m != arg) {
                        entry.changed_move = true;
                    }
                    if refine
                        && DEX.move_by_name(arg).is_some_and(|m| {
                            DEX.move_(m).category == pikapro::data::MoveCategory::Status
                        })
                    {
                        entry.used_status_move = true;
                    }
                }
                active.attacking = true;
                active.last = (!refine || !active.magic_room).then_some(arg);
            }
            "-damage" if who.starts_with(us) && active.attacking && !line.contains("[from]") => {
                active.dealt_damage = true;
            }
            "-heal" | "-damage" if rival => {
                active.hurt = injured(arg);
                if kind == "-heal" && line.contains("[from] item:") {
                    active.recovered = true;
                }
                if line.contains("[from] item: Life Orb") {
                    active.dealt_damage = false;
                }
                if let Some(id) = active.id
                    && (line.contains("[from] Stealth Rock")
                        || refine && line.contains("[from] Spikes"))
                {
                    if line.contains("[from] Stealth Rock") {
                        active.pending_rocks = false;
                    }
                    if line.contains("[from] Spikes") {
                        active.pending_spikes = false;
                    }
                    all.entry(id).or_default().took_rocks = true;
                }
            }
            "-item" | "-enditem" if rival => {
                if let Some(id) = active.id {
                    all.entry(id).or_default().traded = true;
                }
            }
            "-ability" | "-endability" if rival => {
                if let Some(id) = active.id {
                    all.entry(id).or_default().changed_ability = true;
                }
            }
            _ => {}
        }
    }
    all
}

#[derive(Default)]
pub struct Posterior {
    variants: HashMap<u8, Vec<(&'static PokemonSet, f32)>>,
}

impl Posterior {
    pub fn from_view(ctx: &ViewCtx<'_>, lines: &[String], history: bool) -> Self {
        Self::estimate(ctx, lines, history, false)
    }

    pub fn estimate(ctx: &ViewCtx<'_>, lines: &[String], history: bool, refine: bool) -> Self {
        Self::with_reserve(ctx, lines, history, refine, false)
    }

    pub(crate) fn with_reserve(
        ctx: &ViewCtx<'_>,
        lines: &[String],
        history: bool,
        refine: bool,
        reserve: bool,
    ) -> Self {
        Self::build(
            ctx,
            lines,
            history,
            refine,
            reserve,
            sample::OrderEvidence::LastTurn,
        )
    }

    fn build(
        ctx: &ViewCtx<'_>,
        lines: &[String],
        history: bool,
        refine: bool,
        reserve: bool,
        order: sample::OrderEvidence,
    ) -> Self {
        let observations = if history {
            scan(lines, ctx.view.me.foe(), refine)
        } else {
            HashMap::new()
        };
        let mut table = Self::default();
        for mon in &ctx.mons[1] {
            if !mon.present() || mon.is_fainted() {
                continue;
            }
            let proof = Evidence::from_mon(mon, ctx.tables.format);
            let clues = observations
                .get(&proof.species)
                .copied()
                .unwrap_or_default();
            let mut candidates = vec![];
            let mut total = 0.;
            let mut add = |set: &'static PokemonSet, n: f32| {
                let likelihood = if mon.is_active() {
                    sample::likelihood(ctx, mon, set, order)
                } else {
                    1.
                };
                let mass = n * clues.weight(&proof, set) * likelihood;
                total += mass;
                candidates.push((set, mass));
            };
            match order {
                sample::OrderEvidence::LastTurn => {
                    for (set, n) in proof.proposals(reserve) {
                        add(set, *n as f32);
                    }
                }
                sample::OrderEvidence::History => {
                    for (set, n) in proof.speed_proposals(reserve) {
                        add(set, n);
                    }
                }
            }
            if total > 0. {
                for (_, w) in &mut candidates {
                    *w /= total;
                }
                table.variants.insert(mon.row, candidates);
            }
        }
        table
    }

    /// Reweight complete OU sets using order evidence accumulated over
    /// previous exchanges. The same bounds apply when a Pokémon returns.
    pub fn apply_speed(&mut self, ctx: &ViewCtx<'_>, lines: &[String]) {
        self.apply_bounds(ctx, &crate::speed::observations(ctx, lines));
    }

    /// Build the experimental posterior once for both the actual search
    /// and the full-replay state and legality probes.
    pub fn guided_history(ctx: &ViewCtx<'_>, lines: &[String]) -> Self {
        let mut result = Self::build(ctx, lines, true, true, true, sample::OrderEvidence::History);
        result.apply_bounds(ctx, &crate::speed::order_history(ctx, lines));
        result
    }

    fn apply_bounds(
        &mut self,
        ctx: &ViewCtx<'_>,
        ranges: &HashMap<SpeciesId, crate::speed::Bounds>,
    ) {
        for mon in &ctx.mons[1] {
            let Some(range) = mon.species().and_then(|id| ranges.get(&id)) else {
                continue;
            };
            let Some(choices) = self.variants.get_mut(&mon.row) else {
                continue;
            };
            if choices.len() < 2 {
                continue;
            }
            let mut total = 0.;
            for (set, mass) in choices.iter_mut() {
                *mass *= range.weight(set);
                total += *mass;
            }
            for (_, mass) in choices.iter_mut() {
                *mass /= total;
            }
        }
    }

    pub fn weights(&self, mon: &MonRef<'_>) -> &[(&'static PokemonSet, f32)] {
        self.variants.get(&mon.row).map_or(&[], Vec::as_slice)
    }

    // Keep whole movesets together. Nearby quantiles should usually
    // agree on the item, ability, and defensive Tera type.
    pub fn group(&mut self) {
        for options in self.variants.values_mut() {
            options.sort_by_key(|(s, _)| (s.item, s.ability, s.tera_type.map(|v| v as u8)));
        }
    }
}

#[derive(Clone, Copy)]
pub struct Draw<'a> {
    pub posterior: &'a Posterior,
    pub roster: Option<&'a crate::composition::Roster>,
    pub strata: Option<&'a [f32; 6]>,
}

fn uniform(rng: &mut BattleRng) -> f32 {
    (rng.next_u32() >> 8) as f32 / 16777216.
}

// Latin hypercube sampling gives each known team member an independent
// random permutation, including when worlds are distributed across threads.
// The side cannot see which unrevealed set the referee actually generated.
pub fn strata(seed: u64, n: usize) -> Vec<[f32; 6]> {
    let mut rng = BattleRng::new(pikapro::Seed::fast(seed ^ 0x62efdb9e46a2c38b));
    let columns: [Vec<f32>; 6] = std::array::from_fn(|_| {
        let mut column = vec![0.; n];
        for i in 0..n {
            let j = rng.random((i + 1) as u32) as usize;
            column[i] = column[j];
            column[j] = (i as f32 + uniform(&mut rng)) / n as f32;
        }
        column
    });
    (0..n)
        .map(|i| std::array::from_fn(|slot| columns[slot][i]))
        .collect()
}

impl Draw<'_> {
    pub fn sample(&self, mon: &MonRef<'_>, rng: &mut BattleRng) -> Option<PokemonSet> {
        let members = self.posterior.weights(mon);
        let mut draw = self
            .strata
            .and_then(|r| r.get(mon.row as usize).copied())
            .unwrap_or_else(|| uniform(rng));
        for (s, mass) in members {
            draw -= mass;
            if draw <= 0. {
                return Some((*s).clone());
            }
        }
        members.last().map(|(s, _)| (*s).clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pikapro_rl::session::{ChannelSession, SessionOptions};

    #[test]
    fn history_counts_one_order_once_including_ties_and_scarf() {
        // Two immunities isolate the order clue from the damage evidence.
        let lines = [
            "|start",
            "|switch|p1a: Maushold|Maushold|289/289",
            "|switch|p2a: Gholdengo|Gholdengo|100/100",
            "|turn|1",
            "|move|p2a: Gholdengo|Shadow Ball|p1a: Maushold",
            "|-immune|p1a: Maushold",
            "|move|p1a: Maushold|Population Bomb|p2a: Gholdengo",
            "|-immune|p2a: Gholdengo",
            "|upkeep",
            "|turn|2",
        ]
        .map(String::from);
        // Timid 252 Spe Gholdengo reaches 293, or 439 with a Scarf.
        for (speed, historical, instant) in [(293, 0.55, 0.56), (320, 0.055, 0.12)] {
            let mut channel = ChannelSession::new("gen9ou", SessionOptions::default()).unwrap();
            channel.set_side(SideId::P1);
            channel.feed_many(&lines);
            let request = serde_json::json!({
                "side":{"id":"p1","name":"us","pokemon":[{
                    "ident":"p1: Maushold","details":"Maushold","condition":"289/289","active":true,
                    "stats":{"atk":186,"def":196,"spa":166,"spd":186,"spe":speed},
                    "moves":["populationbomb"],"baseAbility":"technician","ability":"technician","item":""
                }]},
                "active":[{"moves":[{"move":"Population Bomb","id":"populationbomb",
                    "pp":15,"maxpp":16,"target":"normal","disabled":false}]}]
            });
            channel.feed(&format!("|request|{request}"));
            assert!(channel.error().is_none(), "{:?}", channel.error());
            let ctx = channel.view_ctx();
            let foe = ctx.active_in(1, 0).unwrap();
            let posterior = Posterior::build(
                &ctx,
                &lines,
                true,
                true,
                true,
                sample::OrderEvidence::History,
            );
            let odds = |table: &Posterior| {
                let mass = |value| {
                    table
                        .weights(foe)
                        .iter()
                        .filter(|(s, _)| crate::speed::from_set(s) == Some(value))
                        .map(|(_, n)| *n)
                        .sum::<f32>()
                };
                assert!(mass(293) > 0. && mass(439) > 0.);
                mass(293) / mass(439)
            };
            let plain = posterior
                .weights(foe)
                .iter()
                .find(|(s, _)| crate::speed::from_set(s) == Some(293))
                .unwrap()
                .0;
            let legacy = sample::likelihood(&ctx, foe, plain, sample::OrderEvidence::LastTurn);
            assert!((legacy - instant).abs() < 1e-5);
            assert_eq!(
                sample::likelihood(&ctx, foe, plain, sample::OrderEvidence::History),
                1.
            );
            let before = odds(&posterior);
            let posterior = Posterior::guided_history(&ctx, &lines);
            assert!((odds(&posterior) / before - historical).abs() < 1e-5);
        }
    }

    #[test]
    fn changing_the_sampled_spread_preserves_one_public_paradox_bonus() {
        for (species, ability, stat, index) in [
            ("Great Tusk", "Protosynthesis", "atk", 1),
            ("Iron Moth", "Quark Drive", "spe", 5),
            ("Iron Crown", "Quark Drive", "spd", 4),
        ] {
            let mut channel = ChannelSession::new("gen9ou", SessionOptions::default()).unwrap();
            channel.set_side(SideId::P1);
            channel.flush();
            channel.feed("|start");
            channel.feed(&format!("|switch|p2a: Rival|{species}|100/100"));
            channel.feed("|-enditem|p2a: Rival|Booster Energy");
            channel.feed(&format!(
                "|-activate|p2a: Rival|ability: {ability}|[fromitem]"
            ));
            let effect = ability.to_lowercase().replace(' ', "");
            channel.feed(&format!("|-start|p2a: Rival|{effect}{stat}"));
            channel.feed("|turn|1");
            let ctx = channel.view_ctx();
            let foe = ctx.active_in(1, 0).unwrap();
            let set = PokemonSet::new(foe.species().unwrap());
            let mut unit = crate::damage::Unit::read(foe, ctx.tables);
            unit.use_spread(&set);
            let mut expected = unit.stats;
            expected[index] *= if index == 5 { 1.5 } else { 5325. / 4096. };
            for _ in 0..2 {
                unit.use_observed_spread(&set, foe);
                assert_eq!(unit.stats, expected);
            }
        }
    }

    #[test]
    fn independent_strata_cover_every_row_and_repeat_by_seed() {
        for n in [1, 6, 8, 19, 24, 128, 512] {
            let data = strata(17, n);
            assert_eq!(data, strata(17, n));
            assert_ne!(data, strata(118, n));
            for slot in 0..6 {
                let mut bins = data
                    .iter()
                    .map(|r| (r[slot] * n as f32) as usize)
                    .collect::<Vec<_>>();
                bins.sort_unstable();
                assert_eq!(bins, (0..n).collect::<Vec<_>>());
            }
            assert!(data.iter().any(|r| r[1] != r[0]));
        }
    }

    fn clues(text: &str) -> Clues {
        let id = DEX.species_by_name("Hydrapple").unwrap();
        let history = text
            .lines()
            .map(|s| s.trim().to_string())
            .collect::<Vec<_>>();
        scan(&history, SideId::P2, true)
            .get(&id)
            .copied()
            .unwrap_or_default()
    }

    #[test]
    fn missing_recoil_and_recovery_are_evidence_but_not_proof() {
        let c = clues(
            "
        |switch|p2a: Hydrapple|Hydrapple, L78|92/100
        |move|p2a: Hydrapple|Fickle Beam|p1a: Uxie
        |-damage|p1a: Uxie|91/241
        |upkeep
        |turn|4
        |move|p2a: Hydrapple|Earth Power|p1a: Uxie
        |-immune|p1a: Uxie
        |upkeep
        ",
        );
        assert_eq!((c.missed_heals, c.clean_hits, c.changed_move), (2, 1, true));
        let id = DEX.species_by_name("Hydrapple").unwrap();
        let proof = Evidence {
            species: id,
            ..Evidence::default()
        };
        let mut s = PokemonSet::new(id);
        s.item = Some(i::LIFE_ORB);
        assert!((0.001..0.1).contains(&c.weight(&proof, &s)));
        s.ability = a::SHEER_FORCE;
        assert_eq!(c.weight(&proof, &s), 1.);
        s.item = Some(i::CHOICE_SPECS);
        assert!(c.weight(&proof, &s) < 0.1);
        s.item = Some(i::LEFTOVERS);
        assert!(c.weight(&proof, &s) < 0.01);
        s.item = Some(i::ASSAULT_VEST);
        assert_eq!(c.weight(&proof, &s), 1.);
    }

    #[test]
    fn track_rocks_across_court_change_and_remember_across_visits() {
        let c = clues(
            "
        |-sidestart|p1: Alice|move: Stealth Rock
        |-swapsideconditions
        |switch|p2a: Hydrapple|Hydrapple, L78|100/100
        |move|p2a: Hydrapple|Fickle Beam|p1a: Uxie
        |upkeep
        |switch|p2a: Uxie|Uxie, L80|100/100
        |-damage|p2a: Uxie|88/100|[from] Stealth Rock
        |-sideend|p2: Bob|move: Stealth Rock
        |switch|p2a: Hydrapple|Hydrapple, L78|100/100
        |move|p2a: Hydrapple|Earth Power|p1a: Uxie
        ",
        );
        assert!(c.free_entry && !c.took_rocks && !c.changed_move);
        let c = clues(
            "
        |-sidestart|p2: Bob|move: Stealth Rock
        |switch|p2a: Hydrapple|Hydrapple, L78|100/100
        |-damage|p2a: Hydrapple|88/100|[from] Stealth Rock
        |turn|3
        ",
        );
        assert!(c.took_rocks && !c.free_entry);
    }

    #[test]
    fn no_evidence_from_copied_moves_illusion_or_suppressed_items() {
        let c = clues(
            "
        |-fieldstart|move: Magic Room
        |switch|p2a: Hydrapple|Hydrapple, L78|70/100
        |move|p2a: Hydrapple|Sleep Talk|p2a: Hydrapple
        |move|p2a: Hydrapple|Fickle Beam|p1a: Uxie|[from]move: Sleep Talk
        |-damage|p1a: Uxie|91/241
        |upkeep
        ",
        );
        assert_eq!(
            (c.missed_heals, c.clean_hits, c.changed_move),
            (0, 0, false)
        );
        let c = clues(
            "
        |switch|p2a: Hydrapple|Hydrapple, L78|92/100
        |upkeep
        |replace|p2a: Zoroark|Zoroark, L78|87/100
        ",
        );
        assert_eq!(c.missed_heals, 0);
    }
    #[test]
    fn wait_for_both_replacements_and_respect_airborne_tera() {
        let c = clues(
            "
        |-sidestart|p2: Bob|move: Spikes
        |-sidestart|p2: Bob|move: Stealth Rock
        |switch|p2a: Hydrapple|Hydrapple, L100|100/100
        |switch|p1a: Uxie|Uxie, L100|100/100
        |-damage|p2a: Hydrapple|88/100|[from] Stealth Rock
        |-damage|p2a: Hydrapple|75/100|[from] Spikes
        |turn|3
        ",
        );
        assert!(c.took_rocks && !c.free_entry && !c.free_grounded_entry);
        let c = clues(
            "
        |-sidestart|p2: Bob|move: Spikes
        |switch|p2a: Hydrapple|Hydrapple, L100, tera:Flying|100/100
        |turn|3
        ",
        );
        assert!(!c.free_grounded_entry);
    }

    #[test]
    fn suppressed_items_do_not_rule_out_choice_or_assault_vest() {
        let c = clues(
            "
        |switch|p2a: Hydrapple|Hydrapple, L100|100/100
        |move|p2a: Hydrapple|Earth Power|p1a: Uxie
        |-fieldstart|move: Magic Room
        |move|p2a: Hydrapple|Recover|p2a: Hydrapple
        |-fieldend|move: Magic Room
        |move|p2a: Hydrapple|Fickle Beam|p1a: Uxie
        ",
        );
        assert!(!c.changed_move && !c.used_status_move);
    }

    #[test]
    fn spikes_free_entry_and_status_moves_downweight_non_boots_and_assault_vest() {
        let c = clues(
            "
        |-sidestart|p2: Bob|move: Spikes
        |switch|p2a: Hydrapple|Hydrapple, L100|100/100
        |move|p2a: Hydrapple|Recover|p2a: Hydrapple
        |upkeep
        ",
        );
        assert!(c.free_grounded_entry && c.used_status_move);
        let id = DEX.species_by_name("Hydrapple").unwrap();
        let proof = Evidence {
            species: id,
            ..Evidence::default()
        };
        let mut s = PokemonSet::new(id);
        s.item = Some(i::ASSAULT_VEST);
        assert!(c.weight(&proof, &s) < 0.001);
        s.item = Some(i::LEFTOVERS);
        assert!(c.weight(&proof, &s) < 0.05);
        s.item = Some(i::HEAVY_DUTY_BOOTS);
        assert_eq!(c.weight(&proof, &s), 1.);
    }
}
