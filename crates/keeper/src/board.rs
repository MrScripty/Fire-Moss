//! Keeps one board: joins its room, holds its document and files, and gives
//! them to whoever comes.

use std::{
    collections::{BTreeSet, HashMap, HashSet},
    io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use iroh::EndpointId;
use iroh_blobs::Hash;
use tokio::{
    sync::{mpsc, watch},
    task::{JoinHandle, block_in_place},
    time::{Instant, MissedTickBehavior, interval, sleep, sleep_until},
};
use tracing::{debug, warn};

use crate::{
    budget::{Budget, Share},
    document::{Document, DocumentError},
    files::{self, Copier, Files, Refusal, Tidy},
    folder,
    journal::Journal,
    protocol::{Keeping, Message, Who, decode_presence},
    record::Record,
    room::{Event, Room, RoomConfig},
};

/// How often to compare with everyone, as the browser does.
const COMPARE: Duration = Duration::from_secs(12);
/// Changes reach the disk within this time.
const SAVE: Duration = Duration::from_secs(1);
/// Looks for files only so often while someone is busy.
const LOOK: Duration = Duration::from_secs(1);
const SAVE_RECORD: Duration = Duration::from_secs(30);
const LOOK_FOR_MEMBERS: Duration = Duration::from_secs(60);
const TRY_AGAIN: Duration = Duration::from_secs(30);
const OPEN_TRIES: u32 = 4;
const OPEN_AGAIN: Duration = Duration::from_secs(2);
/// Members cannot receive a document larger than one message.
const MAX_DOCUMENT: u64 = 32 * 1000 * 1000;
/// After this many broken changes, what a member sends is ignored until they rejoin.
const MAX_BROKEN: u32 = 3;
const MAX_PEERS: usize = 8;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum State {
    #[default]
    Connecting,
    Online,
    /// Only the copy is here.
    Stopped,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Status {
    pub state: State,
    pub title: String,
    pub changed_at: Option<u64>,
    /// Names of the people here, and of other keepers.
    pub people: Vec<String>,
    pub keepers: Vec<String>,
    pub document_bytes: u64,
    pub files: Files,
    /// What went wrong and still matters, in words for a person.
    pub problems: Vec<String>,
}

pub struct Settings {
    /// The board's own folder.
    pub folder: PathBuf,
    pub record: Record,
    pub budget: Arc<Budget>,
    /// What others see this keeper as.
    pub name: watch::Receiver<String>,
}

/// A board that is being kept. Ends when it is stopped or dropped.
pub struct Board {
    status: watch::Receiver<Status>,
    record: Arc<Mutex<Record>>,
    room: Arc<Mutex<Option<Arc<Room>>>>,
    tidy: mpsc::Sender<Tidy>,
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl Board {
    pub fn start(settings: Settings) -> Self {
        let Settings {
            folder,
            record,
            budget,
            name,
        } = settings;
        let status = watch::Sender::new(Status {
            title: record.title.clone(),
            changed_at: record.changed_at,
            ..Status::default()
        });
        let record = Arc::new(Mutex::new(record));
        let room = Arc::default();
        let (stop, stopped) = watch::channel(false);
        let (tidy, tidied) = mpsc::channel(1);
        Self {
            status: status.subscribe(),
            record: record.clone(),
            room: Arc::clone(&room),
            tidy,
            stop,
            task: tokio::spawn(run(
                Context {
                    folder,
                    record,
                    room,
                    budget,
                    name,
                    status,
                },
                tidied,
                stopped,
            )),
        }
    }

    pub fn status(&self) -> Status {
        self.status.borrow().clone()
    }

    pub fn watch(&self) -> watch::Receiver<Status> {
        self.status.clone()
    }

    pub fn record(&self) -> Record {
        lock(&self.record).clone()
    }

    /// An invite that others can use right now, if we are in the room.
    pub fn invite(&self) -> Option<fire_moss_net::Invite> {
        lock(&self.room).as_ref().map(|room| room.invite())
    }

    /// Lets go of the files that are no longer on the board.
    pub fn tidy(&self) {
        // If it is full, the same was asked for a moment ago.
        let _ = self.tidy.try_send(Tidy);
    }

    /// Leaves the board and saves everything. Returns what to remember.
    pub async fn stop(mut self) -> Record {
        self.stop.send_replace(true);
        if let Err(err) = (&mut self.task).await {
            warn!("a board ended with a failure: {err}");
        }
        self.record()
    }
}

impl Drop for Board {
    fn drop(&mut self) {
        self.task.abort();
    }
}

struct Context {
    folder: PathBuf,
    record: Arc<Mutex<Record>>,
    room: Arc<Mutex<Option<Arc<Room>>>>,
    budget: Arc<Budget>,
    name: watch::Receiver<String>,
    status: watch::Sender<Status>,
}

/// What is told as a problem, for as long as it lasts.
#[derive(Default)]
struct Problems {
    saving: Option<String>,
    joining: Option<String>,
    files: Option<String>,
    set_aside: Vec<PathBuf>,
    broken_change: bool,
    full: bool,
}

async fn run(context: Context, mut tidy: mpsc::Receiver<Tidy>, mut stopped: watch::Receiver<bool>) {
    let mut problems = Problems::default();
    let copy = loop {
        match block_in_place(|| Saved::load(&context, &mut problems)) {
            Ok(copy) => break copy,
            Err(err) => problems.saving = Some(format!("Could not read the saved copy: {err}")),
        }
        let texts = problems.texts(&Files::default(), 0);
        context
            .status
            .send_modify(|status| status.problems = texts.clone());
        tokio::select! {
            _ = stopped.wait_for(|stopped| *stopped) => return,
            () = sleep(TRY_AGAIN) => {}
        }
    };
    let mut keeping = Keep {
        context,
        copy,
        problems,
        files: Files::default(),
    };
    // Each round is one time in the room. Normally there is only one.
    loop {
        let again = tokio::select! {
            // Nothing in here is lost when it is interrupted: what arrived is
            // written down at once, and `finish` saves the rest.
            again = keeping.join(&mut tidy) => again,
            _ = stopped.wait_for(|stopped| *stopped) => None,
        };
        let room = lock(&keeping.context.room).take();
        if let Some(room) = room {
            room.leave().await;
        }
        let Some(wait) = again else {
            break;
        };
        keeping.show(State::Connecting, &HashMap::new());
        tokio::select! {
            () = sleep(wait) => {}
            _ = stopped.wait_for(|stopped| *stopped) => break,
        }
    }
    block_in_place(|| keeping.finish());
}

/// The board as it is saved.
struct Saved {
    document: Document,
    journal: Journal,
    share: Share,
}

impl Saved {
    fn load(context: &Context, problems: &mut Problems) -> io::Result<Self> {
        let opened = Journal::open(&context.folder.join("document.log"))?;
        problems.set_aside.extend(opened.damaged);
        let mut document = Document::new();
        for record in &opened.records {
            if document.apply(record).is_err() {
                problems.broken_change = true;
            }
        }
        let share = context.budget.count(opened.journal.size());
        Ok(Self {
            document,
            journal: opened.journal,
            share,
        })
    }

    /// Writes everything down that is not yet.
    fn save(&mut self) -> io::Result<()> {
        if self.journal.wants_rewrite() {
            self.journal.rewrite(&self.document.state())?;
        } else {
            self.journal.sync()?;
        }
        self.share.resize(self.journal.size());
        Ok(())
    }
}

struct Keep {
    context: Context,
    copy: Saved,
    problems: Problems,
    files: Files,
}

/// Someone who is here.
#[derive(Default)]
struct Member {
    who: Option<Who>,
    broken: u32,
}

impl Keep {
    /// Joins the room and stays. Returns when to try again.
    async fn join(&mut self, tidy: &mut mpsc::Receiver<Tidy>) -> Option<Duration> {
        let record = lock(&self.context.record).clone();
        let (Some(invite), Some(key)) = (record.invite(), record.key()) else {
            unreachable!("checked when it was loaded");
        };
        let store = match self.open_store().await {
            Ok(store) => store,
            Err(err) => {
                self.problems.files = Some(format!("Could not open the saved files: {err}"));
                return Some(TRY_AGAIN);
            }
        };
        let mut known = record.peers.clone();
        known.extend(invite.peers);
        let joined = Room::join(RoomConfig {
            key,
            secret: invite.secret,
            peers: known.clone(),
            route: record.route(),
            store: store.clone(),
        });
        let room = match joined.await {
            Ok(room) => Arc::new(room),
            Err(err) => {
                self.problems.joining = Some(format!("Could not go online: {err}"));
                // The store has to be closed before it can be opened again.
                let _ = store.shutdown().await;
                return Some(TRY_AGAIN);
            }
        };
        self.problems.joining = None;
        self.problems.files = None;
        *lock(&self.context.room) = Some(room.clone());

        let wanted = watch::Sender::new(self.copy.document.assets());
        let joined = watch::Sender::new(0);
        let report = watch::Sender::new(Files::default());
        let (pass_on, passed_on) = mpsc::channel(1);
        let copier = Copier {
            room: room.clone(),
            store,
            budget: self.context.budget.clone(),
            wanted: wanted.subscribe(),
            joined: joined.subscribe(),
            tidy: passed_on,
            report: report.clone(),
        };
        let stay = self.stay(&room, known, &wanted, &joined, report.subscribe());
        tokio::pin!(stay);
        let copying = copier.run();
        tokio::pin!(copying);
        loop {
            tokio::select! {
                () = &mut stay => return Some(TRY_AGAIN),
                () = &mut copying => return Some(TRY_AGAIN),
                Some(asked) = tidy.recv() => {
                    // If it is full, tidying up is about to happen already.
                    let _ = pass_on.try_send(asked);
                }
            }
        }
    }

    async fn open_store(&mut self) -> Result<iroh_blobs::api::Store, String> {
        let path = self.context.folder.join("files");
        let mut tries = 1;
        let why = loop {
            match files::open(&path).await {
                Ok(store) => return Ok(store),
                Err(why) if tries == OPEN_TRIES => break why,
                // It may still be closing after the last time.
                Err(_) => sleep(OPEN_AGAIN).await,
            }
            tries += 1;
        };
        // Files can be copied again from the people who have them.
        warn!("the saved files could not be opened: {why}");
        let aside = folder::set_aside(&path).map_err(|_| why)?;
        match files::open(&path).await {
            Ok(store) => {
                self.problems.set_aside.push(aside);
                Ok(store)
            }
            Err(why) => {
                // So the files were not the reason. Only the new, empty folder is removed.
                let _ = std::fs::remove_dir_all(&path);
                std::fs::rename(&aside, &path).map_err(|err| err.to_string())?;
                Err(why)
            }
        }
    }

    async fn stay(
        &mut self,
        room: &Room,
        known: Vec<iroh::EndpointAddr>,
        wanted: &watch::Sender<BTreeSet<Hash>>,
        joined: &watch::Sender<u64>,
        mut report: watch::Receiver<Files>,
    ) {
        let mut members: HashMap<EndpointId, Member> = HashMap::new();
        let mut state = State::Connecting;
        let mut told = None;
        let mut compare = steady(COMPARE);
        let mut save = steady(SAVE);
        let mut save_record = steady(SAVE_RECORD);
        let mut look_for_members = steady(LOOK_FOR_MEMBERS);
        let mut look = Look::default();
        let mut name = self.context.name.clone();
        loop {
            let keeping = Keeping {
                name: name.borrow_and_update().clone(),
                missing: self.files.missing,
                full: self.files.refused.is_some(),
            };
            if told.as_ref() != Some(&keeping) {
                // Fails only when the room is closed, which ends this soon.
                let _ = room.announce(None, &keeping);
                told = Some(keeping.clone());
            }
            // Without a relay, whoever is here was reached directly.
            let reached = if members.is_empty() {
                state
            } else {
                State::Online
            };
            self.show(reached, &members);
            tokio::select! {
                event = room.next() => match event {
                    None => return,
                    Some(Event::Online(online)) => {
                        state = if online { State::Online } else { State::Connecting };
                    }
                    Some(Event::Joined(peer)) => {
                        members.insert(peer, Member::default());
                        let _ = room.announce(Some(peer), &keeping);
                        self.compare(room, Some(peer));
                        joined.send_modify(|count| *count += 1);
                        self.remember_members(room);
                    }
                    Some(Event::Left(peer)) => {
                        members.remove(&peer);
                    }
                    Some(Event::Full) => self.problems.full = true,
                    Some(Event::Message(peer, message)) => {
                        let member = members.entry(peer).or_default();
                        if self.receive(room, peer, member, message) {
                            look.soon();
                        }
                    }
                },
                () = look.due() => {
                    look = Look::default();
                    let assets = self.copy.document.assets();
                    wanted.send_if_modified(|wanted| {
                        let changed = *wanted != assets;
                        *wanted = assets;
                        changed
                    });
                    lock(&self.context.record).title = self.copy.document.title();
                }
                _ = compare.tick(), if !members.is_empty() => self.compare(room, None),
                _ = save.tick() => self.save(),
                _ = save_record.tick() => self.save_record(),
                _ = look_for_members.tick(), if members.is_empty() => {
                    room.look_for(known.clone());
                }
                Ok(()) = report.changed() => {
                    self.files = report.borrow_and_update().clone();
                }
                Ok(()) = name.changed() => {}
            }
        }
    }

    /// Returns whether the document changed.
    fn receive(
        &mut self,
        room: &Room,
        peer: EndpointId,
        member: &mut Member,
        message: Message,
    ) -> bool {
        match message {
            Message::SyncUpdate(update) => {
                if member.broken >= MAX_BROKEN || !room.may_edit(peer) {
                    return false;
                }
                match self.take_in(&update) {
                    Ok(changed) => return changed,
                    Err(err) => {
                        debug!(peer = %peer.fmt_short(), "ignored a change: {err}");
                        if err == DocumentError::Broken {
                            member.broken += 1;
                        }
                    }
                }
            }
            Message::SyncState(snapshot) => {
                let missing = block_in_place(|| self.copy.document.missing_from(&snapshot));
                if let Ok(Some(update)) = missing {
                    self.send(room, Some(peer), Message::SyncUpdate(update.into()));
                }
            }
            Message::Presence(presence) => {
                if let Some(who) = decode_presence(&presence) {
                    member.who = Some(who);
                }
            }
            // Meant for browsers.
            Message::Control(_) => {}
        }
        false
    }

    fn take_in(&mut self, update: &[u8]) -> Result<bool, DocumentError> {
        block_in_place(|| {
            if self.copy.journal.size() > 4 * MAX_DOCUMENT {
                // Rewriting keeps it near the size of the document, so this
                // much means that the document is too large for anyone.
                return Ok(false);
            }
            let new = match self.copy.document.apply(update) {
                Ok(new) => new,
                Err(DocumentError::Broken) => {
                    self.problems.broken_change = true;
                    self.reload();
                    return Err(DocumentError::Broken);
                }
                Err(err) => return Err(err),
            };
            let Some(new) = new else {
                return Ok(false);
            };
            if let Err(err) = self.copy.journal.append(&new) {
                self.problems.saving = Some(cannot_save(&err));
            }
            self.copy.share.resize(self.copy.journal.size());
            lock(&self.context.record).changed_at = Some(folder::now());
            Ok(true)
        })
    }

    /// Goes back to what is saved after a change left the document in pieces.
    fn reload(&mut self) {
        let mut problems = Problems::default();
        match Saved::load(&self.context, &mut problems) {
            Ok(copy) => self.copy = copy,
            Err(err) => {
                self.problems.saving = Some(format!("Could not read the saved copy: {err}"))
            }
        }
        self.problems.set_aside.extend(problems.set_aside);
    }

    /// Says what we have. Whoever has less, or more, answers or asks.
    fn compare(&mut self, room: &Room, peer: Option<EndpointId>) {
        let snapshot = block_in_place(|| self.copy.document.snapshot());
        self.send(room, peer, Message::SyncState(snapshot.into()));
    }

    fn send(&mut self, room: &Room, peer: Option<EndpointId>, message: Message) {
        if let Err(err) = room.send(peer, &message) {
            // Comparing again later makes up for it.
            debug!("could not send: {err}");
        }
    }

    fn save(&mut self) {
        self.problems.saving = block_in_place(|| self.copy.save())
            .err()
            .map(|err| cannot_save(&err));
    }

    fn save_record(&mut self) {
        let record = lock(&self.context.record).clone();
        if let Err(err) = block_in_place(|| record.save(&self.context.folder)) {
            self.problems.saving = Some(cannot_save(&err));
        }
    }

    fn remember_members(&self, room: &Room) {
        let mut record = lock(&self.context.record);
        let mut peers = room.members();
        let here: HashSet<EndpointId> = peers.iter().map(|peer| peer.id).collect();
        peers.extend(
            record
                .peers
                .drain(..)
                .filter(|peer| !here.contains(&peer.id)),
        );
        peers.truncate(MAX_PEERS);
        record.peers = peers;
    }

    fn show(&self, state: State, members: &HashMap<EndpointId, Member>) {
        let mut people = Vec::new();
        let mut keepers = Vec::new();
        for member in members.values() {
            match &member.who {
                Some(Who::Person(name)) => people.push(name.clone()),
                Some(Who::Keeper(name)) => keepers.push(name.clone()),
                None => {}
            }
        }
        people.sort();
        keepers.sort();
        let record = lock(&self.context.record);
        let document_bytes = self.copy.journal.size();
        let status = Status {
            state,
            title: record.title.clone(),
            changed_at: record.changed_at,
            people,
            keepers,
            document_bytes,
            files: self.files.clone(),
            problems: self.problems.texts(&self.files, document_bytes),
        };
        drop(record);
        self.context.status.send_if_modified(|shown| {
            let changed = *shown != status;
            *shown = status;
            changed
        });
    }

    fn finish(&mut self) {
        lock(&self.context.record).title = self.copy.document.title();
        self.save();
        self.save_record();
        if let Some(problem) = &self.problems.saving {
            warn!("{problem}");
        }
    }
}

impl Problems {
    fn texts(&self, files: &Files, document_bytes: u64) -> Vec<String> {
        let mut texts = Vec::new();
        texts.extend(self.saving.clone());
        texts.extend(self.joining.clone());
        texts.extend(self.files.clone());
        match files.refused {
            Some(Refusal::Limit) => texts.push(format!(
                "There is no room for {}. Allow more storage, or stop keeping another board. What is here stays.",
                count(files.missing, "more file", "more files")
            )),
            Some(Refusal::Disk) => texts.push(format!(
                "The disk is nearly full, so {} not copied. Free some space. What is here stays.",
                count(files.missing, "file was", "files were")
            )),
            None => {}
        }
        if let Some(error) = &files.error {
            texts.push(format!("Could not save a file: {error}"));
        }
        if files.too_large > 0 {
            texts.push(format!(
                "{} larger than 100 MB, so not copied.",
                count(files.too_large, "file is", "files are")
            ));
        }
        if document_bytes > 4 * MAX_DOCUMENT {
            texts.push("The board has become too large to keep up to date.".into());
        }
        for aside in &self.set_aside {
            texts.push(format!(
                "Part of the saved copy was damaged. It was set aside in {}, and what is missing comes back from the next person who has the board open.",
                aside.display()
            ));
        }
        if self.broken_change {
            texts.push("Someone sent a damaged change, which was ignored.".into());
        }
        if self.full {
            texts.push("The board was full, so someone could not join.".into());
        }
        texts
    }
}

fn count(number: usize, one: &str, many: &str) -> String {
    format!("{number} {}", if number == 1 { one } else { many })
}

fn cannot_save(err: &io::Error) -> String {
    format!("Could not save the board: {err}. The keeper tries again.")
}

/// Delays a look at the document until a burst of changes is over.
#[derive(Default)]
struct Look(Option<Instant>);

impl Look {
    fn soon(&mut self) {
        self.0.get_or_insert_with(|| Instant::now() + LOOK);
    }

    async fn due(&self) {
        match self.0 {
            Some(at) => sleep_until(at).await,
            None => std::future::pending().await,
        }
    }
}

fn steady(period: Duration) -> tokio::time::Interval {
    let mut interval = interval(period);
    interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
    interval
}

/// The guarded values are always left consistent, so poisoning is harmless.
fn lock<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// How much a board that is not being kept takes up.
pub fn size_on_disk(folder: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.metadata() {
            Ok(found) if found.is_dir() => size_on_disk(&entry.path()),
            Ok(found) => found.len(),
            Err(_) => 0,
        })
        .sum()
}
