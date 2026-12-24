//! Keeps real boards, with members connected on this computer.

mod common;

use std::{fs, path::Path, sync::Arc, time::Duration};

use bytes::Bytes;
use common::{Member, services::Services, until};
use fire_moss_keeper::{
    board::{self, Board, State, Status, Visits},
    budget::{Budget, Refused},
    keeper::{Keeper, KeeperError},
    link::Link,
    offline,
    protocol::{Message, Who},
    record::Record,
    room::public_lookup,
};
use fire_moss_net::{Invite, Role, RoomKey, RoomSecret};
use iroh::EndpointId;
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
        let complete = status.files.count == files && status.files.left.missing == 0;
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
async fn links_from_before_the_keeper_joined_lead_to_it() {
    let folder = tempfile::tempdir().expect("folder");
    let services = Services::start().await;
    let room = Invite::new(RoomSecret::generate(), []);
    let ana = Member::join_through(&services, room).await;
    ana.set_title("Moss garden");
    let old = [Role::Editor, Role::Viewer].map(|role| ana.link_for(role).invite);
    for invite in &old {
        let named: Vec<_> = invite.peers.iter().map(|peer| peer.id).collect();
        assert_eq!(named, [ana.node.id()]);
    }

    let mut link = ana.link();
    link.route = services.route();
    let name = watch::Sender::new("attic".to_owned());
    let board = Board::start(board::Settings {
        folder: folder.path().to_owned(),
        record: Record::new(&link, String::new()),
        budget: Budget::new(folder.path().to_owned(), 1_000_000),
        name: name.subscribe(),
        visits: Visits::default(),
        lookup: services.lookup.clone(),
    });
    until("the keeper has the board", async || {
        (board.status().title == "Moss garden").then_some(())
    })
    .await;
    ana.leave().await;

    for invite in old {
        let newcomer = Member::join_through(&services, invite).await;
        until("a newcomer has the board", async || {
            (newcomer.title() == "Moss garden").then_some(())
        })
        .await;
        newcomer.leave().await;
    }
    board.stop().await;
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
        visits: Visits::default(),
        lookup: public_lookup(),
    });
    until("the first file is here", async || {
        (board.status().files.count == 1).then_some(())
    })
    .await;
    ana.add_file(noise(600_001)).await;
    let full = until("the second is refused", async || {
        let status = board.status();
        (status.files.left.refused == Some(Refused::Limit)).then_some(status)
    })
    .await;
    assert_eq!((full.files.count, full.files.left.missing), (1, 1));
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
async fn files_of_the_history_come_too_and_lost_ones_hold_up_nothing() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    let list = |root: &str, hash: Hash| {
        ana.edit(|txn| {
            let listed = txn.get_or_insert_map(root);
            listed.insert(txn, hash.to_hex(), yrs::any!({ "asset": hash.to_hex() }));
        });
    };
    for lost in 0..70_u32 {
        list("history-files", Hash::new(lost.to_le_bytes()));
    }
    let keeper = Keeper::open(folder.path()).await.expect("opens");
    keeper.add(&ana.link(), "").await.expect("adds");
    until("the keeper knows of the files", async || {
        (status(&keeper).await.files.left.missing == 70).then_some(())
    })
    .await;
    for root in ["history", "history-files"] {
        let file = ana.node.add_asset(noise(9000).into()).await;
        list(root, file.expect("adds a file"));
    }
    until("both have arrived", async || {
        (status(&keeper).await.files.count == 2).then_some(())
    })
    .await;
    keeper.close().await;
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

/// The keeper of a single board, and which member it is.
async fn keeper_of(ana: &Member, link: &Link, folder: &Path) -> (Arc<Keeper>, String, EndpointId) {
    let keeper = Keeper::open(folder).await.expect("opens");
    let id = keeper.add(link, "").await.expect("adds").id;
    has_all(&keeper, &ana.title(), 0).await;
    let member = until("Ana sees the keeper", async || {
        let others = ana.others.lock().expect("others").clone();
        let mut keepers = others
            .into_iter()
            .filter(|(_, who)| matches!(who, Who::Keeper(_)));
        keepers.next().map(|(id, _)| id)
    })
    .await;
    (keeper, id, member)
}

