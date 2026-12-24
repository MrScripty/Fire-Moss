//! All boards that are kept, and what applies to them together.

use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use tokio::sync::watch;
use tracing::warn;

use crate::{
    board::{self, Board, State, Status, Visits},
    budget::{Budget, Share},
    folder,
    link::{self, Link, LinkError},
    protocol::short_name,
    record::Record,
    room::public_lookup,
    settings::{Settings, secret},
};

/// Each has its own connections, so there is an end to what a computer can do.
const MAX_BOARDS: usize = 64;
/// More open questions than this only come from a website gone wild.
const MAX_ASKS: usize = 5;
/// Answers wait this long, counted in answers, to be picked up.
const MAX_ANSWERS: usize = 20;
/// Less than this would not even hold one large file.
pub const MIN_LIMIT: u64 = 100 * 1000 * 1000;

#[derive(Debug, thiserror::Error)]
pub enum KeeperError {
    #[error(transparent)]
    Link(#[from] LinkError),
    #[error("There is no such board here.")]
    Unknown,
    #[error("This keeper already keeps {MAX_BOARDS} boards, which is the most it can.")]
    TooMany,
    #[error("Stop keeping the board before deleting its copy.")]
    StillKept,
    #[error("Too many questions are open. Answer them on the keeper's own page first.")]
    TooManyAsks,
    #[error("Allow at least 100 MB.")]
    LimitTooSmall,
    #[error("Enter a name.")]
    NoName,
    #[error("Could not save that: {0}")]
    Io(#[from] io::Error),
}

#[derive(Debug, thiserror::Error)]
pub enum OpenError {
    #[error("Another keeper is using {0}.")]
    InUse(PathBuf),
    #[error("Could not use {0}: {1}")]
    Io(PathBuf, io::Error),
}

/// Whether a board was added, or known before.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Added {
    pub id: String,
    pub new: bool,
}

/// One board, for showing it.
#[derive(Debug, Clone)]
pub struct Listed {
    pub id: String,
    pub added_at: u64,
    pub status: Status,
}

/// A website wants a board to be kept, and nobody has agreed yet.
#[derive(Clone)]
pub struct Ask {
    /// For the control page to answer.
    pub id: String,
    /// For the website to hear the answer. Nobody else is told it.
    ticket: String,
    pub origin: String,
    pub title: String,
    link: Link,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Waiting,
    Refused,
    /// The token lets the website add boards from now on. It is told once.
    Agreed {
        token: Option<String>,
    },
}

enum Entry {
    Kept(Board),
    Stopped { record: Box<Record>, share: Share },
}

pub struct Keeper {
    folder: PathBuf,
    settings: Mutex<Settings>,
    name: watch::Sender<String>,
    budget: Arc<Budget>,
    /// Locked across changes, which can take a while, so that they never mix.
    boards: tokio::sync::Mutex<BTreeMap<String, Entry>>,
    asks: Mutex<Vec<Ask>>,
    answers: Mutex<VecDeque<(String, Answer)>>,
    /// Boards that could not be read, for the person to know.
    unreadable: Vec<PathBuf>,
    /// Keeps other keepers away from the folder.
    _lock: File,
}

impl Keeper {
    /// Opens the folder and starts keeping what is in it.
    pub async fn open(folder: &Path) -> Result<Arc<Self>, OpenError> {
        let failed = |err| OpenError::Io(folder.to_owned(), err);
        let lock = lock_folder(folder)?;
        let settings = Settings::load(folder).map_err(failed)?;
        let budget = Budget::new(folder.to_owned(), settings.storage_limit);
        let name = watch::Sender::new(settings.name.clone());
        let boards_folder = folder.join("boards");
        folder::create_private(&boards_folder).map_err(failed)?;

        let mut boards = BTreeMap::new();
        let mut unreadable = Vec::new();
        for entry in fs::read_dir(&boards_folder).map_err(failed)? {
            let path = entry.map_err(failed)?.path();
            let Some(id) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            match Record::load(&path) {
                Ok(record) if record.kept => {
                    let board = Board::start(board::Settings {
                        folder: path.clone(),
                        record,
                        budget: budget.clone(),
                        name: name.subscribe(),
                        visits: Visits::default(),
                        lookup: public_lookup(),
                    });
                    boards.insert(id.to_owned(), Entry::Kept(board));
                }
                Ok(record) => {
                    let share = budget.count(board::size_on_disk(&path));
                    let record = Box::new(record);
                    boards.insert(id.to_owned(), Entry::Stopped { record, share });
                }
                Err(err) => {
                    warn!("could not read {}: {err}", path.display());
                    unreadable.push(path);
                }
            }
        }
        Ok(Arc::new(Self {
            folder: folder.to_owned(),
            settings: Mutex::new(settings),
            name,
            budget,
            boards: tokio::sync::Mutex::new(boards),
            asks: Mutex::default(),
            answers: Mutex::default(),
            unreadable,
            _lock: lock,
        }))
    }

