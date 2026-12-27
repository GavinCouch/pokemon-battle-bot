//! Empirical pair evidence from other games. An unseen legal move keeps
//! positive support, including when we have no relevant examples at all.
use super::{Input, MOVES, SPECIES, SafeTensors, read};
use std::{collections::BTreeMap, error::Error};

#[derive(Default)]
pub(super) struct Pairs(BTreeMap<(usize, usize), Vec<(usize, f32)>>);

impl Pairs {
    pub(super) fn load(file: &SafeTensors<'_>) -> Result<Self, Box<dyn Error>> {
        let table = file.tensor("move_pairs")?;
        let &[n, 4] = table.shape() else {
            return Err("Expected sparse move pairs".into());
        };
        if !(1..=1_000_000).contains(&n) {
            return Err("Unexpected number of move pairs".into());
        }
        Self::parse(&read(file, "move_pairs", &[n, 4])?)
    }
    fn parse(data: &[f32]) -> Result<Self, Box<dyn Error>> {
        let mut matrix = Self::default();
        let mut last = (0, 0, 0);
        if data.is_empty() || !data.len().is_multiple_of(4) {
            return Err("Invalid pair table".into());
        }
        for &[s, a, b, d] in data.as_chunks::<4>().0 {
            let key = (s as usize, a as usize, b as usize);
            if [s, a, b].iter().any(|v| !v.is_finite() || v.fract() != 0.)
                || !d.is_finite()
                || d.abs() > 4f32.ln()
                || !(1..SPECIES).contains(&key.0)
                || !(1..MOVES).contains(&key.1)
                || !(1..MOVES).contains(&key.2)
                || a == b
                || key <= last
            {
                return Err("Invalid or repeated move pair".into());
            }
            matrix.0.entry((key.0, key.1)).or_default().push((key.2, d));
            last = key;
        }
        Ok(matrix)
    }
    pub(super) fn apply(&self, x: &Input, raw: &mut [f32; MOVES]) {
        let mut slots = [0usize; 4];
        let mut count = 0;
        for &token in &x[1..5] {
            let id = token as usize;
            if id != 0 && !slots.contains(&id) {
                slots[count] = id;
                count += 1;
            }
        }
        if !(1..4).contains(&count) {
            return;
        }
        let active = x[0] as usize;
        let shown = &mut slots[..count];
        shown.sort_unstable();
        let mut shift = [0.; MOVES];
        let mut found = false;
        for &a in shown.iter() {
            if let Some(rows) = self.0.get(&(active, a)) {
                for &(m, change) in rows {
                    if !shown.contains(&m) {
                        shift[m] += change;
                        found |= change != 0.;
                    }
                }
            }
        }
        if !found {
            return;
        }
        // Normalize across the unseen subset. This keeps the total probability
        // of seeing a new move exactly as before up to floating point error.
        let unseen = |i: &usize| !shown.contains(i);
        let max = (0..MOVES)
            .filter(unseen)
            .map(|i| raw[i])
            .fold(f32::NEG_INFINITY, f32::max);
        let (mut before, mut after) = (0f64, 0f64);
        for i in (0..MOVES).filter(unseen) {
            shift[i] /= count as f32;
            let z = f64::from(raw[i]) - f64::from(max);
            before += z.exp();
            after += (z + f64::from(shift[i])).exp();
        }
        let norm = (before / after).ln() as f32;
        for i in (0..MOVES).filter(unseen) {
            raw[i] += shift[i] + norm;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::expert::WIDTH;
    #[test]
    fn changes_only_the_distribution_among_unrevealed_moves() {
        let pairs = Pairs::parse(&[7., 1., 2., 0.5, 7., 1., 3., -0.7, 7., 3., 2., 0.1]).unwrap();
        let mut x = [0.; WIDTH];
        let mut base = [-9.; MOVES];
        base[1] = 8.;
        base[2] = 4.;
        base[3] = 4.;
        x[..3].copy_from_slice(&[7., 1., 0.]);
        let mut raw = base;
        pairs.apply(&x, &mut raw);
        assert!(raw[2] > raw[3]);
        assert_eq!(raw[1], base[1]);
        let mass = |v: &[f32; MOVES]| {
            v.iter()
                .enumerate()
                .filter(|(i, _)| *i != 1)
                .map(|(_, v)| f64::from(*v).exp())
                .sum::<f64>()
        };
        assert!((mass(&raw) / mass(&base) - 1.).abs() < 1e-6);
        x[2] = 1.;
        let mut r = base;
        pairs.apply(&x, &mut r);
        assert_eq!(raw, r);
        x[2] = 3.;
        let mut r = base;
        pairs.apply(&x, &mut r);
        assert_eq!(r[3], base[3]);
        x.swap(1, 2);
        let mut swapped = base;
        pairs.apply(&x, &mut swapped);
        assert_eq!(swapped, r);
        for tokens in [
            [7., 0., 0., 0., 0.],
            [8., 1., 0., 0., 0.],
            [7., 1., 2., 3., 4.],
        ] {
            let mut r = base;
            x[..5].copy_from_slice(&tokens);
            pairs.apply(&x, &mut r);
            assert_eq!(base, r);
        }
    }
    #[test]
    fn refuses_bad_tokens_and_duplicates() {
        for row in [
            [0., 1., 2., 0.],
            [7., 0., 1., 0.],
            [7., 1., 0., 0.],
            [7., 1., 1., 0.],
            [7., 1., 2., 2.],
            [7., 1., 2., f32::NAN],
            [1.5, 1., 2., 0.],
            [7., 1., 1024., 0.],
        ] {
            assert!(Pairs::parse(&row).is_err());
        }
        assert!(Pairs::parse(&[7., 1., 2., 0., 7., 1., 2., 0.]).is_err());
    }
}
