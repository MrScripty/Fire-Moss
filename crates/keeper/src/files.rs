//! Copies the files of one board, and keeps them.
//!
//! Files are only ever added. One that nothing refers to any more may still
//! be wanted: someone can undo, or go back to an earlier version. It stays
//! until a person asks to tidy up, or to delete the whole copy.

use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
    sync::Arc,
    time::Duration,
};

use iroh_blobs::{
    Hash,
    api::{Store, blobs::BlobStatus},
    store::{
        GcConfig,
        fs::{
            FsStore,
            options::{CrashConsistency, Options},
        },
    },
};
use n0_future::StreamExt;
use tokio::{
    sync::{mpsc, watch},
    task::JoinSet,
    time::sleep,
};

use crate::{
    budget::{Budget, Refused, Share},
    protocol::Message,
    room::{AssetError, Room},
};

/// The same limit as in the browser.
pub const MAX_FILE: u64 = 100 * 1024 * 1024;
const AT_ONCE: usize = 3;
/// Long enough for members to offer a file after they were asked.
const FIRST_RETRY: Duration = Duration::from_secs(3);
const LAST_RETRY: Duration = Duration::from_secs(5 * 60);
/// How often unfinished downloads and files that were let go are removed.
const SWEEP: Duration = Duration::from_secs(5 * 60);

/// Opens the place where a board's files are, or creates it.
pub async fn open(folder: &Path) -> Result<Store, String> {
    let mut options = Options::new(folder);
    options.crash_consistency = CrashConsistency::PowerLoss;
    // Removes only what has no tag. Every finished file has one.
    options.gc = Some(GcConfig {
        interval: SWEEP,
        add_protected: None,
    });
    let store = FsStore::load_with_opts(folder.join("blobs.db"), options).await;
    store.map(Store::from).map_err(|err| format!("{err:#}"))
}

/// How far copying is.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Files {
    pub count: usize,
    pub bytes: u64,
    /// On the board but not here yet.
    pub missing: usize,
    /// On the board, but beyond what the app allows.
    pub too_large: usize,
    /// Here, but no longer on the board.
    pub unused: usize,
    pub unused_bytes: u64,
    pub refused: Option<Refusal>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    Limit,
    Disk,
}

impl From<Refused> for Refusal {
    fn from(refused: Refused) -> Self {
        match refused {
            Refused::Limit => Self::Limit,
            Refused::Disk => Self::Disk,
        }
    }
}

/// Asks to let go of the files that are no longer on the board.
pub struct Tidy;

pub struct Copier {
    pub room: Arc<Room>,
    pub store: Store,
    pub budget: Arc<Budget>,
    /// What the board refers to.
    pub wanted: watch::Receiver<BTreeSet<Hash>>,
    /// Counts up whenever someone joins.
    pub joined: watch::Receiver<u64>,
    pub tidy: mpsc::Receiver<Tidy>,
    pub report: watch::Sender<Files>,
}

enum Failed {
    Unavailable,
    TooLarge,
    Refused(Refused),
    Store(String),
}

impl Copier {
    /// Runs until it is dropped.
    pub async fn run(mut self) {
        let mut have = loop {
            match existing(&self.store).await {
                Ok(have) => break have,
                Err(error) => {
                    self.report.send_modify(|files| files.error = Some(error));
                    sleep(LAST_RETRY).await;
                }
            }
        };
        let mut share = self.budget.count(have.values().sum());
        let mut too_large = HashSet::new();
        let mut more_room = self.budget.subscribe();
        let mut retry = FIRST_RETRY;
        loop {
            let wanted = self.wanted.borrow_and_update().clone();
            let missing: Vec<Hash> = wanted
                .iter()
                .filter(|hash| !have.contains_key(*hash) && !too_large.contains(*hash))
                .copied()
                .collect();
            more_room.mark_unchanged();
            self.joined.mark_unchanged();
            self.publish(&have, &wanted, missing.len(), &too_large);

            let mut refused = None;
            let mut error = None;
            let mut left = missing.len();
            if *self.joined.borrow() > 0 {
                let mut waiting = missing.into_iter();
                let mut running = JoinSet::new();
                loop {
                    while running.len() < AT_ONCE
                        && let Some(hash) = waiting.next()
                    {
                        let (room, store) = (self.room.clone(), self.store.clone());
                        let budget = self.budget.clone();
                        running
                            .spawn(async move { (hash, copy(&room, &store, &budget, hash).await) });
                    }
                    let Some(done) = running.join_next().await else {
                        break;
                    };
                    let Ok((hash, done)) = done else {
                        continue;
                    };
                    match done {
                        Ok(added) => {
                            have.insert(hash, added.bytes());
                            share.absorb(added);
                            left -= 1;
                            retry = FIRST_RETRY;
                        }
                        Err(Failed::TooLarge) => {
                            too_large.insert(hash);
                            left -= 1;
                        }
                        Err(Failed::Refused(why)) => refused = Some(why.into()),
                        Err(Failed::Store(why)) => error = Some(why),
                        Err(Failed::Unavailable) => {
                            // Members have it saved, but only offer what they loaded.
                            let _ = self.room.send(None, &Message::asset_wanted(hash));
                        }
                    }
                    self.publish(&have, &wanted, left, &too_large);
                }
            }
            self.report.send_if_modified(|files| {
                let changed = files.refused != refused || files.error != error;
                files.refused = refused;
                files.error = error;
                changed
            });

            tokio::select! {
                changed = self.wanted.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                _ = self.joined.changed() => retry = FIRST_RETRY,
                _ = more_room.changed(), if refused.is_some() => {}
                Some(Tidy) = self.tidy.recv() => {
                    self.let_go(&mut have, &mut share).await;
                }
                () = sleep(retry), if left > 0 => retry = LAST_RETRY.min(retry * 2),
            }
        }
    }

