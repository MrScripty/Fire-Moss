//! The keys of a room, what they let someone do, and shareable invites.
//!
//! Everything follows from one [`RoomSecret`], which makes its holder an
//! editor. One-way derivations give the [`ViewKey`]: enough to find the room,
//! join it and tell who is an editor, but not to act as one.

use data_encoding::{BASE64URL_NOPAD, HEXLOWER};
use iroh::{EndpointAddr, EndpointId, PublicKey, SecretKey, Signature};
use serde::{Deserialize, Serialize};

/// Version prefixes of the invite encodings. Bump when a layout changes.
const EDIT_INVITE: u8 = 1;
const VIEW_INVITE: u8 = 2;

/// More bootstrap peers than this only makes links longer.
const MAX_INVITE_PEERS: usize = 4;

/// What someone may do in a room. An editor may do all that a viewer may.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Role {
    /// May be present, talk, and receive everything. Changes nothing.
    Viewer,
    /// May change the room, invite editors and replace the link.
    Editor,
}

/// Which end of a mesh connection is proving something.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Side {
    Dialer,
    Acceptor,
}

/// Names a room without giving access to it. Editors and viewers of the same
/// room agree on it.
pub(crate) type RoomId = [u8; 16];

/// Holding this value is what makes someone an editor of a room.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomSecret([u8; 32]);

impl std::fmt::Debug for RoomSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RoomSecret(..)")
    }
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

    /// What someone who may only look gets instead of this secret.
    pub fn view_key(&self) -> ViewKey {
        ViewKey {
            secret: blake3::derive_key("fire-moss 2026-12 view secret v1", &self.0),
            editors: self.edit_key().public(),
            record: self.record_key().public(),
        }
    }

    /// Signs the claim to be an editor.
    fn edit_key(&self) -> SecretKey {
        self.derive_key("fire-moss 2026-12 edit key v1")
    }

    /// Signs the public record of who is in the room.
    fn record_key(&self) -> SecretKey {
        self.derive_key("fire-moss 2026-12 rendezvous key v2")
    }

    fn derive_key(&self, context: &str) -> SecretKey {
        SecretKey::from_bytes(&blake3::derive_key(context, &self.0))
    }
}

/// Lets someone join a room and check what others may do in it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ViewKey {
    secret: [u8; 32],
    /// Editors can sign for this key.
    editors: PublicKey,
    /// The rendezvous record is signed with this key.
    record: PublicKey,
}

impl std::fmt::Debug for ViewKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ViewKey(..)")
    }
}

/// Access to a room, with the role that it gives.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum RoomKey {
    View(ViewKey),
    Edit(RoomSecret),
}

impl From<RoomSecret> for RoomKey {
    fn from(secret: RoomSecret) -> Self {
        Self::Edit(secret)
    }
}

impl From<ViewKey> for RoomKey {
    fn from(key: ViewKey) -> Self {
        Self::View(key)
    }
}

/// Shows that its maker holds a key. Only means something together with the two
/// endpoint ids, which the QUIC handshake has authenticated, the side that
/// made it and that side's session: it cannot be replayed anywhere else.
#[derive(Serialize, Deserialize)]
pub(crate) struct Proof {
    member: [u8; 32],
    /// A viewer who claims to be an editor cannot make this.
    editor: Option<Signature>,
}

#[cfg(test)]
impl Proof {
    /// This proof with the claim to be an editor from another one.
    pub fn signed_by(mut self, other: Self) -> Self {
        self.editor = other.editor;
        self
    }
}

/// What a [`Proof`] is about.
#[derive(Clone, Copy)]
pub(crate) struct Claim<'a> {
    pub side: Side,
    pub dialer: EndpointId,
    pub acceptor: EndpointId,
    pub session: &'a [u8; 16],
}

impl Claim<'_> {
    fn bytes(&self) -> Vec<u8> {
        let mut bytes = vec![match self.side {
            Side::Dialer => 0,
            Side::Acceptor => 1,
        }];
        bytes.extend_from_slice(self.dialer.as_bytes());
        bytes.extend_from_slice(self.acceptor.as_bytes());
        bytes.extend_from_slice(self.session);
        bytes
    }

    fn signed_bytes(&self) -> Vec<u8> {
        [b"fire-moss 2026-12 editor proof v1", &self.bytes()[..]].concat()
    }
}