    /// Whether some keeper uses this folder right now.
    pub fn is_running(folder: &Path) -> Result<bool, OpenError> {
        match lock_folder(folder) {
            Ok(_) => Ok(false),
            Err(OpenError::InUse(_)) => Ok(true),
            Err(err) => Err(err),
        }
    }

    fn board_folder(&self, id: &str) -> PathBuf {
        self.folder.join("boards").join(id)
    }

    fn start(&self, id: &str, record: Record) -> Entry {
        Entry::Kept(Board::start(board::Settings {
            folder: self.board_folder(id),
            record,
            budget: self.budget.clone(),
            name: self.name.subscribe(),
            visits: Visits::default(),
            lookup: public_lookup(),
        }))
    }

    /// Keeps a board from now on. `title` is shown until the board has arrived.
    pub async fn add(&self, link: &Link, title: &str) -> Result<Added, KeeperError> {
        let mut boards = self.boards.lock().await;
        let key = &link.invite.key;
        let id = key.room_id();
        let known = boards.iter().find_map(|(known, entry)| {
            let record = match entry {
                Entry::Kept(board) => board.record(),
                Entry::Stopped { record, .. } => Record::clone(record),
            };
            let same = *known == id || record.knows(key);
            same.then(|| (known.clone(), record, matches!(entry, Entry::Kept(_))))
        });
        if let Some((id, mut record, kept)) = known {
            if !kept {
                record.update(link);
                record.save(&self.board_folder(&id))?;
                let entry = self.start(&id, record);
                boards.insert(id.clone(), entry);
            } else if record.update(link)
                && let Some(Entry::Kept(board)) = boards.remove(&id)
            {
                // Joins again as what the link makes us.
                let mut record = board.stop().await;
                record.update(link);
                let saved = record.save(&self.board_folder(&id));
                let entry = self.start(&id, record);
                boards.insert(id.clone(), entry);
                saved?;
            }
            return Ok(Added { id, new: !kept });
        }
        if boards.len() >= MAX_BOARDS {
            return Err(KeeperError::TooMany);
        }
        let folder = self.board_folder(&id);
        folder::create_private(&folder)?;
        let record = Record::new(link, title.trim().chars().take(120).collect());
        record.save(&folder)?;
        let entry = self.start(&id, record);
        boards.insert(id.clone(), entry);
        Ok(Added { id, new: true })
    }

    /// Leaves a board. Its copy stays, and can be kept online again.
    pub async fn stop(&self, id: &str) -> Result<(), KeeperError> {
        let mut boards = self.boards.lock().await;
        let entry = boards.remove(id).ok_or(KeeperError::Unknown)?;
        let (mut record, share) = match entry {
            Entry::Kept(board) => {
                let record = board.stop().await;
                let size = board::size_on_disk(&self.board_folder(id));
                (Box::new(record), self.budget.count(size))
            }
            Entry::Stopped { record, share } => (record, share),
        };
        record.kept = false;
        let saved = record.save(&self.board_folder(id));
        boards.insert(id.to_owned(), Entry::Stopped { record, share });
        Ok(saved?)
    }

