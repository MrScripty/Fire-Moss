//! The mesh actor: one authenticated connection to every other room member.
//!
//! A single task owns all connection state. Everything else (accept handler,
//! dials, per-connection readers and writers) reports to it by message.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use bytes::Bytes;
use iroh::{
    Endpoint, EndpointAddr, EndpointId,
    address_lookup::memory::MemoryLookup,
    endpoint::Connection,
    protocol::{AcceptError, ProtocolHandler},
};
use n0_future::{
    task::{AbortHandle, JoinSet},
    time::{sleep, timeout},
};
use tokio::sync::{Semaphore, mpsc, watch};
use tracing::{debug, warn};

use crate::{
    membership::{Membership, Move, Trail, Verdict},
    node::NodeEvent,
    room::{Invite, Role, RoomKey, RoomSecret, Side},
    wire::{self, Authenticated, Dialed, Frame, MESH_ALPN, WireError, close, closed_with},
};

/// Every member connects to every other member, so rooms are kept small.
const MAX_PEERS: usize = 32;
const MAX_KNOWN_PEERS: usize = 256;
const MAX_PENDING_HANDSHAKES: usize = 32;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);
/// How long to wait for a relay before introducing ourselves without one.
const RELAY_WAIT: Duration = Duration::from_secs(5);
const PEER_QUEUE: usize = 4096;

/// Waits before each dial attempt. Roughly two minutes in total; a peer that
/// comes back later dials us, or is found again through rendezvous.
const DIAL_BACKOFF: [u64; 8] = [0, 1, 2, 4, 8, 15, 30, 45];

#[derive(Debug)]
pub(crate) enum Command {
    Connected(Box<Authenticated>),
    Learned(Vec<EndpointAddr>),
    /// A connected editor says that the room has a new secret.
    Moved {
        from: Target,
        step: Box<Move>,
    },
    /// Someone we dialled with a secret that is no longer in use told us the
    /// new one.
    CaughtUp {
        via: EndpointAddr,
        step: Box<Move>,
    },
    /// Someone we dialled says that our secret is no longer in use.
    Outdated,
    /// Makes a new secret for ourselves and those in `stay`.
    ReplaceLink {
        stay: Vec<EndpointId>,
    },
    Send {
        to: Option<Target>,
        data: Bytes,
    },
    /// Loss-tolerant; silently dropped for peers that cannot take it.
    Datagram {
        to: Option<EndpointId>,
        data: Bytes,
    },
    Shutdown,
}

/// One particular connection to a peer, so that nothing meant for a connection
/// that was replaced is delivered on its successor.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Target {
    pub peer: EndpointId,
    pub link: usize,
}

/// What a finished task owned by the actor was doing.
enum Finished {
    Reader {
        peer: EndpointId,
        conn_id: usize,
        goodbye: bool,
    },
    Dial {
        peer: EndpointId,
        serial: u64,
    },
    Helper,
}

struct Dial {
    /// Tells successive dials to the same peer apart.
    serial: u64,
    task: AbortHandle,
}

struct Peer {
    conn: Connection,
    session: [u8; 16],
    addr: EndpointAddr,
    role: Role,
    dialer: EndpointId,
    queue: mpsc::Sender<Frame>,
    tasks: Vec<AbortHandle>,
}

impl Peer {
    fn drop_connection(self, code: u32, reason: &'static [u8]) {
        self.conn.close(code.into(), reason);
        for task in self.tasks {
            task.abort();
        }
    }
}

pub(crate) struct Mesh {
    pub endpoint: Endpoint,
    /// Whether we are to be reached through a relay.
    pub relayed: bool,
    /// Only the mesh changes this.
    pub membership: watch::Sender<Membership>,
    pub session: [u8; 16],
    pub lookup: MemoryLookup,
    pub commands: mpsc::Receiver<Command>,
    pub loopback: mpsc::Sender<Command>,
    pub events: mpsc::Sender<NodeEvent>,
    pub members: watch::Sender<HashMap<EndpointId, Role>>,
    pub barred: watch::Sender<HashSet<EndpointId>>,
    pub addrs: watch::Sender<Vec<EndpointAddr>>,
}

