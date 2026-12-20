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
        for Draw(n, level, ability, item, tera, moves, evs, ivs, nature) in &record.sets {
            assert_eq!(nature.is_some(), format == "gen9ou");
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
            sets.push((set, *n));
            sum += n;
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
        db.entries[self.species.index()]
            .as_ref()
            .or_else(|| db.entries[base.index()].as_ref())
            .or_else(|| {
                let name = DEX.species(self.species).name.strip_suffix("-Tera")?;
                let id = DEX.species_by_name(name)?;
                db.entries[id.index()].as_ref()
            })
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
        let sets = self.bucket().map_or(&[][..], |e| &e.sets);
        let best = if self.level == 0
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