    /// Keeps a board online again whose copy is here.
    pub async fn resume(&self, id: &str) -> Result<(), KeeperError> {
        let mut boards = self.boards.lock().await;
        let Entry::Stopped { record, .. } = boards.get(id).ok_or(KeeperError::Unknown)? else {
            return Ok(());
        };
        let mut record = Record::clone(record);
        record.kept = true;
        // The person wants to try, so it is worth a try.
        record.outdated = false;
        record.save(&self.board_folder(id))?;
        let entry = self.start(id, record);
        boards.insert(id.to_owned(), entry);
        Ok(())
    }

    /// Deletes the copy of a board that is not kept any more.
    pub async fn delete(&self, id: &str) -> Result<(), KeeperError> {
        let mut boards = self.boards.lock().await;
        match boards.get(id) {
            None => return Err(KeeperError::Unknown),
            Some(Entry::Kept(_)) => return Err(KeeperError::StillKept),
            Some(Entry::Stopped { .. }) => {}
        }
        fs::remove_dir_all(self.board_folder(id))?;
        boards.remove(id);
        Ok(())
    }

    /// Lets go of files that are no longer on the board.
    pub async fn tidy(&self, id: &str) -> Result<(), KeeperError> {
        match self.boards.lock().await.get(id) {
            Some(Entry::Kept(board)) => {
                board.tidy();
                Ok(())
            }
            _ => Err(KeeperError::Unknown),
        }
    }

    /// The link that opens a board.
    pub async fn link(&self, id: &str) -> Result<String, KeeperError> {
        let boards = self.boards.lock().await;
        let (record, invite) = match boards.get(id).ok_or(KeeperError::Unknown)? {
            Entry::Kept(board) => (board.record(), board.invite()),
            Entry::Stopped { record, .. } => (Record::clone(record), None),
        };
        let invite = invite
            .or_else(|| record.invite())
            .ok_or(KeeperError::Unknown)?;
        Ok(link::compose(record.page(), &invite))
    }

    pub async fn list(&self) -> Vec<Listed> {
        let boards = self.boards.lock().await;
        let mut listed: Vec<Listed> = boards
            .iter()
            .map(|(id, entry)| match entry {
                Entry::Kept(board) => Listed {
                    id: id.clone(),
                    added_at: board.record().added_at,
                    status: board.status(),
                },
                Entry::Stopped { record, share } => Listed {
                    id: id.clone(),
                    added_at: record.added_at,
                    status: Status {
                        state: State::Stopped,
                        title: record.title.clone(),
                        changed_at: record.changed_at,
                        document_bytes: share.bytes(),
                        ..Status::default()
                    },
                },
            })
            .collect();
        listed.sort_by_key(|board| (board.status.state == State::Stopped, board.added_at));
        listed
    }

    pub fn used(&self) -> u64 {
        self.budget.used()
    }

    pub fn settings(&self) -> Settings {
        self.locked_settings().clone()
    }

    pub fn unreadable(&self) -> &[PathBuf] {
        &self.unreadable
    }

    fn locked_settings(&self) -> MutexGuard<'_, Settings> {
        self.settings.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Changes settings only if they can also be saved.
    fn change<T>(&self, change: impl FnOnce(&mut Settings) -> T) -> Result<T, KeeperError> {
        let mut settings = self.locked_settings();
        let mut changed = settings.clone();
        let result = change(&mut changed);
        changed.save(&self.folder)?;
        *settings = changed;
        Ok(result)
    }

    pub fn rename(&self, name: &str) -> Result<(), KeeperError> {
        let name = short_name(name);
        if name.is_empty() {
            return Err(KeeperError::NoName);
        }
        self.change(|settings| settings.name.clone_from(&name))?;
        self.name.send_replace(name);
        Ok(())
    }