    fn publish(
        &self,
        have: &HashMap<Hash, u64>,
        wanted: &BTreeSet<Hash>,
        missing: usize,
        too_large: &HashSet<Hash>,
    ) {
        let unused = have.iter().filter(|(hash, _)| !wanted.contains(*hash));
        let unused: Vec<u64> = unused.map(|(_, bytes)| *bytes).collect();
        self.report.send_modify(|files| {
            files.count = have.len();
            files.bytes = have.values().sum();
            files.missing = missing;
            files.too_large = wanted
                .iter()
                .filter(|hash| too_large.contains(*hash))
                .count();
            files.unused = unused.len();
            files.unused_bytes = unused.iter().sum();
        });
    }

    async fn let_go(&self, have: &mut HashMap<Hash, u64>, share: &mut Share) {
        let wanted = self.wanted.borrow().clone();
        let unused: Vec<Hash> = have
            .keys()
            .filter(|hash| !wanted.contains(*hash))
            .copied()
            .collect();
        for hash in unused {
            // The next sweep removes what has no tag.
            if self.store.tags().delete(hash.to_hex()).await.is_ok() {
                have.remove(&hash);
            }
        }
        share.resize(have.values().sum());
    }
}

/// The files that are here completely.
async fn existing(store: &Store) -> Result<HashMap<Hash, u64>, String> {
    let describe = |err: &dyn std::fmt::Display| format!("{err}");
    let mut tags = store.tags().list().await.map_err(|err| describe(&err))?;
    let mut tagged = Vec::new();
    while let Some(tag) = tags.next().await {
        tagged.push(tag.map_err(|err| describe(&err))?.hash);
    }
    drop(tags);
    let mut have = HashMap::new();
    for hash in tagged {
        match store.blobs().status(hash).await {
            Ok(BlobStatus::Complete { size }) => {
                have.insert(hash, size);
            }
            // Lost to a crash or a disk fault, so it is copied again.
            Ok(_) => {}
            Err(err) => return Err(describe(&err)),
        }
    }
    Ok(have)
}

async fn copy(
    room: &Room,
    store: &Store,
    budget: &Arc<Budget>,
    hash: Hash,
) -> Result<Share, Failed> {
    let failed = |err: AssetError| match err {
        AssetError::TooLarge(_) => Failed::TooLarge,
        AssetError::Store(why) => Failed::Store(why),
        AssetError::Unavailable | AssetError::InvalidHash => Failed::Unavailable,
    };
    let stored = |err: &dyn std::fmt::Display| Failed::Store(format!("{err}"));
    // Verified against the hash, so nobody can claim less than it is.
    let size = room.file_size(hash).await.map_err(failed)?;
    if size > MAX_FILE {
        return Err(Failed::TooLarge);
    }
    let share = budget.reserve(size).map_err(Failed::Refused)?;
    // Keeps the sweep away until the file is complete.
    let unfinished = store.tags().temp_tag(hash).await;
    let unfinished = unfinished.map_err(|err| stored(&err))?;
    room.copy_file(hash, size).await.map_err(failed)?;
    let tagged = store.tags().set(hash.to_hex(), hash).await;
    tagged.map_err(|err| stored(&err))?;
    store.sync_db().await.map_err(|err| stored(&err))?;
    drop(unfinished);
    Ok(share)
}