impl RoomKey {
    pub fn role(&self) -> Role {
        match self {
            Self::View(_) => Role::Viewer,
            Self::Edit(_) => Role::Editor,
        }
    }

    /// Public, non-reversible name used for local storage. It differs between
    /// the roles, so what is stored for one never mixes with the other.
    pub fn room_id(&self) -> String {
        HEXLOWER.encode(&match self {
            Self::View(_) => self.id(),
            Self::Edit(RoomSecret(secret)) => short("fire-moss 2026-12 room id v1", secret),
        })
    }

    /// The key that gives `role`, or `None` when this one gives less.
    pub fn lowered(&self, role: Role) -> Option<Self> {
        match (role, self) {
            (Role::Editor, Self::View(_)) => None,
            (Role::Editor, Self::Edit(_)) => Some(self.clone()),
            (Role::Viewer, _) => Some(Self::View(self.view_key())),
        }
    }

    pub(crate) fn id(&self) -> RoomId {
        short("fire-moss 2026-12 view room id v1", &self.view_key().secret)
    }

    /// Key under which editors publish who is currently in the room.
    pub(crate) fn record_id(&self) -> PublicKey {
        self.view_key().record
    }

    pub(crate) fn record_key(&self) -> Option<SecretKey> {
        match self {
            Self::View(_) => None,
            Self::Edit(secret) => Some(secret.record_key()),
        }
    }

    pub(crate) fn prove(&self, claim: Claim<'_>) -> Proof {
        Proof {
            member: *self.member_hash(claim).as_bytes(),
            editor: match self {
                Self::View(_) => None,
                Self::Edit(secret) => Some(secret.edit_key().sign(&claim.signed_bytes())),
            },
        }
    }

    /// The role that `proof` establishes. `None` for strangers, and for anyone
    /// whose claim to be an editor is false.
    pub(crate) fn check(&self, claim: Claim<'_>, proof: &Proof) -> Option<Role> {
        // `blake3::Hash` compares in constant time.
        if self.member_hash(claim) != blake3::Hash::from_bytes(proof.member) {
            return None;
        }
        match &proof.editor {
            None => Some(Role::Viewer),
            Some(signature) => self
                .view_key()
                .editors
                .verify(&claim.signed_bytes(), signature)
                .is_ok()
                .then_some(Role::Editor),
        }
    }

    fn member_hash(&self, claim: Claim<'_>) -> blake3::Hash {
        let key = blake3::derive_key(
            "fire-moss 2026-12 membership proof v2",
            &self.view_key().secret,
        );
        blake3::keyed_hash(&key, &claim.bytes())
    }

    fn view_key(&self) -> ViewKey {
        match self {
            Self::View(key) => key.clone(),
            Self::Edit(secret) => secret.view_key(),
        }
    }
}

fn short(context: &str, secret: &[u8; 32]) -> RoomId {
    let mut id = [0; 16];
    id.copy_from_slice(&blake3::derive_key(context, secret)[..16]);
    id
}

