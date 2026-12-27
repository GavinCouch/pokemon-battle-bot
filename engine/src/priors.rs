//! Empirical joint priors derived from independent teams. A component is
//! a whole set, never an independent draw per move, item, ability or stat.
use std::{collections::HashMap, sync::OnceLock};

use flate2::read::GzDecoder;
use pikapro::data::{AbilityId, ItemId, MoveId, Nature, SpeciesId, Stats, Type, gen9::DEX};
use pikapro::{Investment, PokemonSet};
use pikapro_rl::encode::MonRef;
use pikapro_view::ItemState;
use serde::Deserialize;

#[derive(Deserialize)]
struct Draw(
    u32,
    u8,
    String,
    String,
    String,
    Vec<String>,
    [u8; 6],
    [u8; 6],
    #[serde(default)] Option<String>,
);

#[derive(Deserialize)]
struct Bucket {
    total: u32,
    sets: Vec<Draw>,
    partners: Vec<u32>,
}
#[derive(Deserialize)]
struct File {
    format: String,
    revision: String,
    size: u32,
    names: Vec<String>,
    species: HashMap<String, Bucket>,
}

#[derive(Debug)]
pub struct Entry {
    pub sets: Vec<(PokemonSet, u32)>,
    pub frequency: f32,
    pub partners: Vec<f32>,
}

#[derive(Debug)]
pub struct Priors {
    pub ids: Vec<SpeciesId>,
    pub entries: Vec<Option<Entry>>,
}

static PRIORS: OnceLock<Priors> = OnceLock::new();
static OU: OnceLock<Priors> = OnceLock::new();

pub const REVISION: &str = "fffbaec21d70695badea6bdf6b6c2d2747c56954";

pub fn priors() -> &'static Priors {
    PRIORS.get_or_init(|| {
        decode(
            "gen9randombattle",
            include_bytes!("../../models/sets.json.gz"),
        )
    })
}

pub fn ou_priors() -> &'static Priors {
    OU.get_or_init(|| decode("gen9ou", include_bytes!("../../models/ou.json.gz")))
}

fn make_set(species: SpeciesId, draw: &Draw) -> PokemonSet {
    let Draw(_, level, ability, item, tera, moves, evs, ivs, nature) = draw;
    let moves: Vec<_> = moves
        .iter()
        .map(|s| DEX.move_by_name(s).expect(s))
        .collect();
    let mut set = PokemonSet::new(species)
        .with_level(*level)
        .with_ability(DEX.ability_by_name(ability).expect(ability))
        .with_tera_type(Type::from_name(tera).expect(tera))
        .with_investment(Investment::Evs {
            evs: Stats(*evs),
            ivs: Stats(*ivs),
        })
        .with_moves(&moves);
    if let Some(name) = nature {
        set.nature = Nature::from_name(name).expect(name);
    }
    if !item.is_empty() {
        set.item = Some(DEX.item_by_name(item).expect(item));
    }
    set
}

#[derive(Deserialize)]
struct UsageFile {
    format: String,
    revision: String,
    month: String,
    species: HashMap<String, UsageBucket>,
}

#[derive(Deserialize)]
struct UsageBucket {
    usage: f32,
    total: u32,
    sets: Vec<Draw>,
}

// The usage table contains aggregate frequencies, not a measured joint
// distribution. Its hypotheses are a fallback for species and clues the
// Battle Factory sample cannot explain. Never use it for Random Battles.
pub(crate) fn ou_usage() -> &'static [Option<Entry>] {
    static USAGE: OnceLock<Vec<Option<Entry>>> = OnceLock::new();
    USAGE.get_or_init(|| {
        let bytes = include_bytes!("../../models/ou-usage.json.gz");
        let file: UsageFile =
            serde_json::from_reader(GzDecoder::new(&bytes[..])).expect("Invalid OU usage sample");
        assert_eq!(file.revision, REVISION);
        assert_eq!(file.format, "gen9ou");
        assert_eq!(file.month, "2026-11");
        let mut entries: Vec<_> = (0..DEX.species.len()).map(|_| None).collect();
        for (name, record) in file.species {
            let id = DEX.species_by_name(&name).expect(&name);
            let mut sets = Vec::new();
            assert_eq!(record.total, record.sets.iter().map(|d| d.0).sum::<u32>());
            for draw in &record.sets {
                assert!(draw.1 == 100 && draw.8.is_some());
                sets.push((make_set(id, draw), draw.0));
            }
            assert!(!sets.is_empty() && entries[id.index()].is_none());
            entries[id.index()] = Some(Entry {
                sets,
                partners: vec![],
                frequency: record.usage,
            });
        }
        entries
    })
}

