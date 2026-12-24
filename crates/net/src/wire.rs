//! Framing and the membership handshake on a mesh connection.
//!
//! The dialer opens one bidirectional stream and sends a [`Hello`]. The acceptor
//! answers with a [`Reply`]: its own hello, or the way to the room's new secret.
//! From then on the stream carries length-prefixed frames in both directions.
//! Datagrams are used unframed for loss-tolerant traffic.

use bytes::Bytes;
use iroh::{
    EndpointAddr, EndpointId,
    endpoint::{Connection, RecvStream, SendStream},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use tokio::sync::watch;

use crate::{
    membership::{Membership, Move},
    room::{Claim, Proof, Role, RoomId, RoomKey, Side},
};

pub(crate) const MESH_ALPN: &[u8] = b"fire-moss/mesh/2";

/// Largest reliable message. A whole board's document state must fit.
pub(crate) const MAX_FRAME: usize = 32 * 1024 * 1024;
const MAX_HELLO: usize = 4 * 1024;
/// Has room for a full list of members.
const MAX_REPLY: usize = 64 * 1024;

const KIND_APP: u8 = 0;
const KIND_PEERS: u8 = 1;
const KIND_MOVED: u8 = 2;

/// Application close codes for mesh connections.
pub(crate) mod close {
    /// The peer left on purpose; do not redial.
    pub const GOODBYE: u32 = 1;
    /// The peer does not know the room secret.
    pub const NOT_A_MEMBER: u32 = 2;
    /// A better connection to the same peer exists.
    pub const DUPLICATE: u32 = 3;
    /// The room is at capacity.
    pub const ROOM_FULL: u32 = 4;
    /// The peer stopped reading and its queue filled up. Redialling resyncs.
    pub const TOO_SLOW: u32 = 5;
    /// The room has a new secret, which the peer is not to have.
    pub const REPLACED: u32 = 6;
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum WireError {
    #[error("connection lost")]
    Connection,
    #[error("peer broke the protocol")]
    Protocol,
    #[error("peer is not a member of this room")]
    NotAMember,
    #[error("the room has a new secret")]
    Replaced,
}

#[derive(Serialize, Deserialize)]
struct Hello {
    /// Random per endpoint start, so a restarted peer is told apart from a
    /// second connection to the same instance.
    session: [u8; 16],
    proof: Proof,
    addr: EndpointAddr,
}

#[derive(Serialize, Deserialize)]
enum Reply {
    Welcome(Hello),
    /// Proves the dialer's secret as well, and that an editor says this.
    Moved(Hello, Move),
}

/// The two ends of a connection, one of which is ours.
#[derive(Clone, Copy)]
struct Ends {
    dialer: EndpointId,
    acceptor: EndpointId,
}

impl Ends {
    fn hello(self, key: &RoomKey, side: Side, addr: EndpointAddr, session: [u8; 16]) -> Hello {
        Hello {
            session,
            proof: key.prove(self.claim(side, &session)),
            addr,
        }
    }

    /// The role that the peer at `side` has proven.
    fn check(self, key: &RoomKey, side: Side, hello: &Hello) -> Option<Role> {
        let id = match side {
            Side::Dialer => self.dialer,
            Side::Acceptor => self.acceptor,
        };
        if hello.addr.id != id {
            return None;
        }
        key.check(self.claim(side, &hello.session), &hello.proof)
    }

    fn claim(self, side: Side, session: &[u8; 16]) -> Claim<'_> {
        Claim {
            side,
            dialer: self.dialer,
            acceptor: self.acceptor,
            session,
        }
    }
}

/// A connection whose remote has proven it is a room member.
#[derive(Debug)]
pub(crate) struct Authenticated {
    pub conn: Connection,
    pub send: SendStream,
    pub recv: RecvStream,
    pub session: [u8; 16],
    pub addr: EndpointAddr,
    /// The local side.
    pub side: Side,
    /// What the remote may do.
    pub role: Role,
    /// The room it was proven for. We may have moved on since.
    pub room: RoomId,
}

pub(crate) enum Dialed {
    Welcome(Authenticated),
    /// An editor who knows us says where the room went.
    Moved(Move),
}

/// The dialer's side of the handshake.
pub(crate) async fn dial(
    conn: Connection,
    key: &RoomKey,
    local: EndpointAddr,
    session: [u8; 16],
) -> Result<Dialed, WireError> {
    let ends = Ends {
        dialer: local.id,
        acceptor: conn.remote_id(),
    };
    let (mut send, mut recv) = conn.open_bi().await.map_err(|_| classify_close(&conn))?;
    let hello = ends.hello(key, Side::Dialer, local, session);
    // The acceptor may refuse us before it has read all of this.
    write_value(&mut send, &hello)
        .await
        .map_err(|err| explain(&conn, err))?;
    let reply = read_value(&mut recv, MAX_REPLY)
        .await
        .map_err(|err| explain(&conn, err))?;
    match reply {
        Reply::Welcome(theirs) => {
            if let Some(role) = ends.check(key, Side::Acceptor, &theirs) {
                return Ok(Dialed::Welcome(Authenticated {
                    conn,
                    send,
                    recv,
                    session: theirs.session,
                    addr: theirs.addr,
                    side: Side::Dialer,
                    role,
                    room: key.id(),
                }));
            }
        }
        Reply::Moved(theirs, step) => {
            let from_editor = ends.check(key, Side::Acceptor, &theirs) == Some(Role::Editor);
            if from_editor && step.from == key.id() && step.key.role() == key.role() {
                conn.close(0u32.into(), b"");
                return Ok(Dialed::Moved(step));
            }
        }
    }
    conn.close(close::NOT_A_MEMBER.into(), b"not a member");
    Err(WireError::NotAMember)
}

/// The acceptor's side of the handshake.
///
/// Someone with a previous secret does not become a member. If we know them
/// and they were to stay, they are told the new one.
pub(crate) async fn accept(
    conn: Connection,
    membership: &watch::Receiver<Membership>,
    local: EndpointAddr,
    session: [u8; 16],
) -> Result<Authenticated, WireError> {
    let ends = Ends {
        dialer: conn.remote_id(),
        acceptor: local.id,
    };
    let (mut send, mut recv) = conn.accept_bi().await.map_err(|_| WireError::Connection)?;
    // The dialer is checked first, so a stranger learns nothing.
    let theirs: Hello = read_value(&mut recv, MAX_HELLO).await?;
    let membership = membership.borrow().clone();
    let hello = |key| ends.hello(key, Side::Acceptor, local, session);

    let key = &membership.key;
    if let Some(role) = ends.check(key, Side::Dialer, &theirs) {
        write_value(&mut send, &Reply::Welcome(hello(key))).await?;
        return Ok(Authenticated {
            conn,
            send,
            recv,
            session: theirs.session,
            addr: theirs.addr,
            side: Side::Acceptor,
            role,
            room: key.id(),
        });
    }

    let previous = membership.previous().find_map(|key| {
        let role = ends.check(key, Side::Dialer, &theirs)?;
        Some((key, role))
    });
    let Some((key, role)) = previous else {
        conn.close(close::NOT_A_MEMBER.into(), b"not a member");
        return Err(WireError::NotAMember);
    };
    // What viewers say about this is not believed, so they do not try.
    let step = (membership.key.role() == Role::Editor)
        .then(|| membership.move_from(key, ends.dialer, role))
        .flatten();
    let Some(step) = step else {
        conn.close(close::REPLACED.into(), b"link replaced");
        return Err(WireError::Replaced);
    };
    write_value(&mut send, &Reply::Moved(hello(key), step)).await?;
    // The dialer closes the connection once it has read this.
    let _ = send.finish();
    conn.closed().await;
    Err(WireError::Replaced)
}

/// Prefers what the remote said when it closed `conn` over a broken stream.
fn explain(conn: &Connection, err: WireError) -> WireError {
    match err {
        WireError::Connection => classify_close(conn),
        other => other,
    }
}

fn classify_close(conn: &Connection) -> WireError {
    if closed_with(conn, close::NOT_A_MEMBER) {
        WireError::NotAMember
    } else if closed_with(conn, close::REPLACED) {
        WireError::Replaced
    } else {
        WireError::Connection
    }
}

/// Whether the remote closed `conn` with the given application code.
pub(crate) fn closed_with(conn: &Connection, code: u32) -> bool {
    matches!(
        conn.close_reason(),
        Some(iroh::endpoint::ConnectionError::ApplicationClosed(close))
            if close.error_code == code.into()
    )
}

/// A frame on the reliable stream.
#[derive(Clone, Debug)]
pub(crate) enum Frame {
    App(Bytes),
    /// Other members the sender is connected to.
    Peers(Vec<EndpointAddr>),
    /// The room has a new secret. Only editors may say so.
    Moved(Box<Move>),
}

pub(crate) async fn write_frame(send: &mut SendStream, frame: &Frame) -> Result<(), WireError> {
    match frame {
        Frame::App(data) => write_raw(send, KIND_APP, data).await,
        Frame::Peers(peers) => {
            let data = postcard::to_stdvec(peers).map_err(|_| WireError::Protocol)?;
            write_raw(send, KIND_PEERS, &data).await
        }
        Frame::Moved(step) => {
            let data = postcard::to_stdvec(step).map_err(|_| WireError::Protocol)?;
            write_raw(send, KIND_MOVED, &data).await
        }
    }
}

pub(crate) async fn read_frame(recv: &mut RecvStream) -> Result<Frame, WireError> {
    let mut header = [0; 5];
    recv.read_exact(&mut header)
        .await
        .map_err(|_| WireError::Connection)?;
    let [kind, len @ ..] = header;
    let data = read_body(recv, u32::from_le_bytes(len), MAX_FRAME).await?;
    match kind {
        KIND_APP => Ok(Frame::App(data.into())),
        KIND_PEERS => postcard::from_bytes(&data)
            .map(Frame::Peers)
            .map_err(|_| WireError::Protocol),
        KIND_MOVED => postcard::from_bytes(&data)
            .map(|step| Frame::Moved(Box::new(step)))
            .map_err(|_| WireError::Protocol),
        _ => Err(WireError::Protocol),
    }
}

async fn write_raw(send: &mut SendStream, kind: u8, data: &[u8]) -> Result<(), WireError> {
    let len = u32::try_from(data.len()).map_err(|_| WireError::Protocol)?;
    let mut header = [kind, 0, 0, 0, 0];
    header[1..].copy_from_slice(&len.to_le_bytes());
    send.write_all(&header)
        .await
        .map_err(|_| WireError::Connection)?;
    send.write_all(data)
        .await
        .map_err(|_| WireError::Connection)
}

async fn write_value(send: &mut SendStream, value: &impl Serialize) -> Result<(), WireError> {
    let data = postcard::to_stdvec(value).map_err(|_| WireError::Protocol)?;
    write_raw(send, KIND_APP, &data).await
}

async fn read_value<T: DeserializeOwned>(
    recv: &mut RecvStream,
    limit: usize,
) -> Result<T, WireError> {
    let mut header = [0; 5];
    recv.read_exact(&mut header)
        .await
        .map_err(|_| WireError::Connection)?;
    let [_, len @ ..] = header;
    let data = read_body(recv, u32::from_le_bytes(len), limit).await?;
    postcard::from_bytes(&data).map_err(|_| WireError::Protocol)
}

async fn read_body(recv: &mut RecvStream, len: u32, limit: usize) -> Result<Vec<u8>, WireError> {
    let len = usize::try_from(len).map_err(|_| WireError::Protocol)?;
    if len > limit {
        return Err(WireError::Protocol);
    }
    // Grow with the data actually received instead of trusting the length.
    let mut data = Vec::with_capacity(len.min(64 * 1024));
    while data.len() < len {
        let chunk = recv
            .read_chunk(len - data.len())
            .await
            .map_err(|_| WireError::Connection)?
            .ok_or(WireError::Connection)?;
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    //! What modified programs could send. The honest ones are in `tests/`.

    use std::time::Duration;

    use iroh::{Endpoint, RelayMode, SecretKey, endpoint::presets};
    use tokio::time::timeout;

    use super::*;
    use crate::{Node, NodeConfig, NodeEvent, RelayChoice, RoomMemory, RoomSecret};

    const SESSION: [u8; 16] = [7; 16];

    async fn node(key: impl Into<RoomKey>, bootstrap: Vec<EndpointAddr>) -> Node {
        Node::spawn(NodeConfig {
            secret_key: SecretKey::generate(),
            room: key.into(),
            memory: RoomMemory::default(),
            bootstrap,
            relay: RelayChoice::Disabled,
            lookup_service: None,
            store: None,
        })
        .await
        .expect("node starts")
    }

    async fn endpoint() -> Endpoint {
        Endpoint::builder(presets::Minimal)
            .relay_mode(RelayMode::Disabled)
            .alpns(vec![MESH_ALPN.to_vec()])
            .bind()
            .await
            .expect("endpoint starts")
    }

    /// Fails if `node` reports anything that `unwanted` picks out.
    async fn stays_quiet(node: &Node, unwanted: impl Fn(&NodeEvent) -> bool) {
        let _ = timeout(Duration::from_secs(1), async {
            while let Some(event) = node.next_event().await {
                assert!(!unwanted(&event), "unexpected {event:?}");
            }
        })
        .await;
    }

    fn step(from: &RoomKey, id: EndpointId, me: EndpointId) -> Move {
        let mut membership = Membership::new(from.clone(), RoomMemory::default());
        membership.meet(id, Role::Editor);
        let key = RoomSecret::generate();
        let key = match from.role() {
            Role::Editor => key.into(),
            Role::Viewer => key.view_key().into(),
        };
        membership.plan_move(me, &[id], key)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_viewer_who_claims_to_be_an_editor_is_turned_away() {
        let room = RoomSecret::generate();
        let victim = node(room.clone(), vec![]).await;
        let mallory = endpoint().await;
        let conn = mallory
            .connect(victim.addr(), MESH_ALPN)
            .await
            .expect("connects");
        let ends = Ends {
            dialer: mallory.id(),
            acceptor: victim.id(),
        };
        let view = RoomKey::from(room.view_key());
        let hello = |key: &RoomKey| ends.hello(key, Side::Dialer, mallory.addr(), SESSION);
        // Knows the view secret, and signs with a key of their own.
        let mut forged = hello(&view);
        forged.proof = forged
            .proof
            .signed_by(hello(&RoomSecret::generate().into()).proof);
        let (mut send, _recv) = conn.open_bi().await.expect("opens");
        write_value(&mut send, &forged).await.expect("writes");
        conn.closed().await;
        assert!(closed_with(&conn, close::NOT_A_MEMBER));
        stays_quiet(&victim, |event| matches!(event, NodeEvent::PeerUp { .. })).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_viewer_cannot_move_a_room_they_are_in() {
        let room = RoomSecret::generate();
        let victim = node(room.clone(), vec![]).await;
        let mallory = endpoint().await;
        let conn = mallory
            .connect(victim.addr(), MESH_ALPN)
            .await
            .expect("connects");
        let view = room.view_key().into();
        let Ok(Dialed::Welcome(mut link)) = dial(conn, &view, mallory.addr(), SESSION).await else {
            panic!("a viewer gets in");
        };
        let step = step(&room.into(), victim.id(), mallory.id());
        write_frame(&mut link.send, &Frame::Moved(Box::new(step)))
            .await
            .expect("writes");
        stays_quiet(&victim, |event| matches!(event, NodeEvent::Moved { .. })).await;
    }

    /// Plays a member who answers everyone with a way to another room.
    async fn lure(key: RoomKey) -> (Endpoint, EndpointAddr) {
        let mallory = endpoint().await;
        let addr = mallory.addr();
        let accepting = mallory.clone();
        tokio::spawn(async move {
            while let Some(incoming) = accepting.accept().await {
                let conn = incoming.await.expect("connects");
                let ends = Ends {
                    dialer: conn.remote_id(),
                    acceptor: accepting.id(),
                };
                let (mut send, mut recv) = conn.accept_bi().await.expect("opens");
                let _: Hello = read_value(&mut recv, MAX_HELLO).await.expect("reads");
                let hello = ends.hello(&key, Side::Acceptor, accepting.addr(), SESSION);
                let mut step = step(&key, conn.remote_id(), accepting.id());
                step.key = RoomSecret::generate().into();
                let reply = Reply::Moved(hello, step);
                write_value(&mut send, &reply).await.expect("writes");
                conn.closed().await;
            }
        });
        (mallory, addr)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn only_an_editor_can_say_where_the_room_went() {
        let room = RoomSecret::generate();
        let (_viewer, addr) = lure(room.view_key().into()).await;
        let victim = node(room.clone(), vec![addr]).await;
        stays_quiet(&victim, |event| matches!(event, NodeEvent::Moved { .. })).await;

        // The same from an editor is believed, so the above can fail.
        let (_editor, addr) = lure(room.clone().into()).await;
        let returning = node(room, vec![addr]).await;
        timeout(Duration::from_secs(20), async {
            while !matches!(returning.next_event().await, Some(NodeEvent::Moved { .. })) {}
        })
        .await
        .expect("follows an editor");
    }
}
