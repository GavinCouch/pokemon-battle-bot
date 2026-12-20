//! Compare a move with and without Terastallization on the same hidden
//! team, against the same reply, starting from the same stream of chance.
use super::{Legal, Node};

#[derive(Copy, Clone, Default)]
pub(super) struct Contrast {
    pub count: u32,
    pub sum: f32,
}
impl Contrast {
    pub fn record(&mut self, first: usize, before: f32, after: f32) {
        self.sum += if first % 2 == 1 {
            before - after
        } else {
            after - before
        };
        self.count += 1;
    }

    // Shrink the difference between two independent means toward their
    // paired estimate. Keep the midpoint and the ordinary search as the
    // anchors. Sparse measurements must never overwhelm the search.
    pub fn correction(self, unpaired: f32, tera: bool) -> f32 {
        if self.count < 2 {
            return 0.;
        }
        let n = self.count as f32;
        let weight = 0.72 * n / (n + 4.);
        let difference = (self.sum / n - unpaired).clamp(-0.45, 0.45);
        (if tera { 0.5 } else { -0.5 }) * difference * weight
    }
}

pub(super) fn partner(mask: Legal, [a, b]: [usize; 2]) -> Option<[usize; 2]> {
    (a < 8 && mask & (1 << (a ^ 1)) != 0).then_some([a ^ 1, b])
}

pub(super) fn adjust(values: &[Contrast; 4], node: &Node, a: usize) -> f32 {
    if a >= 8 || values[a / 2].count < 2 {
        return 0.;
    }
    let no = node.stats[0][a & !1];
    let yes = node.stats[0][a | 1];
    if no.n == 0 || yes.n == 0 {
        return 0.;
    }
    values[a / 2].correction(
        yes.total / yes.n as f32 - no.total / no.n as f32,
        a % 2 == 1,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_change_move_or_opponent_action_or_force_illegal_tera() {
        assert_eq!(partner(0b1100, [2, 11]), Some([3, 11]));
        assert_eq!(partner(0b1100, [3, 11]), Some([2, 11]));
        assert_eq!(partner(0b0100, [2, 11]), None);
        assert_eq!(partner(0xffff, [8, 2]), None);
        assert_eq!(partner(0xffff, [14, 0]), None);
    }

    #[test]
    fn sign_does_not_depend_on_probe_order_and_sparse_evidence_is_ignored() {
        let mut probe = Contrast::default();
        probe.record(0, -0.5, 0.5);
        assert_eq!(probe.correction(-1., true), 0.);
        probe.record(1, 0.5, -0.5);
        assert_eq!(probe.sum, 2.);
        assert!(probe.correction(0., true) > 0.);
        assert_eq!(probe.correction(0., true), -probe.correction(0., false));
        assert_eq!(probe.correction(1., true), 0.);
    }
}
