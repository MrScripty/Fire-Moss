//! Runs real iroh endpoints on loopback, without relays or lookup services.

// Not every test program uses all of this.
#![allow(dead_code)]

use std::{collections::HashSet, time::Duration};

use bytes::Bytes;
use fire_moss_net::{Node, NodeConfig, NodeEvent, RelayChoice, RoomKey, RoomMemory};
use iroh::{EndpointAddr, EndpointId, SecretKey};
use tokio::time::timeout;

pub const WAIT: Duration = Duration::from_secs(20);

pub async fn join(key: impl Into<RoomKey>, bootstrap: Vec<EndpointAddr>) -> Node {
    join_as(SecretKey::generate(), key, bootstrap).await
}

pub async fn join_as(
    identity: SecretKey,
    key: impl Into<RoomKey>,
    bootstrap: Vec<EndpointAddr>,
) -> Node {
    return_as(identity, key, RoomMemory::default(), bootstrap).await
}

/// Like someone who was in the room before.
pub async fn return_as(
    identity: SecretKey,
    key: impl Into<RoomKey>,
    memory: RoomMemory,
    bootstrap: Vec<EndpointAddr>,
) -> Node {
    Node::spawn(NodeConfig {
        secret_key: identity,
        room: key.into(),
        memory,
        bootstrap,
        relay: RelayChoice::Disabled,
        lookup_service: None,
        store: None,
    })
    .await
    .expect("node starts")
}

/// Waits for an event matching `want`, skipping others.
pub async fn wait_for<T>(node: &Node, mut want: impl FnMut(NodeEvent) -> Option<T>) -> T {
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

pub async fn wait_up(node: &Node, peers: impl IntoIterator<Item = EndpointId>) {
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

pub async fn wait_message(node: &Node) -> (EndpointId, Bytes) {
    wait_for(node, |event| match event {
        NodeEvent::Message { peer, data, .. } => Some((peer, data)),
        _ => None,
    })
    .await
}
