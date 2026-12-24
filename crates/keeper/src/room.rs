//! The keeper's place in a board's room.
//!
//! Everything about invites, membership and what someone may do goes through
//! here, so that the rest of the keeper does not depend on how rooms work.

use std::{collections::HashSet, sync::Mutex};

pub use fire_moss_net::{AssetError, SpawnError};
use fire_moss_net::{
    Invite, Node, NodeConfig, NodeEvent, RelayChoice, Role, RoomKey, RoomMemory, SendError,
};
use iroh::{EndpointAddr, EndpointId, SecretKey};
use iroh_blobs::{Hash, api::Store};
use tracing::debug;
use url::Url;

use crate::{
    link::Route,
    protocol::{Announcer, Keeping, Message},
};

/// n0's address lookup, which the browsers use as well. Editors also leave word
/// there who is in the room, so that any link to it leads to them.
pub fn public_lookup() -> Url {
    let lookup = "https://dns.iroh.link/pkarr".parse();
    lookup.expect("the address is a valid one")
}

/// What makes us a member. Both parts belong together, and contain secrets.
#[derive(Clone, PartialEq, Eq)]
pub struct Membership {
    pub key: RoomKey,
    /// Who else is one, and the keys from before the link was replaced.
    pub memory: RoomMemory,
}

pub struct RoomConfig {
    pub key: SecretKey,
    pub membership: Membership,
    /// Members to look for first.
    pub peers: Vec<EndpointAddr>,
    pub route: Route,
    /// Not used when the route is isolated.
    pub lookup: Url,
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
    /// The link was replaced, and we are to stay. See [`Room::membership`].
    Moved,
    /// Someone says that the link was replaced, and that they may not tell us
    /// the new one. Only editors can, so another member still might.
    Outdated,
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
            membership,
            peers,
            route,
            lookup,
            store,
        } = config;
        let node = Node::spawn(NodeConfig {
            secret_key: key,
            room: membership.key,
            memory: membership.memory,
            bootstrap: peers,
            relay: match &route.relay {
                Some(url) => RelayChoice::Custom(url.clone()),
                None if route.isolated => RelayChoice::Disabled,
                None => RelayChoice::Public,
            },
            lookup_service: (!route.isolated).then_some(lookup),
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
                NodeEvent::Moved { .. } => return Some(Event::Moved),
                NodeEvent::LinkReplaced => return Some(Event::Outdated),
                NodeEvent::Message { peer, role, data } => match Message::decode(&data) {
                    // Nobody else holds back a viewer with a modified program.
                    Some(message) if message.changes_board() && role != Role::Editor => {
                        debug!(peer = %peer.fmt_short(), "ignored a change by a viewer");
                    }
                    Some(message) => return Some(Event::Message(peer, message)),
                    None => {}
                },
                // Only voices.
                NodeEvent::Datagram { .. } => {}
            }
        }
    }

    /// Whether others take the board from us.
    pub fn may_edit(&self) -> bool {
        self.node.role() == Role::Editor
    }

    /// What to remember for joining again.
    pub fn membership(&self) -> Membership {
        loop {
            let key = self.own_invite().key;
            let memory = self.node.memory();
            // The link may be replaced between the two.
            if self.own_invite().key == key {
                return Membership { key, memory };
            }
        }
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
        let belong = self.belong();
        let mut here = self.node.peer_addrs();
        here.retain(|peer| belong.contains(&peer.id));
        here
    }

    /// Everyone who has not been shut out, whether or not they are here.
    pub fn belong(&self) -> HashSet<EndpointId> {
        let members = self.node.members();
        members.into_iter().map(|member| member.id).collect()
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

    /// An invite that names us and members who are here. It lets others do
    /// what we may do.
    pub fn own_invite(&self) -> Invite {
        let invite = self.node.invite(self.node.role());
        invite.expect("everyone may give away as much as they have")
    }

    /// Leaves, and closes the store.
    pub async fn leave(&self) {
        self.node.shutdown().await;
    }
}
