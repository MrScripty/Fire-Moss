//! A running member of a room.

use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::Duration,
};

use bytes::Bytes;
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey, Watcher,
    address_lookup::{PkarrRelayClient, memory::MemoryLookup},
    endpoint::presets,
    protocol::Router,
};
use iroh_blobs::{
    ALPN as BLOBS_ALPN, BlobsProtocol, Hash,
    api::{
        Store,
        downloader::{DownloadProgressItem, Downloader},
    },
    get::request::get_verified_size,
    store::mem::MemStore,
};
use n0_future::{
    StreamExt,
    task::{AbortOnDropHandle, spawn},
    time::timeout,
};
use tokio::sync::{mpsc, watch};
use url::Url;

use crate::{
    gate::{Members, MembersOnly},
    membership::{Member, Membership, RoomMemory},
    mesh::{Command, Mesh, MeshProtocol, Target},
    rendezvous::Rendezvous,
    room::{Invite, Role, RoomKey},
    wire::{MAX_FRAME, MESH_ALPN},
};

const EVENT_QUEUE: usize = 4096;
const COMMAND_QUEUE: usize = 4096;
/// Give up on an asset when no bytes arrive for this long.
const ASSET_STALL: Duration = Duration::from_secs(30);
/// Join without a relay when none answers for this long.
#[cfg(not(target_family = "wasm"))]
const HOME_RELAY_TIMEOUT: Duration = Duration::from_secs(10);
/// Give up on asking one member how large an asset is.
const SIZE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Debug)]
pub enum RelayChoice {
    /// n0's public relays: free, rate limited, no uptime promise.
    Public,
    Custom(RelayUrl),
    /// Direct connections only. Not possible in browsers; used by tests.
    Disabled,
}

