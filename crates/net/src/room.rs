//! Room secrets, the keys derived from them, and shareable invites.

use data_encoding::{BASE64URL_NOPAD, HEXLOWER};
use iroh::{EndpointAddr, EndpointId, SecretKey};
use serde::{Deserialize, Serialize};

/// Version prefix of the invite encoding. Bump when the layout changes.
const INVITE_VERSION: u8 = 1;

/// More bootstrap peers than this only makes links longer.
const MAX_INVITE_PEERS: usize = 4;

/// Holding this value is what makes someone a member of a room.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomSecret([u8; 32]);

impl std::fmt::Debug for RoomSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RoomSecret(..)")
    }
}

/// Which end of a mesh connection is proving membership.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    Dialer,
    Acceptor,
}

impl RoomSecret {
    pub fn generate() -> Self {
        Self(rand::random())
    }

    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    /// Public, non-reversible name used for local storage.
    pub fn room_id(&self) -> String {
        HEXLOWER.encode(&self.derive("fire-moss 2026-12 room id v1")[..16])
    }

    /// Keypair under which members publish who is currently in the room.
    pub(crate) fn rendezvous_key(&self) -> SecretKey {
        SecretKey::from_bytes(&self.derive("fire-moss 2026-12 rendezvous key v1"))
    }

    /// Proof that the sender knows this secret.
    ///
    /// Both endpoint ids are authenticated by the QUIC handshake, so binding
    /// the proof to them (and to the role) stops it being replayed elsewhere.
    pub(crate) fn membership_proof(
        &self,
        role: Role,
        dialer: EndpointId,
        acceptor: EndpointId,
        session: &[u8; 16],
    ) -> blake3::Hash {
        let key = self.derive("fire-moss 2026-12 membership proof v1");
        let mut hasher = blake3::Hasher::new_keyed(&key);
        hasher.update(&[match role {
            Role::Dialer => 0,
            Role::Acceptor => 1,
        }]);
        hasher.update(dialer.as_bytes());
        hasher.update(acceptor.as_bytes());
        hasher.update(session);
        hasher.finalize()
    }

    fn derive(&self, context: &str) -> [u8; 32] {
        blake3::derive_key(context, &self.0)
    }
}

/// Everything needed to join a room: its secret and some members to dial.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invite {
    pub secret: RoomSecret,
    pub peers: Vec<EndpointAddr>,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum InviteError {
    #[error("the invite is incomplete or damaged")]
    Malformed,
    #[error("the invite was made by an incompatible version")]
    UnsupportedVersion,
}

impl Invite {
    pub fn new(secret: RoomSecret, peers: impl IntoIterator<Item = EndpointAddr>) -> Self {
        Self {
            secret,
            peers: peers.into_iter().take(MAX_INVITE_PEERS).collect(),
        }
    }

    pub fn encode(&self) -> String {
        let mut bytes = vec![INVITE_VERSION];
        bytes.extend_from_slice(self.secret.as_bytes());
        bytes.extend(postcard::to_stdvec(&self.peers).expect("addresses are always serializable"));
        BASE64URL_NOPAD.encode(&bytes)
    }

    pub fn decode(text: &str) -> Result<Self, InviteError> {
        let bytes = BASE64URL_NOPAD
            .decode(text.trim().as_bytes())
            .map_err(|_| InviteError::Malformed)?;
        let (&version, rest) = bytes.split_first().ok_or(InviteError::Malformed)?;
        if version != INVITE_VERSION {
            return Err(InviteError::UnsupportedVersion);
        }
        let (secret, peers) = rest
            .split_first_chunk::<32>()
            .ok_or(InviteError::Malformed)?;
        let peers: Vec<EndpointAddr> =
            postcard::from_bytes(peers).map_err(|_| InviteError::Malformed)?;
        Ok(Self::new(RoomSecret(*secret), peers))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr() -> EndpointAddr {
        EndpointAddr::new(SecretKey::generate().public())
            .with_relay_url("https://relay.example/".parse().expect("valid url"))
    }

    #[test]
    fn invite_round_trips() {
        let invite = Invite::new(RoomSecret::generate(), [addr(), addr()]);
        assert_eq!(Invite::decode(&invite.encode()), Ok(invite));
    }

    #[test]
    fn damaged_invites_are_rejected() {
        let good = Invite::new(RoomSecret::generate(), [addr()]).encode();
        assert_eq!(Invite::decode(""), Err(InviteError::Malformed));
        assert_eq!(Invite::decode("not base64!"), Err(InviteError::Malformed));
        assert_eq!(
            Invite::decode(&good[..good.len() - 12]),
            Err(InviteError::Malformed)
        );
        let future = BASE64URL_NOPAD.encode(&[9; 40]);
        assert_eq!(
            Invite::decode(&future),
            Err(InviteError::UnsupportedVersion)
        );
    }

    #[test]
    fn proofs_depend_on_every_input() {
        let (secret, other) = (RoomSecret::generate(), RoomSecret::generate());
        let a = SecretKey::generate().public();
        let b = SecretKey::generate().public();
        let session = [1; 16];
        let proof = secret.membership_proof(Role::Dialer, a, b, &session);
        assert_eq!(proof, secret.membership_proof(Role::Dialer, a, b, &session));
        assert_ne!(
            proof,
            secret.membership_proof(Role::Acceptor, a, b, &session)
        );
        assert_ne!(proof, secret.membership_proof(Role::Dialer, b, a, &session));
        assert_ne!(proof, secret.membership_proof(Role::Dialer, a, b, &[2; 16]));
        assert_ne!(proof, other.membership_proof(Role::Dialer, a, b, &session));
    }
}
