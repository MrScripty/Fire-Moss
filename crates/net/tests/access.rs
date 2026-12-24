//! What members may do, and how someone is shut out.

mod common;

use std::time::Duration;

use bytes::Bytes;
use common::{WAIT, join, join_as, return_as, wait_for, wait_message, wait_up};
use fire_moss_net::{AssetError, Invite, Node, NodeEvent, ReplaceError, Role, RoomKey, RoomSecret};
use iroh::{EndpointId, SecretKey};
use tokio::time::timeout;

async fn role_of(node: &Node, id: EndpointId) -> Role {
    wait_for(node, |event| match event {
        NodeEvent::PeerUp { peer, role, .. } if peer == id => Some(role),
        _ => None,
    })
    .await
}

async fn moved(node: &Node) -> (EndpointId, Invite) {
    wait_for(node, |event| match event {
        NodeEvent::Moved { by, invite } => Some((by, invite)),
        _ => None,
    })
    .await
}

/// Follows moves until nothing has happened for a while, and returns the last.
async fn settled(node: &Node) -> RoomKey {
    let mut key = moved(node).await.1.key;
    while let Ok(Some(event)) = timeout(Duration::from_secs(2), node.next_event()).await {
        if let NodeEvent::Moved { invite, .. } = event {
            key = invite.key;
        }
    }
    key
}

/// Whether `node` hears that its link is no longer in use, instead of getting in.
async fn is_told_to_ask(node: &Node) {
    wait_for(node, |event| match event {
        NodeEvent::PeerUp { .. } => panic!("got in with a link that was replaced"),
        NodeEvent::Moved { .. } => panic!("was given the new link"),
        NodeEvent::LinkReplaced => Some(()),
        _ => None,
    })
    .await;
}

async fn assert_talking(a: &Node, b: &Node) {
    a.send(Some(b.id()), Bytes::from_static(b"still here"))
        .expect("sends");
    assert_eq!(wait_message(b).await.0, a.id());
}