#[derive(Clone, Debug)]
pub struct NodeConfig {
    pub secret_key: SecretKey,
    /// Decides what we may do: everybody else holds us to it.
    pub room: RoomKey,
    /// What [`Node::memory`] returned for this room last time, or the default.
    pub memory: RoomMemory,
    /// Members to dial immediately.
    pub bootstrap: Vec<EndpointAddr>,
    pub relay: RelayChoice,
    /// pkarr service used to look up endpoints and find room members.
    pub lookup_service: Option<Url>,
    /// Where assets are kept, or `None` to keep them in memory. The node shuts
    /// the store down with itself.
    pub store: Option<Store>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NodeEvent {
    /// Whether a relay is reachable, i.e. whether others can find us.
    Online(bool),
    /// Always precedes messages from that peer.
    PeerUp {
        peer: EndpointId,
        /// Tells successive connections to the same peer apart.
        link: usize,
        /// What the peer has proven that it may do.
        role: Role,
    },
    PeerDown(EndpointId),
    /// Reliable and in order per peer.
    ///
    /// Whether a sender may do what a message asks for is up to the receiver:
    /// anything that changes the room must be ignored unless `role` is
    /// [`Role::Editor`]. Nothing else stops a viewer with a modified program.
    Message {
        peer: EndpointId,
        role: Role,
        data: Bytes,
    },
    /// May be lost or reordered.
    Datagram {
        peer: EndpointId,
        data: Bytes,
    },
    /// Someone was turned away because the room is at capacity.
    RoomFull,
    /// An editor (perhaps we) replaced the link. The node continues under the
    /// new key by itself, with its connections. Store `invite`, which has the
    /// same role as before, and [`Node::memory`] in place of the old ones.
    Moved {
        /// Who did it, as far as we were told.
        by: EndpointId,
        invite: Invite,
    },
    /// Someone says that our link was replaced, and that they may not tell us
    /// the new one. Changes made from here on do not reach the others.
    LinkReplaced,
}

#[derive(Debug, thiserror::Error)]
#[error("could not start networking: {0}")]
pub struct SpawnError(String);

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum SendError {
    #[error("message is larger than {MAX_FRAME} bytes")]
    TooLarge,
    #[error("too many messages are waiting to be sent")]
    Congested,
    #[error("the node has shut down")]
    Closed,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ReplaceError {
    #[error("only someone who can edit can replace the link")]
    NotAnEditor,
    #[error(transparent)]
    Send(#[from] SendError),
}

#[derive(Debug, thiserror::Error)]
pub enum AssetError {
    #[error("not a valid asset id")]
    InvalidHash,
    #[error("nobody who is online has this file")]
    Unavailable,
    #[error("the file is larger than the allowed {0} bytes")]
    TooLarge(u64),
    #[error("asset storage failed: {0}")]
    Store(String),
}

#[derive(Debug)]
pub struct Node {
    router: Router,
    membership: watch::Receiver<Membership>,
    blobs: Store,
    downloader: Downloader,
    commands: mpsc::Sender<Command>,
    events: tokio::sync::Mutex<mpsc::Receiver<NodeEvent>>,
    /// The connections the caller has been told about.
    links: Mutex<HashMap<EndpointId, usize>>,
    members: Members,
    addrs: watch::Receiver<Vec<EndpointAddr>>,
    /// Background work, stopped when the node shuts down or is dropped.
    tasks: Mutex<Vec<AbortOnDropHandle<()>>>,
}

impl Node {
    pub async fn spawn(config: NodeConfig) -> Result<Self, SpawnError> {
        let lookup = MemoryLookup::new();
        let relayed = !matches!(config.relay, RelayChoice::Disabled);
        let relay_mode = match config.relay {
            RelayChoice::Public => RelayMode::Default,
            RelayChoice::Custom(url) => RelayMode::custom([url]),
            RelayChoice::Disabled => RelayMode::Disabled,
        };
        #[cfg(not(target_family = "wasm"))]
        let relayed = !matches!(relay_mode, RelayMode::Disabled);
        let mut builder = match &config.lookup_service {
            Some(url) => Endpoint::builder(presets::Minimal)
                .address_lookup(iroh::address_lookup::PkarrPublisher::builder(url.clone()))
                .address_lookup(iroh::address_lookup::PkarrResolver::builder(url.clone())),
            None => Endpoint::builder(presets::Minimal),
        };
        builder = builder
            .secret_key(config.secret_key)
            .relay_mode(relay_mode)
            .address_lookup(lookup.clone());
        let endpoint = builder
            .bind()
            .await
            .map_err(|err| SpawnError(format!("{err:#}")))?;
        // Members remember the address we give them when we meet, and put it in
        // their invites. Outside a browser there is one from the start, but
        // without the relay, through which alone browsers can reach us.
        #[cfg(not(target_family = "wasm"))]
        if relayed {
            // Without a network, joining goes on and is retried by the mesh.
            let _ = timeout(HOME_RELAY_TIMEOUT, endpoint.online()).await;
        }

        let session = rand::random();
        let (commands, command_rx) = mpsc::channel(COMMAND_QUEUE);
        let (event_tx, events) = mpsc::channel(EVENT_QUEUE);
        let (members_tx, members) = watch::channel(HashMap::new());
        let (barred_tx, barred) = watch::channel(HashSet::new());
        let (membership_tx, membership) =
            watch::channel(Membership::new(config.room, config.memory));
        let (addrs_tx, addrs) = watch::channel(Vec::new());

        let blobs = config
            .store
            .unwrap_or_else(|| MemStore::new().as_ref().clone());
        let downloader = Downloader::new(&blobs, &endpoint);
        let router = Router::builder(endpoint.clone())
            .accept(
                MESH_ALPN,
                MeshProtocol::new(
                    endpoint.clone(),
                    membership.clone(),
                    session,
                    commands.clone(),
                ),
            )
            .accept(
                BLOBS_ALPN,
                MembersOnly {
                    inner: BlobsProtocol::new(&blobs, None),
                    members: members.clone(),
                    barred,
                },
            )
            .spawn();

        let mut tasks = Vec::new();
        let mesh = Mesh {
            endpoint: endpoint.clone(),
            relayed,
            membership: membership_tx,
            session,
            lookup,
            commands: command_rx,
            loopback: commands.clone(),
            events: event_tx.clone(),
            members: members_tx,
            barred: barred_tx,
            addrs: addrs_tx,
        };
        tasks.push(AbortOnDropHandle::new(spawn(mesh.run())));
        tasks.push(AbortOnDropHandle::new(spawn(report_online(
            endpoint.clone(),
            event_tx,
        ))));
        if let Some(url) = config.lookup_service {
            let rendezvous = Rendezvous {
                client: pkarr_client(&endpoint, url)?,
                membership: membership.clone(),
                local: endpoint.id(),
                members: members.clone(),
                commands: commands.clone(),
            };
            tasks.push(AbortOnDropHandle::new(spawn(rendezvous.run())));
        }
        if !config.bootstrap.is_empty() {
            commands
                .send(Command::Learned(config.bootstrap))
                .await
                .map_err(|_| SpawnError("mesh stopped".into()))?;
        }

        Ok(Self {
            router,
            membership,
            blobs,
            downloader,
            commands,
            events: tokio::sync::Mutex::new(events),
            links: Mutex::default(),
            members,
            addrs,
            tasks: Mutex::new(tasks),
        })
    }

    pub fn id(&self) -> EndpointId {
        self.router.endpoint().id()
    }

    pub fn addr(&self) -> EndpointAddr {
        self.router.endpoint().addr()
    }

    /// What we may do in the room.
    pub fn role(&self) -> Role {
        self.membership.borrow().key.role()
    }

    /// An invite for someone who may do what `role` says, or `None` when we may
    /// do less. It names us and a few connected members, so the link keeps
    /// working after any one of us leaves.
    pub fn invite(&self, role: Role) -> Option<Invite> {
        let key = self.membership.borrow().key.lowered(role)?;
        let peers = self.addrs.borrow().clone();
        let local = self.addr();
        let relayed = local.relay_urls().next().is_some();
        let addrs: Vec<EndpointAddr> = match self.role() {
            Role::Editor => [local].into_iter().chain(peers).collect(),
            // A newcomer gets nothing from us, so others come first.
            Role::Viewer => peers.into_iter().chain([local]).collect(),
        };
        let addrs = addrs.into_iter().map(|addr| {
            if relayed {
                without_ip_addresses(addr)
            } else {
                addr
            }
        });
        Some(Invite::new(key, addrs))
    }

    /// Everyone who proved membership under the current link, or was named when
    /// it was replaced, whether or not they are connected now.
    pub fn members(&self) -> Vec<Member> {
        self.membership.borrow().memory.members().to_vec()
    }

    /// Changes with every [`NodeEvent::PeerUp`] and [`NodeEvent::Moved`]. Store
    /// it as carefully as the invite: it contains earlier secrets.
    pub fn memory(&self) -> RoomMemory {
        self.membership.borrow().memory.clone()
    }

    /// Gives the room a new secret, which only we and those in `stay` get. The
    /// old link stops working, and everyone else is disconnected.
    ///
    /// Those in `stay` who are away get the new secret when they come back with
    /// the old one and the same endpoint id. Ids that are not in
    /// [`Self::members`] are ignored. Done when [`NodeEvent::Moved`] arrives.
    ///
    /// Nobody can be made to forget what they have received, and any other
    /// editor can do the same to us.
    pub fn replace_link(&self, stay: Vec<EndpointId>) -> Result<(), ReplaceError> {
        if self.role() != Role::Editor {
            return Err(ReplaceError::NotAnEditor);
        }
        Ok(self.command(Command::ReplaceLink { stay })?)
    }

    /// Where the connected members can be reached.
    pub fn peer_addrs(&self) -> Vec<EndpointAddr> {
        self.addrs.borrow().clone()
    }

    /// Next event, or `None` once the node has shut down.
    pub async fn next_event(&self) -> Option<NodeEvent> {
        let event = self.events.lock().await.recv().await;
        match &event {
            Some(NodeEvent::PeerUp { peer, link, .. }) => {
                lock(&self.links).insert(*peer, *link);
            }
            Some(NodeEvent::PeerDown(peer)) => {
                lock(&self.links).remove(peer);
            }
            _ => {}
        }
        event
    }

    /// Sends reliably to one peer, or to everyone when `to` is `None`.
    ///
    /// Messages to peers that are not connected are dropped: callers
    /// synchronise state whenever a peer comes up. For the same reason a
    /// message to one peer is dropped if its connection has been replaced and
    /// the caller has not received the matching [`NodeEvent::PeerUp`] yet.
    pub fn send(&self, to: Option<EndpointId>, data: Bytes) -> Result<(), SendError> {
        if data.len() > MAX_FRAME {
            return Err(SendError::TooLarge);
        }
        let to = match to {
            None => None,
            Some(peer) => match lock(&self.links).get(&peer) {
                Some(&link) => Some(Target { peer, link }),
                None => return Ok(()),
            },
        };
        self.command(Command::Send { to, data })
    }

    /// Sends without delivery guarantees, for data that is useless when late.
    pub fn send_datagram(&self, to: Option<EndpointId>, data: Bytes) -> Result<(), SendError> {
        self.command(Command::Datagram { to, data })
    }

    fn command(&self, command: Command) -> Result<(), SendError> {
        self.commands.try_send(command).map_err(|err| match err {
            mpsc::error::TrySendError::Full(_) => SendError::Congested,
            mpsc::error::TrySendError::Closed(_) => SendError::Closed,
        })
    }

    /// Makes `data` available to the room and returns its BLAKE3 hash.
    pub async fn add_asset(&self, data: Bytes) -> Result<Hash, AssetError> {
        let tag = self
            .blobs
            .add_bytes(data)
            .await
            .map_err(|err| AssetError::Store(format!("{err:#}")))?;
        Ok(tag.hash)
    }

    /// Tries to reach members again whose connection was given up.
    pub fn introduce(&self, addrs: Vec<EndpointAddr>) -> Result<(), SendError> {
        self.command(Command::Learned(addrs))
    }

    /// How large an asset is, according to a connected member that has it. The
    /// answer is verified against `hash`, so it can be relied on before
    /// making room for the asset.
    pub async fn asset_size(&self, hash: Hash) -> Result<u64, AssetError> {
        let members: Vec<EndpointId> = self.members.borrow().keys().copied().collect();
        for member in members {
            let ask = async {
                let endpoint = self.router.endpoint();
                let conn = endpoint.connect(member, BLOBS_ALPN).await.ok()?;
                get_verified_size(&conn, &hash).await.ok()
            };
            if let Ok(Some((size, _))) = timeout(SIZE_TIMEOUT, ask).await {
                return Ok(size);
            }
        }
        Err(AssetError::Unavailable)
    }

    /// Fetches an asset from any connected member over iroh. The content is
    /// verified against `hash` as it arrives.
    pub async fn fetch_asset(
        &self,
        hash: Hash,
        max_size: u64,
        on_progress: impl FnMut(u64),
    ) -> Result<Bytes, AssetError> {
        self.store_asset(hash, max_size, on_progress).await?;
        self.blobs
            .get_bytes(hash)
            .await
            .map_err(|_| AssetError::Unavailable)
    }

    /// Like [`Self::fetch_asset`], but leaves the content in the store instead
    /// of loading it into memory.
    pub async fn store_asset(
        &self,
        hash: Hash,
        max_size: u64,
        mut on_progress: impl FnMut(u64),
    ) -> Result<(), AssetError> {
        let store_error = |err: String| AssetError::Store(err);
        let has = self.blobs.has(hash).await;
        if has.map_err(|err| store_error(format!("{err:#}")))? {
            return Ok(());
        }
        let providers: Vec<EndpointId> = self.members.borrow().keys().copied().collect();
        if providers.is_empty() {
            return Err(AssetError::Unavailable);
        }
        let mut progress = self
            .downloader
            .download(hash, providers)
            .stream()
            .await
            .map_err(|err| store_error(format!("{err:#}")))?;
        loop {
            match timeout(ASSET_STALL, progress.next()).await {
                Err(_) => return Err(AssetError::Unavailable),
                Ok(None) => return Ok(()),
                Ok(Some(DownloadProgressItem::Progress(bytes))) => {
                    if bytes > max_size {
                        return Err(AssetError::TooLarge(max_size));
                    }
                    on_progress(bytes);
                }
                Ok(Some(DownloadProgressItem::Error(_) | DownloadProgressItem::DownloadError)) => {
                    return Err(AssetError::Unavailable);
                }
                Ok(Some(_)) => {}
            }
        }
    }

    /// Says goodbye to everyone and releases all resources.
    pub async fn shutdown(&self) {
        // Failure means the mesh already stopped.
        let _ = self.commands.send(Command::Shutdown).await;
        // Lets in-flight goodbyes flush before the endpoint closes.
        if let Err(err) = self.router.shutdown().await {
            tracing::warn!("router did not stop cleanly: {err}");
        }
        lock(&self.tasks).clear();
    }
}

/// Links are passed around, and need not tell where someone lives. Where relays
/// are used they are enough to be reached through, or the lookup service is.
fn without_ip_addresses(mut addr: EndpointAddr) -> EndpointAddr {
    addr.addrs.retain(|addr| addr.is_relay());
    addr
}

/// The guarded values are always left consistent, so poisoning is harmless.
fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

async fn report_online(endpoint: Endpoint, events: mpsc::Sender<NodeEvent>) {
    let mut status = endpoint.home_relay_status().stream();
    let mut last = None;
    while let Some(relays) = status.next().await {
        let online = relays.iter().any(|relay| relay.is_connected());
        if last != Some(online) {
            last = Some(online);
            if events.send(NodeEvent::Online(online)).await.is_err() {
                return;
            }
        }
    }
}

#[cfg(target_family = "wasm")]
fn pkarr_client(_endpoint: &Endpoint, url: Url) -> Result<PkarrRelayClient, SpawnError> {
    Ok(PkarrRelayClient::new(url))
}

#[cfg(not(target_family = "wasm"))]
fn pkarr_client(endpoint: &Endpoint, url: Url) -> Result<PkarrRelayClient, SpawnError> {
    let resolver = endpoint
        .dns_resolver()
        .map_err(|err| SpawnError(format!("{err:#}")))?;
    Ok(PkarrRelayClient::new(
        url,
        endpoint.tls_config().clone(),
        resolver.clone(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invites_do_not_tell_ip_addresses() {
        let id = SecretKey::generate().public();
        let direct = EndpointAddr::new(id).with_ip_addr(([192, 0, 2, 1], 4433).into());
        assert_eq!(without_ip_addresses(direct.clone()), EndpointAddr::new(id));
        let relay: RelayUrl = "https://relay.example/".parse().expect("valid url");
        assert_eq!(
            without_ip_addresses(direct.with_relay_url(relay.clone())),
            EndpointAddr::new(id).with_relay_url(relay)
        );
    }
}
