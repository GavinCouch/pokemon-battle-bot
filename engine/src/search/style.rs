//! A per-battle Bayesian style estimate. No opponent identifier, hidden
//! move or command is available to this model. Every request rebuilds its
//! estimate from the prefix available to the selected seat.
use super::{Battle, Evaluation, N, Scorer, SideId, ViewCtx, choices, indices};
use pikapro::data::{MoveCategory, gen9::DEX};

const BASE: [f32; 3] = [0.60, 0.18, 0.22]; // attacks, utility, voluntary switches

#[derive(Clone, Copy, Default, Debug)]
pub(super) struct Profile {
    counts: [[f32; 3]; 2],
    seen: u32,
    repeat: f32,
    attempts: f32,
    last: Option<pikapro::data::MoveId>,
}

fn health(s: &str) -> Option<bool> {
    let hp = s.split_whitespace().next()?;
    if hp == "0" {
        return Some(true);
    }
    let (n, d) = hp.split_once('/')?;
    let d: f32 = d.parse().ok()?;
    Some(d > 0. && n.parse::<f32>().ok()? <= 0.38 * d)
}

impl Profile {
    pub(super) fn read(history: &[String], foe: SideId) -> Self {
        let id = if foe == SideId::P2 { "p2a:" } else { "p1a:" };
        let mut profile = Self::default();
        let mut open = false;
        let mut low = false;
        let mut at_start = false;
        for line in history {
            let mut f = line.split('|').skip(1);
            let kind = f.next().unwrap_or_default();
            match kind {
                "turn" => {
                    at_start = low;
                    open = true;
                    continue;
                }
                "upkeep" => {
                    open = false;
                    continue;
                }
                _ => (),
            }
            let who = f.next().unwrap_or_default();
            let arg = f.next().unwrap_or_default();
            if !who.starts_with(id) {
                continue;
            }
            let k = match kind {
                "-damage" | "-heal" | "-sethp" => {
                    low = health(arg).unwrap_or(low);
                    continue;
                }
                "switch" | "drag" | "replace" => {
                    low = f.next().and_then(health).unwrap_or(false);
                    profile.last = None;
                    let choice = open && kind == "switch" && !line.contains("[from]");
                    open = false;
                    if !choice {
                        continue;
                    }
                    2
                }
                "faint" | "cant" => {
                    open = false;
                    profile.last = None;
                    continue;
                }
                "-enditem" | "-activate"
                    if [
                        "Eject Button",
                        "Eject Pack",
                        "Emergency Exit",
                        "Wimp Out",
                        "Red Card",
                    ]
                    .iter()
                    .any(|s| arg.ends_with(s)) =>
                {
                    open = false;
                    continue;
                }
                "move" if open => {
                    open = false;
                    let Some(m) = DEX.move_by_name(arg).filter(|_| !line.contains("[from]")) else {
                        continue;
                    };
                    if profile.last.is_some() {
                        profile.attempts += 1.;
                        profile.repeat += f32::from(profile.last == Some(m));
                    }
                    profile.last = Some(m);
                    usize::from(DEX.move_(m).category == MoveCategory::Status)
                }
                _ => continue,
            };
            for row in &mut profile.counts {
                for count in row {
                    *count *= 0.965;
                }
            }
            profile.counts[usize::from(at_start)][k] += 1.;
            profile.seen += 1;
        }
        profile
    }

    fn correction(self, low: bool, class: usize, repeat: bool) -> f32 {
        let k = usize::from(low);
        let counts: [f32; 3] =
            std::array::from_fn(|i| self.counts[k][i] + 0.55 * self.counts[1 - k][i]);
        let rate = (counts[class] + 9. * BASE[class]) / (counts.iter().sum::<f32>() + 9.);
        let mut gain = (rate / BASE[class]).ln();
        if repeat {
            let likelihood = (self.repeat + 3.) / (self.attempts + 6.);
            gain += (2. * likelihood).ln();
        }
        (1.45 * gain).clamp(-1.4, 1.4)
    }
}

pub(super) struct Adaptive<'a> {
    pub(super) inner: &'a dyn Scorer,
    pub(super) style: Profile,
}

impl Scorer for Adaptive<'_> {
    fn evaluate(&self, b: &Battle, root: Option<&ViewCtx<'_>>) -> Evaluation {
        let mut e = self.inner.evaluate(b, root);
        if root.is_none() || self.style.seen < 3 || b.request(SideId::P2) != pikapro::Request::Move
        {
            return e;
        }
        let foe = &b.state().sides[1].team[0];
        let low = foe.hp as f32 <= 0.38 * foe.max_hp() as f32;
        for a in indices(choices(b)[1]) {
            let (class, repeat) = if a < 8 {
                let Some(m) = foe.moves.get(a / 2) else {
                    continue;
                };
                (
                    usize::from(DEX.move_(m.id).category == MoveCategory::Status),
                    self.style.last == Some(m.id),
                )
            } else if a < N - 1 {
                (2, false)
            } else {
                continue;
            };
            e.logits[1][a] += self.style.correction(low, class, repeat);
        }
        e
    }

    fn behavior_weight(&self) -> f32 {
        let n = self.style.seen as f32;
        if n < 3. { 0. } else { 0.55 * n / (n + 7.) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn read(s: &str) -> Profile {
        Profile::read(&s.lines().map(String::from).collect::<Vec<_>>(), SideId::P2)
    }

    #[test]
    fn only_count_voluntary_choices_and_ignore_forced_replacements() {
        let p = read(
            "|switch|p2a: A|A|100/100
|turn|1
|move|p2a: A|U-turn|p1a: B
|switch|p2a: C|C|20/100
|turn|2
|switch|p2a: D|D|100/100
|turn|3
|faint|p2a: D
|switch|p2a: E|E|100/100
|turn|4
|drag|p2a: F|F|70/100
|turn|5
|-enditem|p2a: F|Eject Button
|switch|p2a: Z|Z|31/100
|turn|6
|move|p2a: Z|Roost|p2a: Z
|move|p1a: B|Earthquake|p2a: Z",
        );
        assert_eq!(p.seen, 3);
        assert!(p.counts[1][2] > 0.9 && p.counts[1][1] > 0.9);
        assert_eq!(p.counts[0][1], 0.);
        assert_eq!(p.attempts, 0.);
    }

    #[test]
    fn repeated_attacks_raise_their_prior_and_unseen_actions_retain_support() {
        let p = read(&"|turn|1\n|move|p2a: A|Shadow Ball|p1a: X\n".repeat(20));
        assert!(p.correction(false, 0, true) > p.correction(false, 0, false));
        assert!(p.correction(false, 2, false) < 0.);
        assert!(p.correction(false, 2, false) >= -1.4);
        assert_eq!(read("").correction(false, 0, false), 0.);
    }
}
