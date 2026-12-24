//! Copies the files of one board, and keeps them.
//!
//! Files are only ever added. One that nothing refers to any more may still
//! be wanted: someone can undo, or go back to an earlier version. It stays
//! until a person asks to tidy up, or to delete the whole copy.

use std::{
    collections::{BTreeSet, HashMap},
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
    budget::{Budget, Share},
    protocol::Message,
    queue::{Failed, Left, Queue},
    room::{AssetError, Room},
};

/// The same limit as in the browser.
pub const MAX_FILE: u64 = 100 * 1024 * 1024;
const AT_ONCE: usize = 3;
/// How long to wait before looking again at files that could not be read.
const LOOK_AGAIN: Duration = Duration::from_secs(5 * 60);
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
    /// Here, but no longer on the board, nor in its history.
    pub unused: usize,
    pub unused_bytes: u64,
    pub left: Left,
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

impl Copier {
    /// Runs until it is dropped.
    pub async fn run(mut self) {
        let mut have = loop {
            match existing(&self.store).await {
                Ok(have) => break have,
                Err(error) => {
                    self.report
                        .send_modify(|files| files.left.error = Some(error));
                    sleep(LOOK_AGAIN).await;
                }
            }
        };
        let mut share = self.budget.count(have.values().sum());
        let mut queue = Queue::default();
        let mut more_room = self.budget.subscribe();
        loop {
            let wanted = self.wanted.borrow_and_update().clone();
            let mut missing = wanted.clone();
            missing.retain(|hash| !have.contains_key(hash));
            queue.keep_to(&missing);
            // Here and not where it wakes up, as several things can change at once.
            if self.joined.has_changed().unwrap_or(false) {
                queue.someone_came();
            }
            if more_room.has_changed().unwrap_or(false) {
                queue.more_room();
            }
            self.joined.mark_unchanged();
            more_room.mark_unchanged();
            self.publish(&have, &wanted, queue.left(&missing));

            let has_met_someone = *self.joined.borrow() > 0;
            if has_met_someone {
                let mut waiting = queue.next(&missing).into_iter();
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
                            missing.remove(&hash);
                        }
                        Err(why) => {
                            if why == Failed::Unavailable {
                                // Members have it saved, but only offer what they loaded.
                                let _ = self.room.send(None, &Message::asset_wanted(hash));
                            }
                            queue.failed(hash, why);
                        }
                    }
                    self.publish(&have, &wanted, queue.left(&missing));
                }
            }

            let wait = queue.wait(&missing).filter(|_| has_met_someone);
            // A copy that fails gives back its space, which is no reason to hurry.
            let refused = queue.left(&missing).refused.is_some();
            tokio::select! {
                changed = self.wanted.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                _ = self.joined.changed() => {}
                _ = more_room.changed(), if refused => {}
                Some(Tidy) = self.tidy.recv() => {
                    self.let_go(&mut have, &mut share).await;
                }
                () = sleep(wait.unwrap_or_default()), if wait.is_some() => {}
            }
        }
    }

    fn publish(&self, have: &HashMap<Hash, u64>, wanted: &BTreeSet<Hash>, left: Left) {
        let unused = have.iter().filter(|(hash, _)| !wanted.contains(*hash));
        let unused: Vec<u64> = unused.map(|(_, bytes)| *bytes).collect();
        self.report.send_replace(Files {
            count: have.len(),
            bytes: have.values().sum(),
            unused: unused.len(),
            unused_bytes: unused.iter().sum(),
            left,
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