impl Mesh {
    pub async fn run(self) {
        let mut actor = Actor {
            mesh: self,
            peers: HashMap::new(),
            dials: HashMap::new(),
            dialed: 0,
            trail: Trail::default(),
            tasks: JoinSet::new(),
        };
        loop {
            tokio::select! {
                command = actor.mesh.commands.recv() => match command {
                    Some(Command::Shutdown) | None => break,
                    Some(command) => actor.handle(command).await,
                },
                Some(done) = actor.tasks.join_next(), if !actor.tasks.is_empty() => {
                    // Aborted tasks were superseded; there is nothing to clean up.
                    if let Ok(done) = done {
                        actor.finished(done).await;
                    }
                }
            }
        }
        for (_, peer) in actor.peers.drain() {
            peer.drop_connection(close::GOODBYE, b"goodbye");
        }
        actor.tasks.abort_all();
    }
}

struct Actor {
    mesh: Mesh,
    peers: HashMap<EndpointId, Peer>,
    dials: HashMap<EndpointId, Dial>,
    dialed: u64,
    trail: Trail,
    tasks: JoinSet<Finished>,
}

impl Actor {
    async fn handle(&mut self, command: Command) {
        match command {
            Command::Connected(auth) => self.connected(*auth).await,
            Command::Learned(addrs) => {
                for addr in addrs {
                    self.learn(addr);
                }
            }
            Command::Send { to, data } => {
                let recipients = match to {
                    Some(Target { peer, link }) if self.is_current(peer, link) => vec![peer],
                    Some(_) => vec![],
                    None => self.recipients(None),
                };
                for id in recipients {
                    self.enqueue(id, Frame::App(data.clone()));
                }
            }
            Command::Datagram { to, data } => {
                for id in self.recipients(to) {
                    if let Some(peer) = self.peers.get(&id) {
                        // Datagrams are best effort by contract.
                        let _ = peer.conn.send_datagram(data.clone());
                    }
                }
            }
            Command::Moved { from, step } => self.told_of_move(from, *step).await,
            Command::CaughtUp { via, step } => {
                if let Some(dial) = self.dials.remove(&via.id) {
                    dial.task.abort();
                }
                // Several people may tell us the same. One of them is enough,
                // and nobody met this way can make us leave where we are.
                if step.from == self.room() {
                    self.follow(*step, None, None).await;
                }
                self.learn(via);
            }
            Command::Outdated => self.emit(NodeEvent::LinkReplaced).await,
            Command::ReplaceLink { stay } => self.replace_link(&stay).await,
            Command::Shutdown => unreachable!("handled by the run loop"),
        }
    }

    fn room(&self) -> crate::room::RoomId {
        self.mesh.membership.borrow().key.id()
    }

    /// Moves the room to a new secret that only we and those in `stay` get.
    async fn replace_link(&mut self, stay: &[EndpointId]) {
        let step = {
            let membership = self.mesh.membership.borrow();
            if membership.key.role() != Role::Editor {
                return;
            }
            let key = RoomSecret::generate().into();
            membership.plan_move(self.mesh.endpoint.id(), stay, key)
        };
        let named = step.ids().collect();
        self.follow(step, Some(named), None).await;
    }

    async fn told_of_move(&mut self, from: Target, step: Move) {
        let is_editor = self
            .peers
            .get(&from.peer)
            .is_some_and(|peer| peer.role == Role::Editor);
        if !is_editor || !self.is_current(from.peer, from.link) {
            return;
        }
        let verdict = self.trail.judge(self.room(), step.from, step.key.id());
        let Verdict::Follow { named } = verdict else {
            return;
        };
        let theirs: Vec<EndpointId> = step.ids().collect();
        self.follow(step, None, Some(from.peer)).await;
        // Our own replacement lost, but whoever we did not name stays out. That
        // includes people we never heard of: someone we shut out may have made
        // the other list.
        if let Some(named) = named
            && theirs.iter().any(|id| !named.contains(id))
        {
            self.replace_link(&named).await;
        }
    }