    pub fn set_limit(&self, bytes: u64) -> Result<(), KeeperError> {
        if bytes < MIN_LIMIT {
            return Err(KeeperError::LimitTooSmall);
        }
        self.change(|settings| settings.storage_limit = bytes)?;
        self.budget.set_limit(bytes);
        Ok(())
    }

    pub fn allow_pumas(&self, allow: bool) -> Result<(), KeeperError> {
        self.change(|settings| settings.pumas = allow)
    }

    // Websites that hand over boards

    /// A website wants a board to be kept. Returns a ticket for the answer.
    pub fn ask(&self, origin: &str, link: Link, title: &str) -> Result<String, KeeperError> {
        let mut asks = self.asks.lock().unwrap_or_else(PoisonError::into_inner);
        let ticket = secret();
        let same = |ask: &Ask| ask.origin == origin && ask.link.invite.key == link.invite.key;
        // Asking again replaces the question, whose page may be gone.
        asks.retain(|ask| !same(ask));
        if asks.len() >= MAX_ASKS {
            return Err(KeeperError::TooManyAsks);
        }
        asks.push(Ask {
            id: secret(),
            ticket: ticket.clone(),
            origin: origin.to_owned(),
            title: title.trim().chars().take(120).collect(),
            link,
        });
        Ok(ticket)
    }

    pub fn asks(&self) -> Vec<Ask> {
        self.asks
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// The person decided about a question.
    pub async fn answer(&self, id: &str, agree: bool) -> Result<(), KeeperError> {
        let ask = {
            let mut asks = self.asks.lock().unwrap_or_else(PoisonError::into_inner);
            let index = asks.iter().position(|ask| ask.id == id);
            asks.remove(index.ok_or(KeeperError::Unknown)?)
        };
        let answer = if agree {
            self.add(&ask.link, &ask.title).await?;
            let token = self.change(|settings| settings.trust(&ask.origin))?;
            Answer::Agreed { token: Some(token) }
        } else {
            Answer::Refused
        };
        let mut answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        if answers.len() >= MAX_ANSWERS {
            answers.pop_front();
        }
        answers.push_back((ask.ticket, answer));
        Ok(())
    }

    /// What became of a question, for the website that has the ticket.
    pub fn hear(&self, ticket: &str) -> Option<Answer> {
        let asks = self.asks.lock().unwrap_or_else(PoisonError::into_inner);
        if asks.iter().any(|ask| ask.ticket == ticket) {
            return Some(Answer::Waiting);
        }
        drop(asks);
        let mut answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        let (_, answer) = answers.iter_mut().find(|(known, _)| known == ticket)?;
        let told = answer.clone();
        if let Answer::Agreed { token } = answer {
            *token = None;
        }
        Some(told)
    }

    /// Makes websites ask again.
    pub fn forget_site(&self, origin: &str) -> Result<(), KeeperError> {
        self.change(|settings| settings.sites.retain(|site| site.origin != origin))
    }

    /// Leaves every board and saves everything.
    pub async fn close(&self) {
        let boards = std::mem::take(&mut *self.boards.lock().await);
        let closing: Vec<_> = boards
            .into_values()
            .filter_map(|entry| match entry {
                Entry::Kept(board) => Some(tokio::spawn(board.stop())),
                Entry::Stopped { .. } => None,
            })
            .collect();
        for closed in closing {
            // It reports what went wrong itself.
            let _ = closed.await;
        }
    }
}

/// Makes sure that only one keeper uses a folder.
fn lock_folder(folder: &Path) -> Result<File, OpenError> {
    let failed = |err| OpenError::Io(folder.to_owned(), err);
    folder::create_private(folder).map_err(failed)?;
    let lock = folder::private_file()
        .write(true)
        .create(true)
        .truncate(false)
        .open(folder.join("lock"))
        .map_err(failed)?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => Err(OpenError::InUse(folder.to_owned())),
        Err(TryLockError::Error(err)) => Err(failed(err)),
    }
}
