//! Decides which files to copy next.
//!
//! The history of a board can list hundreds of files that are not on it any
//! more, and some that nobody has. They must not hold up a new file, nor make
//! members load everything at once that they have saved.

use std::{
    collections::{BTreeSet, HashMap},
    time::Duration,
};

use iroh_blobs::Hash;

use crate::budget::Refused;

/// Members load a file into memory when they are asked for it.
const AT_A_TIME: usize = 30;
const BETWEEN: Duration = Duration::from_secs(1);
/// Long enough for members to offer a file after they were asked.
const FIRST_RETRY: Duration = Duration::from_secs(3);
const LAST_RETRY: Duration = Duration::from_secs(5 * 60);
/// After so many tries, a file is not with anyone who is here.
const TRIES: u32 = 4;

/// Why a file was not copied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failed {
    /// Nobody offers it.
    Unavailable,
    /// Beyond what the app allows, which does not change.
    TooLarge,
    Refused(Refused),
    Store(String),
}

/// How it stands with the files that are not here.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Left {
    /// Those that may still come.
    pub missing: usize,
    /// Those that nobody has who is here.
    pub nowhere: usize,
    pub too_large: usize,
    pub refused: Option<Refused>,
    pub error: Option<String>,
}

struct Tried {
    times: u32,
    last: Failed,
}

/// Remembers how it went with the files that could not be copied.
#[derive(Default)]
pub struct Queue(HashMap<Hash, Tried>);

impl Queue {
    /// Forgets files that are here now, or not wanted any more.
    pub fn keep_to(&mut self, missing: &BTreeSet<Hash>) {
        self.0.retain(|hash, _| missing.contains(hash));
    }

    pub fn failed(&mut self, hash: Hash, why: Failed) {
        let times = self.times(&hash).saturating_add(1);
        self.0.insert(hash, Tried { times, last: why });
    }

    /// Someone came, who may have what nobody had before.
    pub fn someone_came(&mut self) {
        self.0.retain(|_, tried| tried.last == Failed::TooLarge);
    }

    pub fn more_room(&mut self) {
        self.0
            .retain(|_, tried| !matches!(tried.last, Failed::Refused(_)));
    }

    fn times(&self, hash: &Hash) -> u32 {
        self.0.get(hash).map_or(0, |tried| tried.times)
    }

    fn can_come(&self, hash: &Hash) -> bool {
        let tried = self.0.get(hash);
        tried.is_none_or(|tried| tried.last != Failed::TooLarge)
    }

    /// Of those that can come, how often the least tried ones were tried.
    fn round(&self, missing: &BTreeSet<Hash>) -> Option<u32> {
        let can_come = missing.iter().filter(|hash| self.can_come(hash));
        can_come.map(|hash| self.times(hash)).min()
    }

    /// The next few. New ones come first, and others only once all had a turn.
    pub fn next(&self, missing: &BTreeSet<Hash>) -> Vec<Hash> {
        let Some(round) = self.round(missing) else {
            return Vec::new();
        };
        let turn = |hash: &&Hash| self.can_come(hash) && self.times(hash) == round;
        missing
            .iter()
            .filter(turn)
            .take(AT_A_TIME)
            .copied()
            .collect()
    }

    /// How long to wait before that, or `None` when there is nothing to wait for.
    pub fn wait(&self, missing: &BTreeSet<Hash>) -> Option<Duration> {
        Some(match self.round(missing)? {
            0 => BETWEEN,
            round => LAST_RETRY.min(FIRST_RETRY * 2u32.saturating_pow(round - 1).min(1000)),
        })
    }

    pub fn left(&self, missing: &BTreeSet<Hash>) -> Left {
        let mut left = Left::default();
        for hash in missing {
            match self.0.get(hash) {
                Some(Tried {
                    last: Failed::TooLarge,
                    ..
                }) => left.too_large += 1,
                Some(Tried {
                    last: Failed::Unavailable,
                    times: TRIES..,
                }) => left.nowhere += 1,
                Some(Tried { last, .. }) => {
                    left.missing += 1;
                    match last {
                        Failed::Refused(why) => left.refused = Some(*why),
                        Failed::Store(why) => left.error = Some(why.clone()),
                        _ => {}
                    }
                }
                None => left.missing += 1,
            }
        }
        left
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(numbers: std::ops::Range<u32>) -> BTreeSet<Hash> {
        numbers
            .map(|number| Hash::new(number.to_le_bytes()))
            .collect()
    }

    #[test]
    fn many_lost_files_do_not_hold_up_a_new_one() {
        let mut queue = Queue::default();
        let mut missing = files(0..100);
        let mut seen = BTreeSet::new();
        for _ in 0..4 {
            assert_eq!(queue.wait(&missing), Some(BETWEEN));
            for hash in queue.next(&missing) {
                assert!(seen.insert(hash), "all others come first");
                queue.failed(hash, Failed::Unavailable);
            }
        }
        assert_eq!(seen, missing);
        assert_eq!(queue.wait(&missing), Some(FIRST_RETRY));
        let new = Hash::new(b"new");
        missing.insert(new);
        assert_eq!(queue.next(&missing), [new]);
        assert_eq!(queue.wait(&missing), Some(BETWEEN));
    }

    #[test]
    fn gives_up_slowly_until_someone_comes() {
        let mut queue = Queue::default();
        let missing = files(0..1);
        let hash = *missing.first().expect("one");
        let mut waits = Vec::new();
        for _ in 0..12 {
            queue.failed(hash, Failed::Unavailable);
            waits.push(queue.wait(&missing).expect("goes on").as_secs());
        }
        assert_eq!(waits[..4], [3, 6, 12, 24]);
        assert_eq!(waits[11], 300);
        let left = queue.left(&missing);
        assert_eq!((left.missing, left.nowhere), (0, 1));
        queue.someone_came();
        let left = queue.left(&missing);
        assert_eq!((left.missing, left.nowhere), (1, 0));
        assert_eq!(queue.wait(&missing), Some(BETWEEN));
    }

    #[test]
    fn remembers_why_files_are_not_here() {
        let mut queue = Queue::default();
        let missing = files(0..3);
        let [large, refused, broken] = [0, 1, 2].map(|n| *missing.iter().nth(n).expect("three"));
        queue.failed(large, Failed::TooLarge);
        for _ in 0..9 {
            queue.failed(refused, Failed::Refused(Refused::Limit));
        }
        queue.failed(broken, Failed::Store("no".into()));
        let left = Left {
            missing: 2,
            nowhere: 0,
            too_large: 1,
            refused: Some(Refused::Limit),
            error: Some("no".into()),
        };
        assert_eq!(queue.left(&missing), left);
        queue.more_room();
        assert_eq!(queue.next(&missing), [refused]);
        assert_eq!(queue.left(&missing).refused, None);
        // Nobody can bring a smaller one with the same hash.
        queue.someone_came();
        assert_eq!(queue.left(&missing).too_large, 1);
        queue.keep_to(&BTreeSet::from([large]));
        assert_eq!(queue.wait(&BTreeSet::from([large])), None);
    }
}