    /// Continues under the new secret. Connections to those who stay remain,
    /// because what they proved about themselves has not changed.
    async fn follow(
        &mut self,
        step: Move,
        named: Option<Vec<EndpointId>>,
        told_by: Option<EndpointId>,
    ) {
        let local = self.mesh.endpoint.id();
        let role = self.mesh.membership.borrow().key.role();
        if step.key.role() != role {
            warn!("ignored a new secret that would change our role");
            return;
        }
        debug!(by = %step.by.fmt_short(), "the room has a new secret");
        self.trail.record(step.from, step.key.id(), named);
        self.mesh
            .membership
            .send_modify(|membership| membership.follow(&step, local));
        self.emit(NodeEvent::Moved {
            by: step.by,
            invite: Invite::new(step.key.clone(), []),
        })
        .await;

        let connected: Vec<(EndpointId, Role)> = self
            .peers
            .iter()
            .map(|(id, peer)| (*id, peer.role))
            .collect();
        for (id, proven) in connected {
            // A viewer cannot give anyone their key, and needs not: whoever is
            // named hears of it from an editor.
            let stays = match role {
                Role::Editor => step.for_member(id, proven),
                Role::Viewer => step.names(id).then(|| step.clone()),
            };
            match stays {
                Some(theirs) if role == Role::Editor && told_by != Some(id) => {
                    self.enqueue(id, Frame::Moved(Box::new(theirs)));
                }
                Some(_) => {}
                None => {
                    self.mesh.barred.send_modify(|barred| {
                        barred.insert(id);
                    });
                    self.remove(id, close::REPLACED, b"link replaced").await;
                }
            }
        }
    }

    fn is_current(&self, peer: EndpointId, link: usize) -> bool {
        self.peers
            .get(&peer)
            .is_some_and(|p| p.conn.stable_id() == link)
    }

    fn recipients(&self, to: Option<EndpointId>) -> Vec<EndpointId> {
        match to {
            Some(id) => vec![id],
            None => self.peers.keys().copied().collect(),
        }
    }

    fn enqueue(&self, id: EndpointId, frame: Frame) {
        let Some(peer) = self.peers.get(&id) else {
            return;
        };
        if peer.queue.try_send(frame).is_err() {
            // Skipping a message would leave the peer silently diverged.
            // Closing makes both sides reconnect and resynchronise.
            warn!(peer = %id.fmt_short(), "peer is not keeping up; reconnecting");
            peer.conn.close(close::TOO_SLOW.into(), b"too slow");
        }
    }

    fn learn(&mut self, addr: EndpointAddr) {
        let id = addr.id;
        if id == self.mesh.endpoint.id()
            || self.peers.contains_key(&id)
            || self.dials.contains_key(&id)
            || self.dials.len() >= MAX_KNOWN_PEERS
        {
            return;
        }
        self.dial(addr, 0);
    }

    fn dial(&mut self, addr: EndpointAddr, first_attempt: usize) {
        let id = addr.id;
        if !addr.is_empty() {
            self.mesh.lookup.add_endpoint_info(addr.clone());
        }
        let endpoint = self.mesh.endpoint.clone();
        let membership = self.mesh.membership.subscribe();
        let relayed = self.mesh.relayed;
        let session = self.mesh.session;
        let loopback = self.mesh.loopback.clone();
        self.dialed += 1;
        let serial = self.dialed;
        let done = Finished::Dial { peer: id, serial };
        let task = self.tasks.spawn(async move {
            for wait in &DIAL_BACKOFF[first_attempt..] {
                // Jitter keeps two peers from redialling in lockstep.
                let jitter = rand::random_range(0..400);
                sleep(Duration::from_millis(wait * 1000 + jitter)).await;
                // The peer passes on the address that we introduce ourselves
                // with. Its relay can be quicker than ours, and an address
                // without a relay leads nobody to a browser.
                if relayed && endpoint.addr().relay_urls().next().is_none() {
                    let _ = timeout(RELAY_WAIT, endpoint.online()).await;
                }
                // The room may get a new secret between attempts.
                let key: RoomKey = membership.borrow().key.clone();
                let attempt = async {
                    let conn = endpoint
                        .connect(addr.clone(), MESH_ALPN)
                        .await
                        .map_err(|err| {
                            debug!(peer = %id.fmt_short(), "dial failed: {err:#}");
                            WireError::Connection
                        })?;
                    wire::dial(conn, &key, endpoint.addr(), session).await
                };
                // The actor outlives its tasks, so sending to it only fails on
                // shutdown.
                match timeout(HANDSHAKE_TIMEOUT, attempt).await {
                    Ok(Ok(Dialed::Welcome(auth))) => {
                        let _ = loopback.send(Command::Connected(Box::new(auth))).await;
                        return done;
                    }
                    Ok(Ok(Dialed::Moved(step))) => {
                        let (via, step) = (addr, Box::new(step));
                        let _ = loopback.send(Command::CaughtUp { via, step }).await;
                        return done;
                    }
                    Ok(Err(WireError::Replaced)) => {
                        // Unless we heard of the new secret in the meantime.
                        if key == membership.borrow().key {
                            let _ = loopback.send(Command::Outdated).await;
                            return done;
                        }
                    }
                    // They may not have heard of the new secret yet.
                    Ok(Err(WireError::NotAMember)) if !membership.borrow().is_settling() => {
                        warn!(peer = %id.fmt_short(), "peer is not in this room");
                        return done;
                    }
                    Ok(Err(err)) => debug!(peer = %id.fmt_short(), "handshake failed: {err}"),
                    Err(_) => debug!(peer = %id.fmt_short(), "handshake timed out"),
                }
            }
            done
        });
        self.dials.insert(id, Dial { serial, task });
    }