#[tokio::test(flavor = "multi_thread")]
async fn everyone_knows_who_may_edit() {
    let room = RoomSecret::generate();
    let editor = join(room.clone(), vec![]).await;
    let viewer = join(room.view_key(), vec![editor.addr()]).await;
    assert_eq!(role_of(&editor, viewer.id()).await, Role::Viewer);
    assert_eq!(role_of(&viewer, editor.id()).await, Role::Editor);
    let second = join(room.view_key(), vec![viewer.addr()]).await;
    assert_eq!(role_of(&viewer, second.id()).await, Role::Viewer);
    assert_eq!(role_of(&second, editor.id()).await, Role::Editor);

    viewer
        .send(Some(editor.id()), Bytes::from_static(b"hi"))
        .expect("sends");
    let role = wait_for(&editor, |event| match event {
        NodeEvent::Message { role, .. } => Some(role),
        _ => None,
    })
    .await;
    assert_eq!(role, Role::Viewer);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_viewer_can_only_pass_on_what_they_have() {
    let room = RoomSecret::generate();
    let editor = join(room.clone(), vec![]).await;
    let viewer = join(room.view_key(), vec![editor.addr()]).await;
    wait_up(&viewer, [editor.id()]).await;
    assert!(viewer.invite(Role::Editor).is_none());
    let invite = viewer.invite(Role::Viewer).expect("may look");
    assert_eq!(invite.key.role(), Role::Viewer);
    assert_eq!(invite.peers[0].id, editor.id(), "editors come first");
    let from_editor = editor.invite(Role::Viewer).expect("may look");
    assert_eq!(from_editor.key, invite.key);
    assert_eq!(
        viewer.replace_link(vec![editor.id()]),
        Err(ReplaceError::NotAnEditor)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn those_who_stay_carry_on_and_the_removed_cannot_return() {
    let room = RoomSecret::generate();
    let mallory_id = SecretKey::generate();
    let ana = join(room.clone(), vec![]).await;
    let ben = join(room.clone(), vec![ana.addr()]).await;
    let vera = join(room.view_key(), vec![ana.addr()]).await;
    let mallory = join_as(mallory_id.clone(), room.clone(), vec![ana.addr()]).await;
    wait_up(&ana, [ben.id(), vera.id(), mallory.id()]).await;
    wait_up(&ben, [ana.id(), vera.id(), mallory.id()]).await;
    wait_up(&vera, [ana.id(), ben.id(), mallory.id()]).await;

    ana.replace_link(vec![ben.id(), vera.id()]).expect("may");
    let (by, invite) = moved(&ana).await;
    assert_eq!(by, ana.id());
    assert_ne!(invite.key, room.clone().into());
    assert_eq!(moved(&ben).await, (ana.id(), invite.clone()));
    let (_, theirs) = moved(&vera).await;
    assert_eq!(Some(theirs.key), invite.key.lowered(Role::Viewer));

    // Everyone drops Mallory, and nobody else.
    for node in [&ana, &ben, &vera] {
        let gone = wait_for(node, |event| match event {
            NodeEvent::PeerDown(id) => Some(id),
            _ => None,
        })
        .await;
        assert_eq!(gone, mallory.id());
    }
    assert_talking(&ana, &ben).await;
    assert_talking(&ben, &vera).await;
    assert_talking(&vera, &ana).await;
    wait_for(&mallory, |event| match event {
        NodeEvent::Moved { .. } => panic!("the removed person got the new link"),
        NodeEvent::LinkReplaced => Some(()),
        _ => None,
    })
    .await;

    // Not under the same name, not under another, and through nobody.
    let addrs = vec![ana.addr(), ben.addr()];
    mallory.shutdown().await;
    let again = join_as(mallory_id, room.clone(), addrs.clone()).await;
    is_told_to_ask(&again).await;
    is_told_to_ask(&join(room.clone(), addrs.clone()).await).await;
    is_told_to_ask(&join(room.view_key(), addrs.clone()).await).await;

    // The new link works for newcomers.
    let cleo = join(invite.key, vec![ben.addr()]).await;
    wait_up(&cleo, [ana.id(), ben.id(), vera.id()]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_removed_person_can_be_invited_again() {
    let room = RoomSecret::generate();
    let identity = SecretKey::generate();
    let ana = join(room.clone(), vec![]).await;
    let ben = join_as(identity.clone(), room.clone(), vec![ana.addr()]).await;
    wait_up(&ana, [ben.id()]).await;
    ana.replace_link(vec![]).expect("may");
    let (_, invite) = moved(&ana).await;
    ben.shutdown().await;
    let ben = join_as(identity, invite.key, vec![ana.addr()]).await;
    wait_up(&ben, [ana.id()]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn someone_who_was_away_gets_the_new_link_from_anyone_who_knows() {
    let room = RoomSecret::generate();
    let [cleo_id, vera_id, ben_id] = [(); 3].map(|()| SecretKey::generate());
    let ana = join(room.clone(), vec![]).await;
    let ben = join_as(ben_id.clone(), room.clone(), vec![ana.addr()]).await;
    let cleo = join_as(cleo_id.clone(), room.clone(), vec![ana.addr()]).await;
    let vera = join_as(vera_id.clone(), room.view_key(), vec![ana.addr()]).await;
    wait_up(&ana, [ben.id(), cleo.id(), vera.id()]).await;
    let stay = vec![ben.id(), cleo.id(), vera.id()];
    cleo.shutdown().await;
    vera.shutdown().await;

    // Twice, so that they have missed more than one step.
    ana.replace_link(stay.clone()).expect("may");
    moved(&ben).await;
    ana.replace_link(stay).expect("may");
    let (_, invite) = moved(&ben).await;
    // Ben heard of it, restarted, and is the only one left.
    let memory = ben.memory();
    ben.shutdown().await;
    ana.shutdown().await;
    let ben = return_as(ben_id, invite.key.clone(), memory, vec![]).await;

    let cleo = join_as(cleo_id, room.clone(), vec![ben.addr()]).await;
    assert_eq!(moved(&cleo).await, (ana.id(), invite.clone()));
    wait_up(&cleo, [ben.id()]).await;
    assert_talking(&cleo, &ben).await;

    // A viewer gets what makes a viewer.
    let vera = join_as(vera_id, room.view_key(), vec![ben.addr()]).await;
    let (_, theirs) = moved(&vera).await;
    assert_eq!(Some(theirs.key), invite.key.lowered(Role::Viewer));
    wait_up(&vera, [ben.id()]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_viewer_who_finds_the_old_edit_link_does_not_get_the_new_one() {
    let room = RoomSecret::generate();
    let identity = SecretKey::generate();
    let ana = join(room.clone(), vec![]).await;
    let vera = join_as(identity.clone(), room.view_key(), vec![ana.addr()]).await;
    wait_up(&ana, [vera.id()]).await;
    let stay = vec![vera.id()];
    vera.shutdown().await;
    ana.replace_link(stay).expect("may");
    moved(&ana).await;
    is_told_to_ask(&join_as(identity, room, vec![ana.addr()]).await).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn two_people_replacing_at_once_end_up_together_without_those_they_removed() {
    // Who wins is random, so both cases come up.
    for _ in 0..4 {
        let room = RoomSecret::generate();
        let ana = join(room.clone(), vec![]).await;
        let ben = join(room.clone(), vec![ana.addr()]).await;
        let cleo = join(room.clone(), vec![ana.addr()]).await;
        let outs = [
            join(room.clone(), vec![ana.addr()]).await,
            join(room.clone(), vec![ana.addr()]).await,
        ];
        let all = [ana.id(), ben.id(), cleo.id(), outs[0].id(), outs[1].id()];
        for node in [&ana, &ben, &cleo] {
            wait_up(node, all.into_iter().filter(|id| *id != node.id())).await;
        }
        ana.replace_link(vec![ben.id(), cleo.id(), outs[1].id()])
            .expect("may");
        ben.replace_link(vec![ana.id(), cleo.id(), outs[0].id()])
            .expect("may");

        let keys = tokio::join!(settled(&ana), settled(&ben), settled(&cleo));
        assert_eq!(keys.0, keys.1);
        assert_eq!(keys.0, keys.2);
        for out in &outs {
            let mut last = RoomKey::from(room.clone());
            while let Ok(Some(event)) = timeout(Duration::from_secs(1), out.next_event()).await {
                if let NodeEvent::Moved { invite, .. } = event {
                    last = invite.key;
                }
            }
            assert_ne!(last, keys.0, "a removed person holds the current link");
        }
        assert_talking(&ana, &cleo).await;
        assert_talking(&cleo, &ben).await;
        assert_talking(&ben, &ana).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn joining_while_the_link_is_replaced_leaves_nobody_in_between() {
    for delay in [0, 1, 3, 10, 30] {
        let room = RoomSecret::generate();
        let ana = join(room.clone(), vec![]).await;
        let ben = join(room.clone(), vec![ana.addr()]).await;
        wait_up(&ana, [ben.id()]).await;
        let late = join(room.clone(), vec![ana.addr(), ben.addr()]).await;
        tokio::time::sleep(Duration::from_millis(delay)).await;
        ana.replace_link(vec![ben.id()]).expect("may");
        // Ana did not know of them, so in the end nobody has them.
        wait_for(&late, |event| match event {
            NodeEvent::Moved { .. } => panic!("got the new link without being named"),
            NodeEvent::LinkReplaced => Some(()),
            _ => None,
        })
        .await;
        moved(&ben).await;
        assert_talking(&ana, &ben).await;
        for node in [&ana, &ben] {
            let ids: Vec<EndpointId> = node.members().iter().map(|member| member.id).collect();
            assert!(!ids.contains(&late.id()));
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_removed_person_gets_no_more_files() {
    let room = RoomSecret::generate();
    let ana = join(room.clone(), vec![]).await;
    let ben = join(room.clone(), vec![ana.addr()]).await;
    wait_up(&ana, [ben.id()]).await;
    wait_up(&ben, [ana.id()]).await;
    // Opens a connection for files, which could outlive the membership.
    let first = ana.add_asset(Bytes::from_static(b"first")).await;
    ben.fetch_asset(first.expect("stores"), 100, |_| {})
        .await
        .expect("fetches");
    let second = ana.add_asset(Bytes::from_static(b"second")).await;
    ana.replace_link(vec![]).expect("may");
    wait_for(&ben, |event| {
        matches!(event, NodeEvent::PeerDown(_)).then_some(())
    })
    .await;
    let fetched = timeout(WAIT, ben.fetch_asset(second.expect("stores"), 100, |_| {})).await;
    assert!(matches!(fetched, Ok(Err(AssetError::Unavailable))));
}