/// Replaces the link, and waits until that has happened.
async fn replace_link(ana: &Member, stay: Vec<EndpointId>) {
    let before = ana.link().invite.key;
    ana.node.replace_link(stay).expect("may replace it");
    until("the link is replaced", async || {
        (ana.link().invite.key != before).then_some(())
    })
    .await;
}

async fn key_of(keeper: &Keeper, id: &str) -> RoomKey {
    let link = keeper.link(id).await.expect("a link");
    Link::parse(&link).expect("reads").invite.key
}

fn saved(folder: &Path, id: &str) -> Record {
    Record::load(&folder.join("boards").join(id)).expect("reads")
}

#[tokio::test(flavor = "multi_thread")]
async fn the_keeper_follows_a_replaced_link_and_remembers_it() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Before");
    let old = ana.link();
    let (keeper, id, member) = keeper_of(&ana, &old, folder.path()).await;
    replace_link(&ana, vec![member]).await;
    let new = ana.link();
    ana.set_title("After");
    has_all(&keeper, "After", 0).await;
    assert!(key_of(&keeper, &id).await == new.invite.key);
    // Written down at once, not when the keeper stops: it may be killed.
    let record = saved(folder.path(), &id);
    assert!(record.membership().expect("reads").key == new.invite.key);
    // Both links lead to the board that is kept, and the old one spoils nothing.
    for link in [&new, &old] {
        let added = keeper.add(link, "").await.expect("knows it");
        assert_eq!((added.id.as_str(), added.new), (id.as_str(), false));
    }
    assert!(key_of(&keeper, &id).await == new.invite.key);
    keeper.close().await;
    drop(keeper);
    let again = offline::add(folder.path(), &old).expect("knows it");
    assert_eq!((again.id.as_str(), again.new), (id.as_str(), false));
    ana.leave().await;

    // The keeper alone has the new link now, and lets others in with it.
    let keeper = Keeper::open(folder.path()).await.expect("opens again");
    let invite = until("the keeper is in the room", async || {
        let link = keeper.link(&id).await.expect("a link");
        let invite = Link::parse(&link).expect("reads").invite;
        let me = invite.peers.iter().find(|peer| peer.id == member);
        me.is_some_and(|me| me.ip_addrs().next().is_some())
            .then_some(invite)
    })
    .await;
    assert!(invite.key == new.invite.key);
    let ben = Member::join(invite).await;
    until("Ben has the board", async || {
        (ben.title() == "After").then_some(())
    })
    .await;
    ben.leave().await;
    keeper.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_keeper_catches_up_with_a_link_replaced_while_it_was_off() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Before");
    let (keeper, id, member) = keeper_of(&ana, &ana.link(), folder.path()).await;
    keeper.close().await;
    drop(keeper);
    replace_link(&ana, vec![member]).await;
    ana.set_title("After");
    let keeper = Keeper::open(folder.path()).await.expect("opens again");
    let status = has_all(&keeper, "After", 0).await;
    assert_eq!(status.state, State::Online);
    assert!(saved(folder.path(), &id).membership().expect("reads").key == ana.link().invite.key);
    keeper.close().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_keeper_that_was_left_out_says_so_and_leaves_the_old_room() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Before");
    let old = ana.link();
    let name = watch::Sender::new("attic".to_owned());
    let start = |record| {
        Board::start(board::Settings {
            folder: folder.path().to_owned(),
            record,
            budget: Budget::new(folder.path().to_owned(), 1_000_000),
            name: name.subscribe(),
            visits: Visits {
                length: Duration::from_secs(4),
                pause: Duration::from_secs(600),
            },
            lookup: public_lookup(),
        })
    };
    let board = start(Record::new(&old, String::new()));
    until("the board is here", async || {
        (board.status().title == "Before").then_some(())
    })
    .await;
    let record = board.stop().await;
    replace_link(&ana, vec![]).await;
    ana.set_title("After");

    let board = start(record);
    until("the keeper hears of it", async || {
        (board.status().state == State::Outdated).then_some(())
    })
    .await;
    assert!(board.status().problems[0].contains("was replaced"));
    until("the keeper leaves the old room", async || {
        board.invite().is_none().then_some(())
    })
    .await;
    // It stays like that while the keeper is away.
    tokio::time::sleep(Duration::from_secs(1)).await;
    let status = board.status();
    assert_eq!(
        (status.state, status.title.as_str()),
        (State::Outdated, "Before")
    );
    let mut record = board.stop().await;
    assert!(Record::load(folder.path()).expect("reads").outdated);

    // The new link is another board to a keeper who was never told.
    assert!(!record.knows(&ana.link().invite.key));
    // Adding the old one again is a way to say that it should be tried.
    assert!(record.update(&old) && !record.outdated);
    ana.leave().await;
}

