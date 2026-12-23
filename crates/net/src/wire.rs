//! Framing and the membership handshake on a mesh connection.
//!
//! The dialer opens one bidirectional stream. Each side sends a [`Hello`], and
//! from then on the stream carries length-prefixed frames in both directions.
//! Datagrams are used unframed for loss-tolerant traffic.

use bytes::Bytes;
use iroh::{
    EndpointAddr,
    endpoint::{Connection, RecvStream, SendStream},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::room::{Role, RoomSecret};

pub(crate) const MESH_ALPN: &[u8] = b"fire-moss/mesh/1";

/// Largest reliable message. A whole board's document state must fit.
pub(crate) const MAX_FRAME: usize = 32 * 1024 * 1024;
const MAX_HELLO: usize = 4 * 1024;

const KIND_APP: u8 = 0;
const KIND_PEERS: u8 = 1;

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
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum WireError {
    #[error("connection lost")]
    Connection,
    #[error("peer broke the protocol")]
    Protocol,
    #[error("peer is not a member of this room")]
    NotAMember,
}

#[derive(Serialize, Deserialize)]
struct Hello {
    /// Random per endpoint start, so a restarted peer is told apart from a
    /// second connection to the same instance.
    session: [u8; 16],
    proof: [u8; 32],
    addr: EndpointAddr,
}

/// A connection whose remote has proven it is a room member.
#[derive(Debug)]
pub(crate) struct Authenticated {
    pub conn: Connection,
    pub send: SendStream,
    pub recv: RecvStream,
    pub session: [u8; 16],
    pub addr: EndpointAddr,
    pub role: Role,
}

/// Runs the handshake. `role` is the local side's role.
pub(crate) async fn authenticate(
    conn: Connection,
    role: Role,
    secret: &RoomSecret,
    local: EndpointAddr,
    session: [u8; 16],
) -> Result<Authenticated, WireError> {
    let remote_id = conn.remote_id();
    let (dialer, acceptor, remote_role) = match role {
        Role::Dialer => (local.id, remote_id, Role::Acceptor),
        Role::Acceptor => (remote_id, local.id, Role::Dialer),
    };
    let mine = Hello {
        session,
        proof: *secret
            .membership_proof(role, dialer, acceptor, &session)
            .as_bytes(),
        addr: local,
    };

    let (mut send, mut recv) = match role {
        Role::Dialer => conn.open_bi().await,
        Role::Acceptor => conn.accept_bi().await,
    }
    .map_err(|_| classify_close(&conn))?;

    // The acceptor checks the dialer first, so a stranger learns nothing.
    if role == Role::Dialer {
        write_value(&mut send, &mine).await?;
    }
    let theirs: Hello = read_value(&mut recv, MAX_HELLO)
        .await
        .map_err(|err| match err {
            WireError::Connection => classify_close(&conn),
            other => other,
        })?;
    let expected = secret.membership_proof(remote_role, dialer, acceptor, &theirs.session);
    // `blake3::Hash` compares in constant time.
    if expected != blake3::Hash::from_bytes(theirs.proof) || theirs.addr.id != remote_id {
        conn.close(close::NOT_A_MEMBER.into(), b"not a member");
        return Err(WireError::NotAMember);
    }
    if role == Role::Acceptor {
        write_value(&mut send, &mine).await?;
    }

    Ok(Authenticated {
        conn,
        send,
        recv,
        session: theirs.session,
        addr: theirs.addr,
        role,
    })
}

fn classify_close(conn: &Connection) -> WireError {
    if closed_with(conn, close::NOT_A_MEMBER) {
        WireError::NotAMember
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
}

pub(crate) async fn write_frame(send: &mut SendStream, frame: &Frame) -> Result<(), WireError> {
    match frame {
        Frame::App(data) => write_raw(send, KIND_APP, data).await,
        Frame::Peers(peers) => {
            let data = postcard::to_stdvec(peers).map_err(|_| WireError::Protocol)?;
            write_raw(send, KIND_PEERS, &data).await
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
