//! The keeper's place in a board's room.
//!
//! Everything about invites, membership and what someone may do goes through
//! here, so that the rest of the keeper does not depend on how rooms work.

use std::sync::Mutex;

pub use fire_moss_net::{AssetError, SpawnError};
use fire_moss_net::{Node, NodeConfig, NodeEvent, RelayChoice, RoomSecret, SendError};
use iroh::{EndpointAddr, EndpointId, SecretKey};
use iroh_blobs::{Hash, api::Store};

use crate::{
    link::Route,
    protocol::{Announcer, Keeping, Message},
};

/// n0's address lookup, which the browsers use as well.
const LOOKUP: &str = "https://dns.iroh.link/pkarr";

pub struct RoomConfig {
    pub key: SecretKey,
    pub secret: RoomSecret,
    /// Members to look for first.
    pub peers: Vec<EndpointAddr>,
    pub route: Route,
    pub store: Store,
}

#[derive(Debug)]
pub enum Event {
    Online(bool),
    Joined(EndpointId),
    Left(EndpointId),
    Message(EndpointId, Message),
    /// Someone could not join because too many are here.
    Full,
}

pub struct Room {
    node: Node,
    route: Route,
    announcer: Mutex<Announcer>,
}

impl Room {
    pub async fn join(config: RoomConfig) -> Result<Self, SpawnError> {
        let RoomConfig {
            key,
            secret,
            peers,
            route,
            store,
        } = config;
        let node = Node::spawn(NodeConfig {
            secret_key: key,
            room: secret,
            bootstrap: peers,
            relay: match &route.relay {
                Some(url) => RelayChoice::Custom(url.clone()),
                None if route.isolated => RelayChoice::Disabled,
                None => RelayChoice::Public,
            },
            lookup_service: (!route.isolated)
                .then(|| LOOKUP.parse().expect("the address is a valid one")),
            store: Some(store),
        })
        .await?;
        Ok(Self {
            node,
            route,
            announcer: Mutex::default(),
        })
    }

    /// Waits for what happens next. `None` means that the connection is over.
    pub async fn next(&self) -> Option<Event> {
        loop {
            match self.node.next_event().await? {
                NodeEvent::Online(online) => return Some(Event::Online(online)),
                NodeEvent::PeerUp { peer, .. } => return Some(Event::Joined(peer)),
                NodeEvent::PeerDown(peer) => return Some(Event::Left(peer)),
                NodeEvent::RoomFull => return Some(Event::Full),
                NodeEvent::Message { peer, data } => {
                    if let Some(message) = Message::decode(&data) {
                        return Some(Event::Message(peer, message));
                    }
                }
                // Only voices.
                NodeEvent::Datagram { .. } => {}
            }
        }
    }

    /// Whether changes from this member count.
    pub fn may_edit(&self, _peer: EndpointId) -> bool {
        // Everyone who has the invite may edit.
        true
    }

    /// Sends to one member, or to all.
    pub fn send(&self, to: Option<EndpointId>, message: &Message) -> Result<(), SendError> {
        self.node.send(to, message.encode())
    }

    /// Tells one member, or all, that a keeper is here.
    pub fn announce(&self, to: Option<EndpointId>, keeping: &Keeping) -> Result<(), SendError> {
        let message = self
            .announcer
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .announce(keeping);
        self.send(to, &message)
    }

    /// The members that are here, for finding the board again.
    pub fn members(&self) -> Vec<EndpointAddr> {
        self.node.peer_addrs()
    }

    /// Looks for members again. Without the lookup service nothing else would,
    /// for example when the computer wakes up.
    pub fn look_for(&self, members: Vec<EndpointAddr>) {
        if self.route.isolated {
            // Nothing is lost if it fails: this is repeated.
            let _ = self.node.introduce(members);
        }
    }

    pub async fn file_size(&self, hash: Hash) -> Result<u64, AssetError> {
        self.node.asset_size(hash).await
    }

    /// Copies a file from a member into the store.
    pub async fn copy_file(&self, hash: Hash, size: u64) -> Result<(), AssetError> {
        self.node.store_asset(hash, size, |_| {}).await
    }

    /// An invite that names us and members who are here.
    pub fn invite(&self) -> fire_moss_net::Invite {
        self.node.invite()
    }

    /// Leaves, and closes the store.
    pub async fn leave(&self) {
        self.node.shutdown().await;
    }
}
