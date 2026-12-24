//! A member of a board that behaves like the browser does.

#![allow(dead_code, reason = "each test file uses a part of it")]

pub mod services;

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use fire_moss_keeper::{
    document::Document,
    link::{Link, Route},
    protocol::{Message, Who, decode_presence},
};
use fire_moss_net::{
    Invite, Node, NodeConfig, NodeEvent, RelayChoice, Role, RoomMemory, RoomSecret,
};
use iroh::{EndpointId, SecretKey};
use iroh_blobs::Hash;
use services::Services;
use tokio::task::JoinHandle;
use url::Url;
use yrs::{Doc, Map, ReadTxn, Transact, WriteTxn};

pub const WAIT: Duration = Duration::from_secs(40);

pub async fn until<T>(what: &str, mut look: impl AsyncFnMut() -> Option<T>) -> T {
    let end = Instant::now() + WAIT;
    loop {
        if let Some(found) = look().await {
            return found;
        }
        assert!(Instant::now() < end, "waited too long until {what}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

pub struct Member {
    pub node: Arc<Node>,
    pub document: Arc<Mutex<Document>>,
    /// Who else said who they are, with their address in the room.
    pub others: Arc<Mutex<Vec<(EndpointId, Who)>>>,
    task: JoinHandle<()>,
}

impl Member {
    /// Reaches only those whose address is in the invite.
    pub async fn join(invite: Invite) -> Self {
        Self::enter(invite, RelayChoice::Disabled, None).await
    }

    /// Finds others like on the published site, but with services of its own.
    pub async fn join_through(services: &Services, invite: Invite) -> Self {
        let relay = RelayChoice::Custom(services.relay.clone());
        Self::enter(invite, relay, Some(services.lookup.clone())).await
    }

    async fn enter(invite: Invite, relay: RelayChoice, lookup_service: Option<Url>) -> Self {
        let config = NodeConfig {
            secret_key: SecretKey::generate(),
            room: invite.key,
            memory: RoomMemory::default(),
            bootstrap: invite.peers,
            relay,
            lookup_service,
            store: None,
        };
        let node = Arc::new(Node::spawn(config).await.expect("a member starts"));
        let document = Arc::new(Mutex::new(Document::new()));
        let others = Arc::new(Mutex::new(Vec::new()));
        let task = tokio::spawn(take_part(node.clone(), document.clone(), others.clone()));
        Self {
            node,
            document,
            others,
            task,
        }
    }

    pub async fn start_board() -> Self {
        Self::join(Invite::new(RoomSecret::generate(), [])).await
    }

    pub fn link(&self) -> Link {
        self.link_for(Role::Editor)
    }

    pub fn link_for(&self, role: Role) -> Link {
        Link {
            page: "https://mrscripty.github.io/Fire-Moss/"
                .parse()
                .expect("an address"),
            invite: self.node.invite(role).expect("may give that away"),
            route: Route {
                relay: None,
                isolated: true,
            },
        }
    }

    /// Changes the board, and tells the others.
    pub fn edit(&self, edit: impl FnOnce(&mut yrs::TransactionMut)) {
        let doc = Doc::new();
        let mut document = self.document.lock().expect("a document");
        let state = document.state();
        {
            use yrs::updates::decoder::Decode;
            let state = yrs::Update::decode_v1(&state).expect("reads");
            doc.transact_mut().apply_update(state).expect("applies");
        }
        let before = doc.transact().state_vector();
        edit(&mut doc.transact_mut());
        let update = doc.transact().encode_state_as_update_v1(&before);
        document.apply(&update).expect("applies");
        self.send(&Message::SyncUpdate(update.into()));
    }

    pub fn set_title(&self, title: &str) {
        self.edit(|txn| {
            let meta = txn.get_or_insert_map("meta");
            meta.insert(txn, "title", title);
        });
    }

    /// Adds a file and an item that refers to it.
    pub async fn add_file(&self, content: Vec<u8>) -> Hash {
        let hash = self.node.add_asset(content.into()).await;
        let hash = hash.expect("adds a file");
        self.refer_to(hash);
        hash
    }

    pub fn refer_to(&self, hash: Hash) {
        self.edit(|txn| {
            let items = txn.get_or_insert_map("items");
            let item = items.insert(txn, hash.to_hex(), yrs::MapPrelim::default());
            item.insert(txn, "asset", hash.to_hex());
        });
    }

    pub fn send(&self, message: &Message) {
        self.node.send(None, message.encode()).expect("sends");
    }

    pub fn title(&self) -> String {
        self.document.lock().expect("a document").title()
    }

    pub async fn leave(self) {
        self.node.shutdown().await;
        self.task.abort();
    }
}

async fn take_part(
    node: Arc<Node>,
    document: Arc<Mutex<Document>>,
    others: Arc<Mutex<Vec<(EndpointId, Who)>>>,
) {
    let send = |peer, message: Message| {
        // Whoever left meanwhile does not need it.
        let _ = node.send(Some(peer), message.encode());
    };
    while let Some(event) = node.next_event().await {
        match event {
            NodeEvent::PeerUp { peer, .. } => {
                let snapshot = document.lock().expect("a document").snapshot();
                send(peer, Message::SyncState(snapshot.into()));
            }
            NodeEvent::PeerDown(gone) => {
                others
                    .lock()
                    .expect("others")
                    .retain(|(peer, _)| *peer != gone);
            }
            NodeEvent::Message { peer, data, .. } => match Message::decode(&data) {
                Some(Message::SyncUpdate(update)) => {
                    let taken = document.lock().expect("a document").apply(&update);
                    taken.expect("a change that can be read");
                }
                Some(Message::SyncState(snapshot)) => {
                    let missing = document.lock().expect("a document").missing_from(&snapshot);
                    if let Some(update) = missing.expect("a snapshot that can be read") {
                        send(peer, Message::SyncUpdate(update.into()));
                    }
                }
                Some(Message::Presence(presence)) => {
                    if let Some(who) = decode_presence(&presence) {
                        let mut others = others.lock().expect("others");
                        others.retain(|(known, _)| *known != peer);
                        others.push((peer, who));
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
}
