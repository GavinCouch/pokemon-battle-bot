//! Condition teammate draws on the same species, type and weakness limits
//! used by the pinned Gen 9 singles generator. The pair factors still
//! estimate a conditional distribution, not the generator's internal order.
use crate::priors::{Evidence, priors};
use pikapro::data::{
    Effectiveness, SpeciesId, Type,
    gen9::{DEX, items, species as s},
};
use std::sync::OnceLock;

// One bit per type, weakness and double weakness. Additional bits describe
// team-level restrictions. Each category has its own saturation threshold.
const TYPES: u64 = (1 << 18) - 1;
const WEAK: u64 = TYPES << 18;
const DOUBLE: u64 = TYPES << 36;
const FREEZE_DRY: u64 = 1 << 54;
const MAX_LEVEL: u64 = 1 << 55;
const CLERIC: u64 = 1 << 56;
const FIREFLY: u64 = 1 << 57;
const WEB: u64 = 1 << 58;
const SCREENS: u64 = 1 << 59;
const SUN: u64 = 1 << 60;
const TOXICROAK: u64 = 1 << 61;
const UNIQUE: u64 = DOUBLE | MAX_LEVEL | CLERIC | FIREFLY | WEB | SCREENS;

fn traits(id: SpeciesId) -> u64 {
    let typing = DEX.species(id).types;
    // Showdown's getEffectiveness treats immunities separately. A Ghost
    // type does not subtract from a Normal secondary type's Fighting weakness.
    let exponent = |attack: Type| {
        let single = |t| match attack.against(t) {
            Effectiveness::Immune => 0,
            Effectiveness::Exp(v) => v,
        };
        single(typing.primary) + typing.secondary.map_or(0, single)
    };
    let mut flags = 0;
    for t in Type::ALL {
        let bit = 1 << (t as usize);
        if typing.contains(t) {
            flags |= bit;
        }
        if exponent(t) >= 1 {
            flags |= bit << 18;
        }
        if exponent(t) >= 2 {
            flags |= bit << 36;
        }
    }
    if exponent(Type::Ice) > 0 || typing.contains(Type::Water) && exponent(Type::Ice) > -2 {
        flags |= FREEZE_DRY;
    }
    if priors().entries[id.index()]
        .as_ref()
        .is_some_and(|entry| entry.sets.iter().all(|(set, _)| set.level == 100))
    {
        flags |= MAX_LEVEL;
    }
    flags
        | match id {
            s::BLISSEY | s::CHANSEY => CLERIC,
            s::ILLUMISE | s::VOLBEAT => FIREFLY,
            s::ARIADOS
            | s::SMEARGLE
            | s::MASQUERAIN
            | s::KRICKETUNE
            | s::LEAVANNY
            | s::GALVANTULA
            | s::VIKAVOLT
            | s::RIBOMBEE
            | s::ARAQUANID
            | s::SPIDOPS => WEB,
            s::MEOWSTIC | s::GRIMMSNARL | s::NINETALES_ALOLA | s::ABOMASNOW => SCREENS,
            s::NINETALES | s::TORKOAL | s::GROUDON | s::KORAIDON => SUN,
            s::TOXICROAK => TOXICROAK,
            _ => 0,
        }
}

// Two battle-only forms are stored in generated sets under their base
// name. Condition the type constraints on the form used for team building.
fn effective_form(id: SpeciesId, item: Option<pikapro::data::ItemId>) -> SpeciesId {
    match (id, item) {
        (s::ZACIAN, Some(items::RUSTED_SWORD)) => s::ZACIAN_CROWNED,
        (s::ZAMAZENTA, Some(items::RUSTED_SHIELD)) => s::ZAMAZENTA_CROWNED,
        _ => id,
    }
}

struct Pool {
    ids: Vec<SpeciesId>,
    proof: Vec<Evidence>,
    flags: Vec<u64>,
    weights: Vec<f32>,
    partners: Vec<Vec<f32>>,
}

fn pool() -> &'static Pool {
    static TABLE: OnceLock<Pool> = OnceLock::new();
    TABLE.get_or_init(|| {
        let db = priors();
        let mut weights = vec![];
        let mut ids = vec![];
        let mut bases = vec![];
        let mut proof = vec![Evidence::default(); DEX.species.len()];
        for (col, &id) in db.ids.iter().enumerate() {
            let e = db.entries[id.index()].as_ref().unwrap();
            let total = e.sets.iter().map(|(_, n)| *n).sum::<u32>() as f32;
            for (set, n) in &e.sets {
                let form = effective_form(id, set.item);
                if proof[form.index()].level != 0 {
                    continue;
                }
                let count = e
                    .sets
                    .iter()
                    .filter(|(v, _)| effective_form(id, v.item) == form)
                    .map(|(v, q)| {
                        assert_eq!(v.level, set.level);
                        *q
                    })
                    .sum::<u32>();
                assert!(count >= *n);
                weights.push(e.frequency * count as f32 / total);
                proof[form.index()] = Evidence {
                    species: id,
                    level: set.level,
                    ..Default::default()
                };
                ids.push(form);
                bases.push((col, e.frequency));
            }
        }
        let partners = db
            .entries
            .iter()
            .enumerate()
            .map(|(n, record)| {
                let Some(entry) = record else {
                    return vec![];
                };
                let number = DEX.species[n].num;
                ids.iter()
                    .enumerate()
                    .map(|(j, id)| {
                        if DEX.species(*id).num == number {
                            return 0.;
                        }
                        let (col, marginal) = bases[j];
                        (0.2 + 0.96 * (entry.partners[col] / marginal)).min(3.)
                    })
                    .collect()
            })
            .collect();
        Pool {
            flags: ids.iter().copied().map(traits).collect(),
            ids,
            proof,
            weights,
            partners,
        }
    })
}