/// Viewers turn everyone with an old link away, because they cannot pass on the new one.
#[tokio::test(flavor = "multi_thread")]
async fn a_keeper_that_is_to_stay_gets_over_being_turned_away_by_a_viewer() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Before");
    let vera = Member::join(ana.link_for(Role::Viewer).invite).await;
    let mut link = ana.link();
    link.invite.peers = vec![vera.node.addr()];
    let name = watch::Sender::new("attic".to_owned());
    let start = |record| {
        Board::start(board::Settings {
            folder: folder.path().to_owned(),
            record,
            budget: Budget::new(folder.path().to_owned(), 1_000_000),
            name: name.subscribe(),
            visits: Visits::default(),
            lookup: public_lookup(),
        })
    };
    let board = start(Record::new(&link, String::new()));
    until("the board is here", async || {
        (board.status().title == "Before").then_some(())
    })
    .await;
    let mut record = board.stop().await;
    let everyone = ana.node.members().iter().map(|member| member.id).collect();
    replace_link(&ana, everyone).await;
    ana.set_title("After");
    until("Vera has the new link", async || {
        (vera.title() == "After").then_some(())
    })
    .await;

    // Only the viewer can be found at first.
    record.peers = vec![vera.node.addr()];
    let board = start(record);
    until("the viewer turns the keeper away", async || {
        (board.status().state == State::Outdated).then_some(())
    })
    .await;
    let mut record = board.stop().await;
    record.peers.push(ana.node.addr());
    let board = start(record);
    until("the keeper is back", async || {
        let status = board.status();
        (status.title == "After" && status.state == State::Online).then_some(())
    })
    .await;
    let record = board.stop().await;
    assert!(!record.outdated);
    vera.leave().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn viewers_change_nothing() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Kept as it is");
    let (keeper, ..) = keeper_of(&ana, &ana.link(), folder.path()).await;
    let vera = Member::join(ana.link_for(Role::Viewer).invite).await;
    until("Vera has the board", async || {
        (vera.title() == "Kept as it is").then_some(())
    })
    .await;
    until("Vera is with the keeper", async || {
        (vera.others.lock().expect("others").len() == 1).then_some(())
    })
    .await;
    // As with a modified program: nothing on her side stops her.
    vera.set_title("Vera was here");
    // Messages from one member keep their order, so once this is known the other was read.
    let state = br#"{"user":{"name":"Vera"}}"#;
    let presence = [&[1, 7, 1, state.len() as u8], &state[..]].concat();
    vera.send(&Message::Presence(presence.into()));
    until("the keeper has read on", async || {
        (status(&keeper).await.people == ["Vera"]).then_some(())
    })
    .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(status(&keeper).await.title, "Kept as it is");
    vera.leave().await;
    keeper.close().await;
    ana.leave().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_look_only_link_makes_a_copy_until_one_that_can_edit_is_added() {
    let folder = tempfile::tempdir().expect("folder");
    let ana = Member::start_board().await;
    ana.set_title("Exhibition");
    let look_only = ana.link_for(Role::Viewer);
    let (keeper, id, _) = keeper_of(&ana, &look_only, folder.path()).await;
    let problems = status(&keeper).await.problems;
    assert!(problems[0].contains("may only look"), "{problems:?}");
    // Nobody can get more out of the keeper than went in.
    assert_eq!(key_of(&keeper, &id).await.role(), Role::Viewer);

    let added = keeper.add(&ana.link(), "").await.expect("adds");
    assert_eq!((added.id.as_str(), added.new), (id.as_str(), false));
    assert_eq!(key_of(&keeper, &id).await.role(), Role::Editor);
    ana.set_title("Exhibition, room two");
    let status = has_all(&keeper, "Exhibition, room two", 0).await;
    assert_eq!(status.problems, Vec::<String>::new());
    // A link that gives less takes nothing away.
    keeper.add(&look_only, "").await.expect("knows it");
    assert_eq!(key_of(&keeper, &id).await.role(), Role::Editor);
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
