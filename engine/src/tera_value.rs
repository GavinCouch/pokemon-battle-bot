//! Input shared by the offline paired collector and the local player.
//! The move itself is held fixed. No hidden state or opponent labels enter.
use crate::features::{GLOBAL, ROW, WIDTH};

pub const DIM: usize = GLOBAL + 2 * ROW;

pub fn encode(board: &[f32; WIDTH], ordinary: usize) -> [f32; DIM] {
    assert!(ordinary < 8 && ordinary.is_multiple_of(2));
    let mut row = [0.; DIM];
    row[..GLOBAL].copy_from_slice(&board[..GLOBAL]);
    // Ignore unembedded categorical IDs and the training-only action class.
    row[128..136].fill(0.);
    let start = GLOBAL + ROW * ordinary;
    row[GLOBAL..].copy_from_slice(&board[start..start + 2 * ROW]);
    for k in [GLOBAL, GLOBAL + ROW] {
        row[k + 94..k + 96].fill(0.);
    }
    row
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_two_versions_of_the_same_move_are_inputs() {
        let mut x = [0.; WIDTH];
        x[17] = 0.125;
        x[GLOBAL + ROW * 2 + 3] = 0.75;
        x[GLOBAL + ROW * 3 + 3] = 0.5;
        let first = encode(&x, 2);
        x[128..136].fill(400.);
        for i in 0..14 {
            x[GLOBAL + ROW * i + 94..GLOBAL + ROW * i + 96].fill(175.);
            if i != 2 && i != 3 {
                x[GLOBAL + ROW * i] = 10.;
            }
        }
        assert_eq!(first, encode(&x, 2));
        assert_eq!(first[17], 0.125);
        assert_eq!(first[GLOBAL + 3], 0.75);
        assert_eq!(first[GLOBAL + ROW + 3], 0.5);
    }
}
