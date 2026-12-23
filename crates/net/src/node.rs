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
    api::downloader::{DownloadProgressItem, Downloader},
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
    mesh::{Command, Mesh, MeshProtocol, Target},
    rendezvous::Rendezvous,
    room::{Invite, RoomSecret},
    wire::{MAX_FRAME, MESH_ALPN},
};

const EVENT_QUEUE: usize = 4096;
const COMMAND_QUEUE: usize = 4096;
/// Give up on an asset when no bytes arrive for this long.
const ASSET_STALL: Duration = Duration::from_secs(30);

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
    pub room: RoomSecret,
    /// Members to dial immediately.
    pub bootstrap: Vec<EndpointAddr>,
    pub relay: RelayChoice,
    /// pkarr service used to look up endpoints and find room members.
    pub lookup_service: Option<Url>,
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
    },
    PeerDown(EndpointId),
    /// Reliable and in order per peer.
    Message {
        peer: EndpointId,
        data: Bytes,
    },
    /// May be lost or reordered.
    Datagram {
        peer: EndpointId,
        data: Bytes,
    },
    /// Someone was turned away because the room is at capacity.
    RoomFull,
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
    room: RoomSecret,
    blobs: MemStore,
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
        let relay_mode = match config.relay {
            RelayChoice::Public => RelayMode::Default,
            RelayChoice::Custom(url) => RelayMode::custom([url]),
            RelayChoice::Disabled => RelayMode::Disabled,
        };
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

        let session = rand::random();
        let (commands, command_rx) = mpsc::channel(COMMAND_QUEUE);
        let (event_tx, events) = mpsc::channel(EVENT_QUEUE);
        let (members_tx, members) = watch::channel(HashSet::new());
        let (addrs_tx, addrs) = watch::channel(Vec::new());

        let blobs = MemStore::new();
        let downloader = Downloader::new(&blobs, &endpoint);
        let router = Router::builder(endpoint.clone())
            .accept(
                MESH_ALPN,
                MeshProtocol::new(
                    endpoint.clone(),
                    config.room.clone(),
                    session,
                    commands.clone(),
                ),
            )
            .accept(
                BLOBS_ALPN,
                MembersOnly {
                    inner: BlobsProtocol::new(&blobs, None),
                    members: members.clone(),
                },
            )
            .spawn();

        let mut tasks = Vec::new();
        let mesh = Mesh {
            endpoint: endpoint.clone(),
            secret: config.room.clone(),
            session,
            lookup,
            commands: command_rx,
            loopback: commands.clone(),
            events: event_tx.clone(),
            members: members_tx,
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
                key: config.room.rendezvous_key(),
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
            room: config.room,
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

    /// An invite naming us and a few connected members, so the link keeps
    /// working after any one of us leaves.
    pub fn invite(&self) -> Invite {
        let peers = self.addrs.borrow().clone();
        Invite::new(self.room.clone(), [self.addr()].into_iter().chain(peers))
    }

    /// Next event, or `None` once the node has shut down.
    pub async fn next_event(&self) -> Option<NodeEvent> {
        let event = self.events.lock().await.recv().await;
        match &event {
            Some(NodeEvent::PeerUp { peer, link }) => {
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

    /// Fetches an asset from any connected member over iroh. The content is
    /// verified against `hash` as it arrives.
    pub async fn fetch_asset(
        &self,
        hash: Hash,
        max_size: u64,
        mut on_progress: impl FnMut(u64),
    ) -> Result<Bytes, AssetError> {
        let store_error = |err: String| AssetError::Store(err);
        let has = self.blobs.has(hash).await;
        if !has.map_err(|err| store_error(format!("{err:#}")))? {
            let providers: Vec<EndpointId> = self.members.borrow().iter().copied().collect();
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
                    Ok(None) => break,
                    Ok(Some(DownloadProgressItem::Progress(bytes))) => {
                        if bytes > max_size {
                            return Err(AssetError::TooLarge(max_size));
                        }
                        on_progress(bytes);
                    }
                    Ok(Some(
                        DownloadProgressItem::Error(_) | DownloadProgressItem::DownloadError,
                    )) => {
                        return Err(AssetError::Unavailable);
                    }
                    Ok(Some(_)) => {}
                }
            }
        }
        self.blobs
            .get_bytes(hash)
            .await
            .map_err(|_| AssetError::Unavailable)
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