#[derive(Clone)]
pub struct Roster {
    counts: [u64; 4],
    weights: Vec<f32>,
}

impl Roster {
    pub fn empty() -> Self {
        Self {
            counts: [0; 4],
            weights: pool().weights.clone(),
        }
    }

    pub fn add(&mut self, id: SpeciesId) {
        let db = priors();
        let table = pool();
        let form = id;
        let id = if db.entries[id.index()].is_some() {
            id
        } else {
            DEX.species(id).base_species
        };
        let flags = traits(if table.proof[form.index()].level != 0 {
            form
        } else {
            id
        });
        for i in (1..4).rev() {
            self.counts[i] |= self.counts[i - 1] & flags;
        }
        self.counts[0] |= flags;
        let factors = &table.partners[id.index()];
        if factors.is_empty() {
            // Temporary forms can be absent from the generator.
            for (x, &other) in self.weights.iter_mut().zip(&table.ids) {
                if DEX.species(other).num == DEX.species(id).num {
                    *x = 0.;
                }
            }
        } else {
            for (x, factor) in self.weights.iter_mut().zip(factors) {
                *x *= factor;
            }
        }
    }

    fn saturated(&self) -> u64 {
        let [one, two, three, four] = self.counts;
        let conflict = if one & SUN != 0 {
            TOXICROAK
        } else if one & TOXICROAK != 0 {
            SUN
        } else {
            0
        };
        (one & UNIQUE) | (two & TYPES) | (three & WEAK) | (four & FREEZE_DRY) | conflict
    }

    pub fn distribution(&self, constrain: bool) -> impl Iterator<Item = (SpeciesId, f32)> + '_ {
        let blocked = if constrain { self.saturated() } else { 0 };
        pool()
            .ids
            .iter()
            .copied()
            .zip(self.weights.iter().copied())
            .zip(&pool().flags)
            .filter_map(move |((id, weight), &flags)| {
                (weight > 0. && flags & blocked == 0).then_some((id, weight))
            })
    }

    pub fn proof(&self, id: SpeciesId) -> Evidence {
        pool().proof[id.index()]
    }

    pub fn sample(&self, quantile: f32) -> Option<SpeciesId> {
        let sum: f32 = self.distribution(true).map(|(_, w)| w).sum();
        let mut draw = quantile * sum;
        let mut last = None;
        for (id, weight) in self.distribution(true) {
            draw -= weight;
            if draw <= 0. {
                return Some(id);
            }
            last = Some(id);
        }
        last
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn permits(team: &[SpeciesId], next: SpeciesId) -> bool {
        let mut roster = Roster::empty();
        for &id in team {
            roster.add(id);
        }
        roster.distribution(true).any(|(id, _)| id == next)
    }

    #[test]
    fn enforce_type_weakness_and_compatibility_limits() {
        assert!(permits(&[s::CHARIZARD], s::BLAZIKEN));
        assert!(!permits(&[s::CHARIZARD, s::BLAZIKEN], s::TORKOAL));
        assert!(!permits(&[s::CHARIZARD], s::VOLCARONA));
        assert!(!permits(&[s::RIBOMBEE], s::GALVANTULA));
        assert!(!permits(&[s::NINETALES], s::TOXICROAK));
        assert!(!permits(&[s::TOXICROAK], s::GROUDON));
        assert!(!permits(&[s::NINETALES], s::NINETALES_ALOLA));
        assert!(permits(&[s::TOXICROAK], s::DRAGONITE));
    }

    #[test]
    fn crowned_forms_use_their_teambuilding_type_and_preserve_the_item() {
        // A real generated roster. The uncrowned form would introduce
        // a fourth Psychic weakness once Alolan Muk joins.
        let others = [
            s::VENUSAUR,
            s::AVALUGG_HISUI,
            s::ENAMORUS_THERIAN,
            s::GREAT_TUSK,
            s::MUK_ALOLA,
        ];
        assert!(permits(&others, s::ZAMAZENTA_CROWNED));
        assert!(!permits(&others, s::ZAMAZENTA));
        let r = Roster::empty();
        for &id in &pool().ids {
            let known = r.proof(id);
            assert_ne!(known.level, 0);
            assert!(known.mode().is_some());
            assert!(
                known
                    .candidates()
                    .all(|(p, _)| effective_form(p.species, p.item) == id)
            );
        }
    }

    #[test]
    fn complete_rosters_never_exhaust_the_pool() {
        for n in 0..80 {
            let mut r = Roster::empty();
            let mut ids = vec![];
            for j in 0..6 {
                let fraction = ((n * 43 + j * 19) % 80) as f32 / 79.;
                let id = r.sample(fraction).unwrap();
                assert!(!ids.contains(&DEX.species(id).num));
                ids.push(DEX.species(id).num);
                r.add(id);
            }
        }
    }
}
