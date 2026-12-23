//! Runs real iroh endpoints on loopback, without relays or lookup services.

use std::{collections::HashSet, time::Duration};

use bytes::Bytes;
use fire_moss_net::{AssetError, Node, NodeConfig, NodeEvent, RelayChoice, RoomSecret};
use iroh::{EndpointAddr, EndpointId, SecretKey};
use iroh_blobs::Hash;
use tokio::time::timeout;

const WAIT: Duration = Duration::from_secs(20);

async fn join(room: &RoomSecret, bootstrap: Vec<EndpointAddr>) -> Node {
    join_as(SecretKey::generate(), room, bootstrap).await
}

async fn join_as(key: SecretKey, room: &RoomSecret, bootstrap: Vec<EndpointAddr>) -> Node {
    Node::spawn(NodeConfig {
        secret_key: key,
        room: room.clone(),
        bootstrap,
        relay: RelayChoice::Disabled,
        lookup_service: None,
    })
    .await
    .expect("node starts")
}

/// Waits for an event matching `want`, skipping others.
async fn wait_for<T>(node: &Node, mut want: impl FnMut(NodeEvent) -> Option<T>) -> T {
    timeout(WAIT, async {
        loop {
            let event = node.next_event().await.expect("node is running");
            if let Some(found) = want(event) {
                return found;
            }
        }
    })
    .await
    .expect("event arrives in time")
}

async fn wait_up(node: &Node, peers: impl IntoIterator<Item = EndpointId>) {
    let mut missing: HashSet<EndpointId> = peers.into_iter().collect();
    wait_for(node, |event| {
        match event {
            NodeEvent::PeerUp { peer: id, .. } => missing.remove(&id),
            NodeEvent::PeerDown(id) => missing.insert(id),
            _ => false,
        };
        missing.is_empty().then_some(())
    })
    .await;
}