/// Everything needed to join a room: a key to it and some members to dial.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invite {
    pub key: RoomKey,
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
    pub fn new(key: impl Into<RoomKey>, peers: impl IntoIterator<Item = EndpointAddr>) -> Self {
        Self {
            key: key.into(),
            peers: peers.into_iter().take(MAX_INVITE_PEERS).collect(),
        }
    }

    pub fn encode(&self) -> String {
        let encoded = match &self.key {
            // The layout of links from before there were viewers.
            RoomKey::Edit(secret) => postcard::to_extend(&(secret, &self.peers), vec![EDIT_INVITE]),
            RoomKey::View(key) => postcard::to_extend(&(key, &self.peers), vec![VIEW_INVITE]),
        };
        BASE64URL_NOPAD.encode(&encoded.expect("keys and addresses are always serializable"))
    }

    pub fn decode(text: &str) -> Result<Self, InviteError> {
        fn parse<K: Into<RoomKey> + for<'a> Deserialize<'a>>(
            bytes: &[u8],
        ) -> Result<Invite, InviteError> {
            let (key, peers): (K, Vec<EndpointAddr>) =
                postcard::from_bytes(bytes).map_err(|_| InviteError::Malformed)?;
            Ok(Invite::new(key, peers))
        }
        let bytes = BASE64URL_NOPAD
            .decode(text.trim().as_bytes())
            .map_err(|_| InviteError::Malformed)?;
        let (&version, rest) = bytes.split_first().ok_or(InviteError::Malformed)?;
        match version {
            EDIT_INVITE => parse::<RoomSecret>(rest),
            VIEW_INVITE => parse::<ViewKey>(rest),
            _ => Err(InviteError::UnsupportedVersion),
        }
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
    fn invites_round_trip() {
        let secret = RoomSecret::generate();
        for key in [RoomKey::from(secret.view_key()), secret.into()] {
            let invite = Invite::new(key, [addr(), addr()]);
            assert_eq!(Invite::decode(&invite.encode()), Ok(invite));
        }
    }

    /// A link and the name of its local data, made before there were viewers.
    #[test]
    fn links_from_earlier_versions_keep_working() {
        let old = [&[1][..], &[7; 32], &[0]].concat();
        let invite = Invite::decode(&BASE64URL_NOPAD.encode(&old)).expect("decodes");
        assert_eq!(invite.key, RoomSecret::from_bytes([7; 32]).into());
        assert_eq!(invite.encode(), BASE64URL_NOPAD.encode(&old));
        let name = blake3::derive_key("fire-moss 2026-12 room id v1", &[7; 32]);
        assert_eq!(invite.key.room_id(), HEXLOWER.encode(&name[..16]));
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
    fn a_view_invite_does_not_contain_the_secret() {
        let secret = RoomSecret::generate();
        let invite = Invite::new(secret.view_key(), []).encode();
        let bytes = BASE64URL_NOPAD.decode(invite.as_bytes()).expect("decodes");
        for private in [
            *secret.as_bytes(),
            secret.edit_key().to_bytes(),
            secret.record_key().to_bytes(),
        ] {
            assert!(!bytes.windows(32).any(|part| part == private));
        }
        let key = Invite::decode(&invite).expect("decodes").key;
        assert_eq!(key.role(), Role::Viewer);
        assert_eq!(key.lowered(Role::Editor), None);
        assert!(key.record_key().is_none());
    }

    #[test]
    fn roles_share_a_room_but_not_its_local_name() {
        let edit = RoomKey::from(RoomSecret::generate());
        let view = edit.lowered(Role::Viewer).expect("lowers");
        assert_eq!(edit.id(), view.id());
        assert_eq!(edit.record_id(), view.record_id());
        assert_ne!(edit.room_id(), view.room_id());
    }

    #[test]
    fn proofs_depend_on_every_input() {
        let edit = RoomKey::from(RoomSecret::generate());
        let view = edit.lowered(Role::Viewer).expect("lowers");
        let other = RoomKey::from(RoomSecret::generate());
        let a = SecretKey::generate().public();
        let b = SecretKey::generate().public();
        let claim = Claim {
            side: Side::Dialer,
            dialer: a,
            acceptor: b,
            session: &[1; 16],
        };
        for (key, role) in [(&edit, Role::Editor), (&view, Role::Viewer)] {
            let proof = key.prove(claim);
            assert_eq!(edit.check(claim, &proof), Some(role));
            assert_eq!(view.check(claim, &proof), Some(role));
            assert_eq!(other.check(claim, &proof), None);
            for changed in [
                Claim {
                    side: Side::Acceptor,
                    ..claim
                },
                Claim {
                    dialer: b,
                    acceptor: a,
                    ..claim
                },
                Claim {
                    session: &[2; 16],
                    ..claim
                },
            ] {
                assert_eq!(edit.check(changed, &proof), None);
            }
        }
    }

    #[test]
    fn a_viewer_cannot_pass_for_an_editor() {
        let edit = RoomKey::from(RoomSecret::generate());
        let view = edit.lowered(Role::Viewer).expect("lowers");
        let [me, editor, someone] = [(); 3].map(|()| SecretKey::generate().public());
        let mine = Claim {
            side: Side::Dialer,
            dialer: me,
            acceptor: someone,
            session: &[1; 16],
        };
        // Signed by a key of their own.
        let theirs = RoomKey::from(RoomSecret::generate()).prove(mine);
        let forged = view.prove(mine).signed_by(theirs);
        assert_eq!(edit.check(mine, &forged), None);
        // Taken from what an editor showed them.
        let shown = Claim {
            side: Side::Acceptor,
            acceptor: editor,
            ..mine
        };
        let forged = view.prove(mine).signed_by(edit.prove(shown));
        assert_eq!(edit.check(mine, &forged), None);
    }
}