// A set's presence in a different format is not OU evidence. Use these
// level-100 proposals only for an otherwise empty species bucket. A separate
// pinned Showdown check validates each proposal before it can be enabled.
pub fn reserve() -> &'static [Vec<(PokemonSet, u32)>] {
    static TABLE: OnceLock<Vec<Vec<(PokemonSet, u32)>>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let db = priors();
        let mut rows = vec![Vec::new(); db.entries.len()];
        let flags = include_str!("../ou-reserve.mask")
            .lines()
            .collect::<Vec<_>>();
        assert_eq!(db.ids.len(), flags.len());
        for (&id, mask) in db.ids.iter().zip(flags) {
            let sets = &db.entries[id.index()].as_ref().unwrap().sets;
            assert_eq!(sets.len(), mask.len());
            for ((set, n), bit) in sets.iter().zip(mask.bytes()) {
                if bit == b'1' {
                    rows[id.index()]
                        .push((set.clone().with_level(100).with_nature(Nature::Serious), *n));
                }
            }
        }
        rows
    })
}

// A coverage probe for species with no OU sets at all. The P/S mask
// approves these precise transformations against the pinned OU validator.
// These are hypothetical Speed envelopes, not measured item frequencies.
pub fn fast_reserve() -> &'static [Vec<(PokemonSet, u32)>] {
    static TABLE: OnceLock<Vec<Vec<(PokemonSet, u32)>>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let db = priors();
        let mut rows = vec![Vec::new(); db.entries.len()];
        let flags = include_str!("../ou-fast.mask").lines().collect::<Vec<_>>();
        assert_eq!(db.ids.len(), flags.len());
        for (&id, mask) in db.ids.iter().zip(flags) {
            let sets = &db.entries[id.index()].as_ref().unwrap().sets;
            assert_eq!(sets.len(), mask.len());
            for ((set, n), code) in sets.iter().zip(mask.bytes()) {
                let (nature, evs) = match code {
                    b'0' => continue,
                    b'P' => (Nature::Jolly, [0, 252, 0, 0, 4, 252]),
                    b'S' => (Nature::Timid, [0, 0, 0, 252, 4, 252]),
                    _ => panic!("Invalid alternate spread code"),
                };
                let (_, ivs) = set.investment.effective();
                let alt = set
                    .clone()
                    .with_level(100)
                    .with_nature(nature)
                    .with_item(pikapro::data::gen9::items::CHOICE_SCARF)
                    .with_investment(Investment::Evs {
                        evs: Stats(evs),
                        ivs,
                    });
                rows[id.index()].push((alt, *n));
            }
        }
        rows
    })
}

fn decode(format: &str, buf: &[u8]) -> Priors {
    let file: File = serde_json::from_reader(GzDecoder::new(buf)).expect("Invalid set sample");
    assert_eq!(file.format, format);
    assert_eq!(
        file.revision, REVISION,
        "Rebuild the set sample for this revision"
    );
    let ids: Vec<_> = file
        .names
        .iter()
        .map(|s| DEX.species_by_name(s).expect(s))
        .collect();
    let mut entries: Vec<Option<Entry>> = (0..DEX.species.len()).map(|_| None).collect();
    let mut total = 0;
    for (&species, name) in ids.iter().zip(&file.names) {
        let record = &file.species[name];
        let mut sets = Vec::new();
        let mut sum = 0;
        for draw in &record.sets {
            assert_eq!(draw.8.is_some(), format == "gen9ou");
            sets.push((make_set(species, draw), draw.0));
            sum += draw.0;
        }
        total += sum;
        assert_eq!(sum, record.total);
        assert_eq!(record.partners.len(), ids.len());
        assert_eq!(record.partners.iter().sum::<u32>(), 5 * sum);
        entries[species.index()] = Some(Entry {
            sets,
            frequency: sum as f32 / file.size as f32,
            partners: record
                .partners
                .iter()
                .map(|&x| x as f32 / sum as f32)
                .collect(),
        });
    }
    assert_eq!(total, 6 * file.size);
    Priors { ids, entries }
}