async fn wait_message(node: &Node) -> (EndpointId, Bytes) {
    wait_for(node, |event| match event {
        NodeEvent::Message { peer, data } => Some((peer, data)),
        _ => None,
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn members_find_each_other_through_one_peer() {
    let room = RoomSecret::generate();
    let a = join(&room, vec![]).await;
    let b = join(&room, vec![a.addr()]).await;
    wait_up(&b, [a.id()]).await;
    // C only knows A and must learn about B from it.
    let c = join(&room, vec![a.addr()]).await;
    wait_up(&c, [a.id(), b.id()]).await;
    wait_up(&a, [b.id(), c.id()]).await;
    wait_up(&b, [c.id()]).await;

    c.send(None, Bytes::from_static(b"hello")).expect("sends");
    assert_eq!(
        wait_message(&a).await,
        (c.id(), Bytes::from_static(b"hello"))
    );
    assert_eq!(
        wait_message(&b).await,
        (c.id(), Bytes::from_static(b"hello"))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn simultaneous_dials_settle_on_one_working_connection() {
    for _ in 0..5 {
        let room = RoomSecret::generate();
        let a = join(&room, vec![]).await;
        let b = join(&room, vec![a.addr()]).await;
        // A is told about B while B is already dialling.
        let a2 = join(&room, vec![a.addr(), b.addr()]).await;
        let b2 = join(&room, vec![a2.addr(), b.addr()]).await;
        wait_up(&a2, [a.id(), b.id(), b2.id()]).await;
        wait_up(&b2, [a.id(), b.id(), a2.id()]).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        a2.send(Some(b2.id()), Bytes::from_static(b"x"))
            .expect("sends");
        assert_eq!(wait_message(&b2).await.0, a2.id());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn large_messages_arrive_whole_and_in_order() {
    let room = RoomSecret::generate();
    let a = join(&room, vec![]).await;
    let b = join(&room, vec![a.addr()]).await;
    wait_up(&b, [a.id()]).await;
    let big: Bytes = (0..5_000_000u32).map(|i| i as u8).collect();
    b.send(None, big.clone()).expect("sends");
    b.send(None, Bytes::from_static(b"after")).expect("sends");
    assert_eq!(wait_message(&a).await.1, big);
    assert_eq!(wait_message(&a).await.1, Bytes::from_static(b"after"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stranger_with_another_secret_is_turned_away() {
    let a = join(&RoomSecret::generate(), vec![]).await;
    let stranger = join(&RoomSecret::generate(), vec![a.addr()]).await;
    for node in [&a, &stranger] {
        let joined = timeout(Duration::from_secs(3), async {
            loop {
                if let Some(NodeEvent::PeerUp { .. }) = node.next_event().await {
                    return;
                }
            }
        })
        .await;
        assert!(joined.is_err(), "a stranger must not become a peer");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn assets_are_fetched_by_members_and_verified() {
    let room = RoomSecret::generate();
    let a = join(&room, vec![]).await;
    let data: Bytes = (0..3_000_000u32).map(|i| (i * 7) as u8).collect();
    let hash = a.add_asset(data.clone()).await.expect("stores");

    let b = join(&room, vec![a.addr()]).await;
    wait_up(&b, [a.id()]).await;
    let mut seen = 0;
    let got = b
        .fetch_asset(hash, 10_000_000, |bytes| seen = bytes)
        .await
        .expect("fetches");
    assert_eq!(got, data);
    assert!(seen > 0, "progress is reported");

    // Having fetched it, B can now serve it on its own.
    a.shutdown().await;
    let c = join(&room, vec![b.addr()]).await;
    wait_up(&c, [b.id()]).await;
    let got = c.fetch_asset(hash, 10_000_000, |_| {}).await;
    assert_eq!(got.expect("fetches"), data);
}

#[tokio::test(flavor = "multi_thread")]
async fn asset_failures_are_reported() {
    let room = RoomSecret::generate();
    let a = join(&room, vec![]).await;
    let hash = Hash::new(b"nobody has this");
    let alone = a.fetch_asset(hash, 1000, |_| {}).await;
    assert!(matches!(alone, Err(AssetError::Unavailable)));

    let big = Bytes::from(vec![1; 2_000_000]);
    let b = join(&room, vec![a.addr()]).await;
    let big = b.add_asset(big).await.expect("stores");
    wait_up(&a, [b.id()]).await;
    let missing = a.fetch_asset(hash, 1000, |_| {}).await;
    assert!(matches!(missing, Err(AssetError::Unavailable)));
    let too_large = a.fetch_asset(big, 1000, |_| {}).await;
    assert!(matches!(too_large, Err(AssetError::TooLarge(1000))));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_restarted_peer_replaces_its_old_connection() {
    let room = RoomSecret::generate();
    let key = SecretKey::generate();
    let a = join(&room, vec![]).await;
    let b = join_as(key.clone(), &room, vec![a.addr()]).await;
    wait_up(&a, [b.id()]).await;
    wait_up(&b, [a.id()]).await;
    b.shutdown().await;
    wait_for(&a, |event| {
        matches!(event, NodeEvent::PeerDown(_)).then_some(())
    })
    .await;
    let b = join_as(key, &room, vec![a.addr()]).await;
    wait_up(&a, [b.id()]).await;
    wait_up(&b, [a.id()]).await;
    b.send(None, Bytes::from_static(b"back")).expect("sends");
    assert_eq!(wait_message(&a).await.1, Bytes::from_static(b"back"));
}

#[tokio::test(flavor = "multi_thread")]
async fn invites_name_connected_members() {
    let room = RoomSecret::generate();
    let a = join(&room, vec![]).await;
    let b = join(&room, vec![a.addr()]).await;
    wait_up(&b, [a.id()]).await;
    let named: Vec<EndpointId> = b.invite().peers.iter().map(|p| p.id).collect();
    assert_eq!(named, [b.id(), a.id()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_for_a_replaced_connection_are_not_delivered_on_the_new_one() {
    let room = RoomSecret::generate();
    let key = SecretKey::generate();
    let a = join(&room, vec![]).await;
    let old = join_as(key.clone(), &room, vec![a.addr()]).await;
    wait_up(&a, [old.id()]).await;
    old.shutdown().await;
    let new = join_as(key, &room, vec![a.addr()]).await;
    wait_up(&new, [a.id()]).await;

    // Broadcasts get through once A has switched to the new connection, which
    // A's caller has not heard about yet.
    let ping = Bytes::from_static(b"ping");
    timeout(WAIT, async {
        loop {
            a.send(None, ping.clone()).expect("sends");
            if timeout(Duration::from_millis(100), wait_message(&new))
                .await
                .is_ok()
            {
                break;
            }
        }
    })
    .await
    .expect("connection is replaced");

    a.send(Some(new.id()), Bytes::from_static(b"stale"))
        .expect("sends");
    wait_up(&a, [new.id()]).await;
    a.send(Some(new.id()), Bytes::from_static(b"fresh"))
        .expect("sends");
    let received = wait_for(&new, |event| match event {
        NodeEvent::Message { data, .. } if data != ping => Some(data),
        _ => None,
    })
    .await;
    assert_eq!(received, Bytes::from_static(b"fresh"));
}