    async fn connected(&mut self, auth: Authenticated) {
        let id = auth.conn.remote_id();
        let local = self.mesh.endpoint.id();
        let dialer = match auth.side {
            Side::Dialer => local,
            Side::Acceptor => id,
        };
        debug!(peer = %id.fmt_short(), role = ?auth.role, side = ?auth.side, "peer authenticated");
        if let Some(dial) = self.dials.remove(&id) {
            dial.task.abort();
        }
        if auth.room != self.room() {
            // The room moved during the handshake. Another one sorts it out.
            auth.conn.close(close::REPLACED.into(), b"link replaced");
            if auth.side == Side::Dialer {
                self.dial(auth.addr, 1);
            }
            return;
        }

        if let Some(existing) = self.peers.get(&id) {
            // When both sides dial at once, both keep the connection dialled by
            // the lower id. A new session means the peer restarted and the
            // existing connection is dead whatever its direction.
            let same_instance = existing.session == auth.session;
            let preferred = local.min(id);
            if same_instance && existing.dialer == preferred && dialer != preferred {
                auth.conn.close(close::DUPLICATE.into(), b"duplicate");
                return;
            }
            self.remove(id, close::DUPLICATE, b"replaced").await;
        } else if self.peers.len() >= MAX_PEERS {
            auth.conn.close(close::ROOM_FULL.into(), b"room full");
            self.emit(NodeEvent::RoomFull).await;
            return;
        }

        self.mesh.lookup.add_endpoint_info(auth.addr.clone());
        let known: Vec<EndpointAddr> = self.peers.values().map(|p| p.addr.clone()).collect();
        let (queue, queued) = mpsc::channel(PEER_QUEUE);
        self.peers.insert(
            id,
            Peer {
                conn: auth.conn.clone(),
                session: auth.session,
                addr: auth.addr,
                role: auth.role,
                dialer,
                queue,
                tasks: Vec::new(),
            },
        );
        self.mesh
            .membership
            .send_modify(|membership| membership.meet(id, auth.role));
        self.mesh.barred.send_modify(|barred| {
            barred.remove(&id);
        });
        self.publish_membership();
        // Must precede anything the reader delivers.
        self.emit(NodeEvent::PeerUp {
            peer: id,
            link: auth.conn.stable_id(),
            role: auth.role,
        })
        .await;

        let tasks = vec![
            self.spawn_reader(id, auth.role, auth.conn.clone(), auth.recv),
            self.spawn_writer(auth.conn.clone(), auth.send, queued),
            self.spawn_datagrams(id, auth.conn),
        ];
        if let Some(peer) = self.peers.get_mut(&id) {
            peer.tasks = tasks;
        }
        if !known.is_empty() {
            self.enqueue(id, Frame::Peers(known));
        }
    }

    fn spawn_reader(
        &mut self,
        peer: EndpointId,
        role: Role,
        conn: Connection,
        mut recv: iroh::endpoint::RecvStream,
    ) -> AbortHandle {
        let events = self.mesh.events.clone();
        let loopback = self.mesh.loopback.clone();
        self.tasks.spawn(async move {
            let outcome = loop {
                match wire::read_frame(&mut recv).await {
                    Ok(Frame::App(data)) => {
                        if events
                            .send(NodeEvent::Message { peer, role, data })
                            .await
                            .is_err()
                        {
                            break WireError::Connection;
                        }
                    }
                    Ok(Frame::Peers(mut addrs)) => {
                        addrs.truncate(MAX_PEERS);
                        if loopback.send(Command::Learned(addrs)).await.is_err() {
                            break WireError::Connection;
                        }
                    }
                    Ok(Frame::Moved(step)) if role == Role::Editor => {
                        let link = conn.stable_id();
                        let from = Target { peer, link };
                        if loopback.send(Command::Moved { from, step }).await.is_err() {
                            break WireError::Connection;
                        }
                    }
                    Ok(Frame::Moved(_)) => break WireError::Protocol,
                    Err(err) => break err,
                }
            };
            debug!(peer = %peer.fmt_short(), "reader stopped: {outcome}");
            let goodbye = closed_with(&conn, close::GOODBYE);
            conn.close(0u32.into(), b"");
            Finished::Reader {
                peer,
                conn_id: conn.stable_id(),
                goodbye,
            }
        })
    }

