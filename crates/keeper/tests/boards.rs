//! Keeps real boards, with members connected on this computer.

mod common;

use std::{fs, path::Path, sync::Arc};

use bytes::Bytes;
use common::{Member, until};
use fire_moss_keeper::{
    board::{self, Board, State, Status},
    budget::Budget,
    files::Refusal,
    keeper::{Keeper, KeeperError},
    offline,
    protocol::{Message, Who},
    record::Record,
};
use iroh_blobs::Hash;
use tokio::sync::watch;
use yrs::{Map, WriteTxn};

async fn status(keeper: &Keeper) -> Status {
    let mut boards = keeper.list().await;
    assert_eq!(boards.len(), 1);
    boards.remove(0).status
}

/// Waits until the keeper has the title and so many files.
async fn has_all(keeper: &Keeper, title: &str, files: usize) -> Status {
    until("the keeper has everything", async || {
        let status = status(keeper).await;
        let complete = status.files.count == files && status.files.missing == 0;
        (status.title == title && complete).then_some(status)
    })
    .await
}

fn noise(size: usize) -> Vec<u8> {
    (0..size).map(|_| rand::random()).collect()
}

async fn fetch(member: &Member, hash: Hash) -> Bytes {
    until("the file arrives", async || {
        let fetched = member.node.fetch_asset(hash, 1 << 30, |_| {}).await;
        fetched.ok()
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_board_outlives_its_members_and_a_restart() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Moss garden");
    let picture = noise(700_000);
    let hash = ana.add_file(picture.clone()).await;

    let keeper = Keeper::open(folder.path()).await.expect("opens");
    keeper.rename("the attic").expect("renames");
    let link = ana.link();
    let id = keeper.add(&link, "").await.expect("adds").id;
    assert!(!keeper.add(&link, "").await.expect("knows it").new);
    let kept = has_all(&keeper, "Moss garden", 1).await;
    assert_eq!(kept.problems, Vec::<String>::new());
    let known_as = until("Ana sees the keeper", async || {
        let others = ana.others.lock().expect("others").clone();
        let keeper = others.into_iter().next();
        keeper.filter(|(_, who)| *who == Who::Keeper("the attic".into()))
    })
    .await
    .0;
    ana.set_title("Moss garden, spring");
    has_all(&keeper, "Moss garden, spring", 1).await;
    ana.leave().await;
    keeper.close().await;
    drop(keeper);

    // Nobody is there now. The keeper comes back by itself, as the same member.
    let keeper = Keeper::open(folder.path()).await.expect("opens again");
    has_all(&keeper, "Moss garden, spring", 1).await;
    let invite = until("the keeper is in the room", async || {
        let link = keeper.link(&id).await.expect("a link");
        let link = fire_moss_keeper::link::Link::parse(&link).expect("reads");
        let me = link.invite.peers.iter().find(|peer| peer.id == known_as);
        me.is_some_and(|me| me.ip_addrs().next().is_some())
            .then_some(link.invite)
    })
    .await;

    let ben = Member::join(invite).await;
    until("Ben has the board", async || {
        (ben.title() == "Moss garden, spring").then_some(())
    })
    .await;
    assert_eq!(fetch(&ben, hash).await, picture);
    ben.set_title("Ben was here");
    has_all(&keeper, "Ben was here", 1).await;
    ben.leave().await;
    keeper.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_full_keeper_says_so_and_keeps_what_it_has() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    let first = noise(600_000);
    let hash = ana.add_file(first.clone()).await;

    let budget = Budget::new(folder.path().to_owned(), 1_000_000);
    let name = watch::Sender::new("attic".to_owned());
    let board = Board::start(board::Settings {
        folder: folder.path().to_owned(),
        record: Record::new(&ana.link(), String::new()),
        budget: budget.clone(),
        name: name.subscribe(),
    });
    until("the first file is here", async || {
        (board.status().files.count == 1).then_some(())
    })
    .await;
    ana.add_file(noise(600_001)).await;
    let full = until("the second is refused", async || {
        let status = board.status();
        (status.files.refused == Some(Refusal::Limit)).then_some(status)
    })
    .await;
    assert_eq!((full.files.count, full.files.missing), (1, 1));
    assert!(
        full.problems[0].contains("no room for 1 more file"),
        "{full:?}"
    );
    assert!(budget.used() <= 1_000_000);
    until("Ana is told", async || {
        // The browser shows the same from what the keeper announces.
        (!ana.others.lock().expect("others").is_empty()).then_some(())
    })
    .await;
    // Edits are small, and still kept.
    ana.set_title("Still kept");
    until("the title arrives", async || {
        (board.status().title == "Still kept").then_some(())
    })
    .await;

    budget.set_limit(2_000_000);
    until("there is room again", async || {
        let status = board.status();
        (status.files.count == 2 && status.problems.is_empty()).then_some(())
    })
    .await;
    assert_eq!(fetch(&ana, hash).await, first);
    board.stop().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn damaged_storage_is_set_aside_and_comes_back_from_others() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Precious");
    ana.add_file(noise(50_000)).await;
    let keeper = Keeper::open(folder.path()).await.expect("opens");
    let id = keeper.add(&ana.link(), "").await.expect("adds").id;
    has_all(&keeper, "Precious", 1).await;
    keeper.close().await;
    drop(keeper);

    let board = folder.path().join("boards").join(&id);
    fs::write(board.join("document.log"), "FMKEEP1\nnonsense").expect("damages");
    let files = board.join("files");
    fs::write(files.join("blobs.db"), "nonsense").expect("damages");
    let other = folder.path().join("boards/unrelated");
    fs::create_dir(&other).expect("creates");
    fs::write(other.join("board.json"), "{").expect("damages");

    let keeper = Keeper::open(folder.path()).await.expect("opens anyway");
    assert_eq!(keeper.unreadable(), std::slice::from_ref(&other));
    let status = has_all(&keeper, "Precious", 1).await;
    let told = status
        .problems
        .iter()
        .filter(|text| text.contains("set aside"));
    assert_eq!(told.count(), 2, "{:?}", status.problems);
    let aside = |name: &str| {
        let entries = fs::read_dir(&board).expect("lists");
        let mut names = entries.map(|entry| entry.expect("an entry").file_name());
        names.any(|found| found.to_string_lossy().starts_with(name))
    };
    assert!(aside("document.log.damaged-") && aside("files.damaged-"));
    assert_eq!(fs::read(other.join("board.json")).expect("untouched"), b"{");
    keeper.close().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn nonsense_from_a_member_changes_nothing() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Calm");
    let keeper = Keeper::open(folder.path()).await.expect("opens");
    keeper.add(&ana.link(), "").await.expect("adds");
    has_all(&keeper, "Calm", 0).await;
    for garbage in [
        &b""[..],
        b"\xff\xff\xff\xff\xff\x0f",
        b"\x01\x01",
        &[0; 300],
    ] {
        for message in [
            Message::SyncUpdate(Bytes::copy_from_slice(garbage)),
            Message::SyncState(Bytes::copy_from_slice(garbage)),
            Message::Presence(Bytes::copy_from_slice(garbage)),
            Message::Control(Bytes::copy_from_slice(garbage)),
        ] {
            ana.send(&message);
        }
    }
    ana.set_title("Still calm");
    let status = has_all(&keeper, "Still calm", 0).await;
    assert_eq!(status.state, State::Online);
    keeper.close().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_keeps_the_copy_until_it_is_deleted() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Paused");
    let unused = ana.add_file(noise(80_000)).await;
    let keeper = Keeper::open(folder.path()).await.expect("opens");
    let id = keeper.add(&ana.link(), "").await.expect("adds").id;
    has_all(&keeper, "Paused", 1).await;
    assert!(matches!(
        keeper.delete(&id).await,
        Err(KeeperError::StillKept)
    ));

    // A file that is on the board no more stays until someone says otherwise.
    ana.edit(|txn| {
        let items = txn.get_or_insert_map("items");
        items.remove(txn, &unused.to_hex());
    });
    until("the file is not needed any more", async || {
        (status(&keeper).await.files.unused == 1).then_some(())
    })
    .await;
    assert_eq!(status(&keeper).await.files.count, 1);
    keeper.tidy(&id).await.expect("tidies");
    until("the file is gone", async || {
        (status(&keeper).await.files.count == 0).then_some(())
    })
    .await;

    keeper.stop(&id).await.expect("stops");
    until("the keeper left", async || {
        ana.others.lock().expect("others").is_empty().then_some(())
    })
    .await;
    let stopped = status(&keeper).await;
    assert_eq!(
        (stopped.state, stopped.title.as_str()),
        (State::Stopped, "Paused")
    );
    assert!(keeper.used() > 0, "the copy still takes room");
    keeper.close().await;
    drop(keeper);

    let keeper = Keeper::open(folder.path()).await.expect("opens again");
    assert_eq!(status(&keeper).await.state, State::Stopped);
    ana.set_title("Resumed");
    keeper.resume(&id).await.expect("resumes");
    // Finds Ana again although she has not sent a new link.
    has_all(&keeper, "Resumed", 0).await;
    keeper.stop(&id).await.expect("stops");
    keeper.delete(&id).await.expect("deletes");
    assert!(keeper.list().await.is_empty());
    assert!(!folder.path().join("boards").join(&id).exists());
    assert_eq!(keeper.used(), 0);
    keeper.close().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn one_folder_belongs_to_one_keeper() {
    let folder = tempfile::tempdir().expect("folder");
    assert!(!Keeper::is_running(folder.path()).expect("looks"));
    let keeper: Arc<Keeper> = Keeper::open(folder.path()).await.expect("opens");
    assert!(Keeper::is_running(folder.path()).expect("looks"));
    assert!(Keeper::open(folder.path()).await.is_err());
    drop(keeper);
    assert!(!Keeper::is_running(folder.path()).expect("looks"));
}

#[tokio::test(flavor = "multi_thread")]
async fn boards_can_be_changed_while_nothing_runs() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("From the command line");
    assert!(offline::list(folder.path()).expect("lists").is_empty());
    let added = offline::add(folder.path(), &ana.link()).expect("adds");
    assert!(added.new);
    let again = offline::add(folder.path(), &ana.link()).expect("adds");
    assert_eq!((again.id.as_str(), again.new), (added.id.as_str(), false));

    let keeper = Keeper::open(folder.path()).await.expect("opens");
    has_all(&keeper, "From the command line", 0).await;
    keeper.close().await;
    drop(keeper);
    ana.leave().await;

    offline::remove(folder.path(), &added.id, false).expect("removes");
    let list = offline::list(folder.path()).expect("lists");
    assert!(!is_kept(&list) && list[0].record.title == "From the command line");
    offline::remove(folder.path(), &added.id, true).expect("deletes");
    assert!(offline::list(folder.path()).expect("lists").is_empty());
    assert!(offline::remove(folder.path(), "../..", true).is_err());
    assert!(Path::new(folder.path()).exists());
}

fn is_kept(list: &[offline::Found]) -> bool {
    list.iter().any(|board| board.record.kept)
}
