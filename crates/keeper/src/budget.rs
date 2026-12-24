//! Shares out the disk space that the person allowed.

use std::{
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use tokio::sync::watch;

/// The keeper leaves at least this much of the disk to everything else.
const LEAVE_FREE: u64 = 500 * 1000 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// Beyond the limit that the person set.
    Limit,
    /// The disk itself is nearly full.
    Disk,
}

pub struct Budget {
    /// Any folder on the disk that is used.
    folder: PathBuf,
    state: Mutex<State>,
    /// Counts up whenever there may be more room than before.
    more_room: watch::Sender<u64>,
}

struct State {
    limit: u64,
    used: u64,
}

/// Space that is in use, until this is dropped.
pub struct Share {
    budget: Arc<Budget>,
    bytes: u64,
}

impl Budget {
    pub fn new(folder: PathBuf, limit: u64) -> Arc<Self> {
        Arc::new(Self {
            folder,
            state: Mutex::new(State { limit, used: 0 }),
            more_room: watch::Sender::new(0),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        // The numbers are changed in one step, so they are right in any case.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn used(&self) -> u64 {
        self.lock().used
    }

    pub fn limit(&self) -> u64 {
        self.lock().limit
    }

    /// Never removes anything: with a lower limit, nothing new is taken in.
    pub fn set_limit(&self, limit: u64) {
        self.lock().limit = limit;
        self.more_room.send_modify(|count| *count += 1);
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.more_room.subscribe()
    }

    /// Counts what is on the disk already, however much that is.
    pub fn count(self: &Arc<Self>, bytes: u64) -> Share {
        let mut state = self.lock();
        state.used = state.used.saturating_add(bytes);
        drop(state);
        Share {
            budget: self.clone(),
            bytes,
        }
    }

    /// Makes room for something new, or says why there is none.
    pub fn reserve(self: &Arc<Self>, bytes: u64) -> Result<Share, Refused> {
        // Not knowing is no reason to refuse: writing reports a full disk as well.
        let free = fs4::available_space(&self.folder).unwrap_or(u64::MAX);
        let mut state = self.lock();
        let used = state.used.checked_add(bytes).ok_or(Refused::Limit)?;
        if used > state.limit {
            return Err(Refused::Limit);
        }
        if free < bytes.saturating_add(LEAVE_FREE) {
            return Err(Refused::Disk);
        }
        state.used = used;
        drop(state);
        Ok(Share {
            budget: self.clone(),
            bytes,
        })
    }
}

impl Share {
    pub fn bytes(&self) -> u64 {
        self.bytes
    }

    pub fn resize(&mut self, bytes: u64) {
        let mut state = self.budget.lock();
        state.used = state.used.saturating_sub(self.bytes).saturating_add(bytes);
        drop(state);
        let shrunk = bytes < self.bytes;
        self.bytes = bytes;
        if shrunk {
            self.budget.more_room.send_modify(|count| *count += 1);
        }
    }

    /// Joins two shares, for something that was reserved and is there now.
    pub fn absorb(&mut self, mut other: Share) {
        self.bytes = self.bytes.saturating_add(std::mem::take(&mut other.bytes));
    }
}

impl Drop for Share {
    fn drop(&mut self) {
        if self.bytes > 0 {
            self.resize(0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_within_the_limit() {
        let budget = Budget::new(std::env::temp_dir(), 100);
        let mut kept = budget.count(60);
        assert_eq!(budget.reserve(41).err(), Some(Refused::Limit));
        assert_eq!(budget.reserve(u64::MAX).err(), Some(Refused::Limit));
        let more = budget.reserve(40).expect("there is room");
        assert_eq!(budget.used(), 100);
        kept.absorb(more);
        assert_eq!((kept.bytes(), budget.used()), (100, 100));

        let mut changes = budget.subscribe();
        changes.mark_unchanged();
        kept.resize(10);
        assert!(changes.has_changed().expect("budget is there"));
        drop(kept);
        assert_eq!(budget.used(), 0);
    }

    #[test]
    fn a_lower_limit_removes_nothing() {
        let budget = Budget::new(std::env::temp_dir(), 100);
        let kept = budget.count(80);
        budget.set_limit(50);
        assert_eq!((kept.bytes(), budget.used()), (80, 80));
        assert!(budget.reserve(1).is_err());
        budget.set_limit(200);
        assert!(budget.reserve(1).is_ok());
    }

    #[test]
    fn leaves_room_on_the_disk() {
        let budget = Budget::new(std::env::temp_dir(), u64::MAX);
        assert_eq!(budget.reserve(u64::MAX / 2).err(), Some(Refused::Disk));
    }
}