#[derive(Default, Clone, Copy, Debug)]
pub struct Evidence {
    pub ou: bool,
    pub species: SpeciesId,
    pub level: u8,
    pub ability: Option<AbilityId>,
    pub item: Option<ItemId>,
    pub tera: Option<Type>,
    pub moves: [Option<MoveId>; 4],
}

impl Evidence {
    pub fn from_mon(mon: &MonRef<'_>, format: &str) -> Self {
        let ability = mon.base_ability().known();
        let item = match mon.item() {
            ItemState::Known(id) if !mon.active.is_some_and(|a| a.item_received) => Some(id),
            ItemState::Gone { item, .. } => item,
            _ => None,
        };
        Self {
            ou: format == "gen9ou",
            species: mon.species().unwrap_or_default(),
            level: mon.level(),
            ability,
            item,
            tera: mon.public.and_then(|p| p.tera_type),
            moves: mon.moves().map(|m| m.slot.id()),
        }
    }

    pub fn bucket(&self) -> Option<&'static Entry> {
        let db = if self.ou { ou_priors() } else { priors() };
        let base = DEX.species(self.species).base_species;
        let normal = |id: SpeciesId| -> Option<&'static Entry> {
            let exact = db.entries[id.index()].as_ref();
            if !self.ou {
                return exact;
            }
            let Some(original) = exact else {
                return ou_usage()[id.index()].as_ref();
            };
            // Preserve the observed joint draws whenever one fits all
            // public evidence. The extra sample may cover an unusual set.
            let penalty = |b: &Entry| {
                b.sets
                    .iter()
                    .map(|(s, _)| self.penalty(s))
                    .min()
                    .unwrap_or(usize::MAX)
            };
            let best = penalty(original);
            if best > 0
                && let Some(wider) = &ou_usage()[id.index()]
                && penalty(wider) < best
            {
                return Some(wider);
            }
            exact
        };
        normal(self.species)
            .or_else(|| {
                let name = DEX.species(self.species).name.strip_suffix("-Tera")?;
                normal(DEX.species_by_name(name)?)
            })
            .or_else(|| normal(base))
    }

    fn penalty(&self, set: &PokemonSet) -> usize {
        let missing = self
            .moves
            .iter()
            .flatten()
            .filter(|id| !set.moves.contains(id))
            .count();
        64 * usize::from(self.level != 0 && self.level != set.level)
            + 8 * missing
            + 4 * usize::from(self.ability.is_some_and(|a| a != set.ability))
            + 2 * usize::from(self.tera.is_some_and(|t| Some(t) != set.tera_type))
            + usize::from(self.item.is_some() && self.item != set.item)
    }

    // A copied attack or a traded item can contradict the entire sample.
    // In that case relax the fewest clues, retaining all observed moves in
    // the live position. Never silently replace a fact with a prediction.
    pub fn candidates(&self) -> impl Iterator<Item = &'static (PokemonSet, u32)> + '_ {
        self.proposals(false)
    }

    pub(crate) fn proposals(
        &self,
        reserve_enabled: bool,
    ) -> impl Iterator<Item = &'static (PokemonSet, u32)> + '_ {
        let bucket = self.bucket();
        let backup = reserve_enabled && self.ou && self.level == 100 && bucket.is_none();
        let sets = if backup {
            reserve()[self.species.index()].as_slice()
        } else {
            bucket.map_or(&[][..], |e| &e.sets)
        };
        // An out-of-format proposal must fit all revealed facts.
        let best = if backup
            || self.level == 0
                && self.item.is_none()
                && self.ability.is_none()
                && self.tera.is_none()
                && self.moves.iter().all(Option::is_none)
        {
            0
        } else {
            sets.iter()
                .map(|(s, _)| self.penalty(s))
                .min()
                .unwrap_or_default()
        };
        sets.iter().filter(move |(s, _)| self.penalty(s) == best)
    }

    /// Add one missing Speed tier without pooling counts from independent
    /// datasets. A compatible usage draw takes precedence over any fallback.
    /// Spend at most one of eight typical strata before applying history.
    pub(crate) fn speed_proposals(&self, reserve_enabled: bool) -> Vec<(&'static PokemonSet, f32)> {
        let scarf = Some(pikapro::data::gen9::items::CHOICE_SCARF);
        let mut base: Vec<_> = self
            .proposals(reserve_enabled)
            .map(|(set, n)| (set, *n as f32))
            .collect();
        if !self.ou
            || self.level != 100
            || self.item.is_some_and(|item| Some(item) != scarf)
            || base
                .iter()
                .any(|(s, _)| s.item == scarf && self.penalty(s) == 0)
        {
            return base;
        }
        let index = self.species.index();
        let (pool, synthetic) = if let Some(entry) = &ou_usage()[index] {
            (&entry.sets, false)
        } else if reserve_enabled && self.bucket().is_none() {
            (&fast_reserve()[index], true)
        } else {
            return base;
        };
        let matches = |(s, _): &&(PokemonSet, u32)| self.penalty(s) == 0;
        let all = pool
            .iter()
            .filter(matches)
            .map(|(_, n)| *n as f32)
            .sum::<f32>();
        let extras: Vec<_> = pool
            .iter()
            .filter(matches)
            .filter(|(s, _)| s.item == scarf)
            .collect();
        let extra_mass = extras.iter().map(|(_, n)| *n as f32).sum::<f32>();
        if extra_mass == 0. {
            return base;
        }
        // Never let relaxed or contradictory proposals outvote exact facts.
        if base.first().is_some_and(|(s, _)| self.penalty(s) != 0) {
            base.clear();
        }
        let total = base.iter().map(|(_, n)| *n).sum::<f32>();
        let share = if synthetic {
            0.125
        } else {
            (extra_mass / all).min(0.125)
        };
        let scale = if total == 0. {
            1.
        } else {
            total * share / ((1. - share) * extra_mass)
        };
        base.extend(extras.into_iter().map(|(s, n)| (s, *n as f32 * scale)));
        base
    }

    pub fn mode(&self) -> Option<&'static PokemonSet> {
        self.candidates().next().map(|(set, _)| set)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ou_uses_separate_level_100_sets_and_natures() {
        let species = DEX.species_by_name("Kingambit").unwrap();
        let ou = Evidence {
            species,
            ou: true,
            ..Evidence::default()
        };
        let db = ou_priors();
        assert_eq!(db.ids.len(), 55);
        let banned = DEX.move_by_name("terablast").unwrap();
        assert!(
            db.entries
                .iter()
                .flatten()
                .flat_map(|e| &e.sets)
                .all(|(s, _)| !s.moves.contains(&banned))
        );
        assert!(ou.candidates().all(|(s, _)| s.level == 100));
        assert!(ou.candidates().any(|(s, _)| s.nature == Nature::Jolly));
        let random = Evidence { ou: false, ..ou };
        assert!(random.candidates().any(|(s, _)| s.level < 100));
    }

    #[test]
    fn usage_expands_ou_without_replacing_existing_joint_sets() {
        let db = ou_usage();
        let banned = DEX.move_by_name("terablast").unwrap();
        let all: Vec<_> = db.iter().flatten().collect();
        assert_eq!(all.len(), 291);
        assert!(
            all.iter()
                .flat_map(|entry| &entry.sets)
                .all(|(set, n)| *n > 0
                    && set.level == 100
                    && !set.moves.is_empty()
                    && !set.moves.contains(&banned))
        );
        assert!(db[DEX.species_by_name("Roaring Moon").unwrap().index()].is_none());
        let ditto = Evidence {
            species: DEX.species_by_name("Ditto").unwrap(),
            ou: true,
            ..Default::default()
        };
        assert!(
            ditto
                .mode()
                .unwrap()
                .moves
                .contains(&DEX.move_by_name("Transform").unwrap())
        );
        for &id in &ou_priors().ids {
            let proof = Evidence {
                species: id,
                ou: true,
                ..Default::default()
            };
            let entry = ou_priors().entries[id.index()].as_ref().unwrap();
            assert!(std::ptr::eq(proof.bucket().unwrap(), entry));
        }
    }

    #[test]
    fn reserve_only_fills_empty_buckets_with_compatible_sets() {
        let mut e = Evidence {
            species: DEX.species_by_name("Mudsdale").unwrap(),
            ou: true,
            level: 100,
            ..Default::default()
        };
        assert!(e.mode().is_none());
        let (sample, _) = e.proposals(true).next().unwrap();
        assert_eq!(sample.level, 100);
        assert!(sample.moves.len() > 1);
        e.moves[0] = DEX.move_by_name("Splash");
        assert!(e.proposals(true).next().is_none());
        let seen = Evidence {
            species: DEX.species_by_name("Kingambit").unwrap(),
            ou: true,
            level: 100,
            ..Default::default()
        };
        assert!(std::ptr::eq(
            seen.mode().unwrap(),
            &seen.proposals(true).next().unwrap().0
        ));
    }

    #[test]
    fn unsupported_species_have_a_bounded_legal_speed_tail() {
        use pikapro::data::gen9::items::{CHOICE_SCARF, LEFTOVERS};
        let mut proof = Evidence {
            species: DEX.species_by_name("Florges").unwrap(),
            ou: true,
            level: 100,
            ..Default::default()
        };
        assert!(proof.speed_proposals(false).is_empty());
        let variants = proof.speed_proposals(true);
        let total = variants.iter().map(|(_, n)| n).sum::<f32>();
        let fast = variants
            .iter()
            .filter(|(s, _)| s.item == Some(CHOICE_SCARF))
            .map(|(s, n)| {
                assert!(crate::speed::from_set(s).unwrap() > 383);
                *n
            })
            .sum::<f32>();
        assert!((fast / total - 0.125).abs() < 1e-5);
        for item in [LEFTOVERS, CHOICE_SCARF] {
            proof.item = Some(item);
            let exact = proof.speed_proposals(true);
            assert!(!exact.is_empty() && exact.iter().all(|(s, _)| s.item == Some(item)));
        }
        proof.moves[0] = DEX.move_by_name("Splash");
        assert!(proof.speed_proposals(true).is_empty());
        proof.ou = false;
        assert_eq!(
            proof.speed_proposals(true).len(),
            proof.candidates().count()
        );
    }

    #[test]
    fn usage_tails_only_fill_missing_scarf_support() {
        let mut filled = 0;
        for &species in &ou_priors().ids {
            let e = Evidence {
                species,
                ou: true,
                level: 100,
                ..Default::default()
            };
            let old = e.proposals(true).count();
            let variants = e.speed_proposals(true);
            if variants.len() > old {
                let scarf = Some(pikapro::data::gen9::items::CHOICE_SCARF);
                assert!(variants[..old].iter().all(|(s, _)| s.item != scarf));
                assert!(
                    variants[old..]
                        .iter()
                        .all(|(s, _)| s.item == scarf && e.penalty(s) == 0)
                );
                let total = variants.iter().map(|(_, n)| n).sum::<f32>();
                assert!(variants[old..].iter().map(|(_, n)| n).sum::<f32>() / total <= 0.125001);
                filled += 1;
            }
        }
        assert!(filled > 0);
    }

    #[test]
    fn empirical_sets_are_joint_and_conditioned() {
        assert_eq!(priors().ids.len(), 563);
        let mut tested = 0;
        for &species in &priors().ids {
            let mut proof = Evidence {
                species,
                ..Default::default()
            };
            let sets = &proof.bucket().unwrap().sets;
            if sets.len() < 2 {
                continue;
            }
            let example = &sets.last().unwrap().0;
            proof.item = example.item;
            proof.ability = Some(example.ability);
            proof.tera = example.tera_type;
            proof.moves[0] = Some(example.moves[0]);
            let mut n = 0;
            for (set, _) in proof.candidates() {
                assert_eq!(proof.penalty(set), 0);
                n += 1;
            }
            assert!(n > 0);
            tested += 1;
        }
        assert!(tested > 300);
    }
}