    fn spawn_writer(
        &mut self,
        conn: Connection,
        mut send: iroh::endpoint::SendStream,
        mut queued: mpsc::Receiver<Frame>,
    ) -> AbortHandle {
        self.tasks.spawn(async move {
            while let Some(frame) = queued.recv().await {
                if wire::write_frame(&mut send, &frame).await.is_err() {
                    // The reader observes the close and reports it.
                    conn.close(0u32.into(), b"");
                    break;
                }
            }
            Finished::Helper
        })
    }

    fn spawn_datagrams(&mut self, peer: EndpointId, conn: Connection) -> AbortHandle {
        let events = self.mesh.events.clone();
        self.tasks.spawn(async move {
            while let Ok(data) = conn.read_datagram().await {
                // Dropping under load is the point of using datagrams.
                let _ = events.try_send(NodeEvent::Datagram { peer, data });
            }
            Finished::Helper
        })
    }

    async fn finished(&mut self, done: Finished) {
        match done {
            Finished::Helper => {}
            Finished::Dial { peer, serial } => {
                if self.dials.get(&peer).is_some_and(|d| d.serial == serial) {
                    self.dials.remove(&peer);
                }
            }
            Finished::Reader {
                peer,
                conn_id,
                goodbye,
            } => {
                if !self.is_current(peer, conn_id) {
                    return;
                }
                let addr = self.peers[&peer].addr.clone();
                self.remove(peer, 0, b"").await;
                if !goodbye {
                    self.dial(addr, 1);
                }
            }
        }
    }

    async fn remove(&mut self, id: EndpointId, code: u32, reason: &'static [u8]) {
        if let Some(peer) = self.peers.remove(&id) {
            peer.drop_connection(code, reason);
            self.publish_membership();
            self.emit(NodeEvent::PeerDown(id)).await;
        }
    }

    fn publish_membership(&self) {
        let roles = self.peers.iter().map(|(id, peer)| (*id, peer.role));
        self.mesh.members.send_replace(roles.collect());
        // Editors first: an invite names only a few, and those have more to give.
        let mut peers: Vec<&Peer> = self.peers.values().collect();
        peers.sort_by_key(|peer| std::cmp::Reverse(peer.role));
        self.mesh
            .addrs
            .send_replace(peers.into_iter().map(|peer| peer.addr.clone()).collect());
    }

    async fn emit(&self, event: NodeEvent) {
        // Fails only when the node is being torn down.
        let _ = self.mesh.events.send(event).await;
    }
}

/// Accepts mesh connections and hands authenticated ones to the actor.
#[derive(Debug, Clone)]
pub(crate) struct MeshProtocol {
    endpoint: Endpoint,
    membership: watch::Receiver<Membership>,
    session: [u8; 16],
    commands: mpsc::Sender<Command>,
    pending: Arc<Semaphore>,
}

impl MeshProtocol {
    pub fn new(
        endpoint: Endpoint,
        membership: watch::Receiver<Membership>,
        session: [u8; 16],
        commands: mpsc::Sender<Command>,
    ) -> Self {
        Self {
            endpoint,
            membership,
            session,
            commands,
            pending: Arc::new(Semaphore::new(MAX_PENDING_HANDSHAKES)),
        }
    }
}

impl ProtocolHandler for MeshProtocol {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        let Ok(_permit) = self.pending.try_acquire() else {
            conn.close(close::ROOM_FULL.into(), b"busy");
            return Ok(());
        };
        let handshake = wire::accept(
            conn.clone(),
            &self.membership,
            self.endpoint.addr(),
            self.session,
        );
        match timeout(HANDSHAKE_TIMEOUT, handshake).await {
            Ok(Ok(auth)) => {
                // Fails only on shutdown, which closes the connection anyway.
                let _ = self.commands.send(Command::Connected(Box::new(auth))).await;
            }
            Ok(Err(err)) => debug!("rejected incoming peer: {err}"),
            Err(_) => conn.close(0u32.into(), b"handshake timed out"),
        }
        Ok(())
    }
}
