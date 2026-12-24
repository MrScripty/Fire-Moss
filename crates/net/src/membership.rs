//! Who belongs to a room, and how a room moves to a new secret.
//!
//! There is no server that could withdraw a secret. To shut someone out, an
//! editor makes a new one and names everyone who stays. Members pass that
//! [`Move`] on over connections that already prove who is at the other end, so
//! the connections, and all that runs over them, carry on. Whoever was away
//! proves the old secret when they return, and gets the new one if they were
//! named.
//!
//! The list says who stays, not who has to go: someone nobody thought of is
//! left out instead of let in.

use std::time::Duration;

use iroh::EndpointId;
use n0_future::time::Instant;
use serde::{Deserialize, Serialize};

use crate::room::{Role, RoomId, RoomKey};

/// Enough for everyone who ever comes to a room of this kind.
const MAX_MEMBERS: usize = 256;
/// How many earlier secrets members can still return with.
const MAX_PREVIOUS: usize = 4;
/// Two people may replace the link at the same moment. Within this time one of
/// the two replacements wins; later ones cannot pull people out of a room that
/// they settled in.
const RIVAL_WINDOW: Duration = Duration::from_secs(30);
const MEMORY_VERSION: u8 = 1;

/// Someone who proved that they belong to the room.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Member {
    pub id: EndpointId,
    /// The most that they have proven so far.
    pub role: Role,
}

/// What a member should store next to its key: with it, a restarted node
/// recognises those who were away while the link was replaced. Holds secrets.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomMemory {
    /// Keys this room had before, newest last.
    previous: Vec<RoomKey>,
    /// Everyone met under the current key or named in the move to it, in the
    /// order they were last seen.
    members: Vec<Member>,
    /// Who replaced the link last.
    moved_by: Option<EndpointId>,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("the stored list of members is damaged or from an incompatible version")]
pub struct MemoryError;

impl RoomMemory {
    pub fn to_bytes(&self) -> Vec<u8> {
        postcard::to_extend(self, vec![MEMORY_VERSION]).expect("memory is always serializable")
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, MemoryError> {
        match bytes.split_first() {
            Some((&MEMORY_VERSION, rest)) => postcard::from_bytes(rest).map_err(|_| MemoryError),
            _ => Err(MemoryError),
        }
    }

    pub(crate) fn members(&self) -> &[Member] {
        &self.members
    }
}

/// The room has a new secret. Sent by editors to everyone who stays.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Move {
    /// The room this replaces.
    pub from: RoomId,
    /// Gives the recipient the role they had.
    pub key: RoomKey,
    /// Who replaced the link, according to the sender.
    pub by: EndpointId,
    /// Everyone who stays.
    members: Vec<Member>,
}

impl Move {
    /// What to tell a member who has proven `role`, or `None` when they are
    /// not to have it. Someone listed as a viewer who turns up with the old
    /// edit link got that from somewhere else, so they get nothing.
    pub fn for_member(&self, id: EndpointId, role: Role) -> Option<Self> {
        let listed = self.members.iter().find(|member| member.id == id)?;
        if listed.role < role {
            return None;
        }
        Some(Self {
            key: self.key.lowered(role)?,
            ..self.clone()
        })
    }

    pub fn names(&self, id: EndpointId) -> bool {
        self.members.iter().any(|member| member.id == id)
    }

    pub fn ids(&self) -> impl Iterator<Item = EndpointId> {
        self.members.iter().map(|member| member.id)
    }
}

/// The room as it is now, for everything that has to prove or check something.
#[derive(Clone, Debug)]
pub(crate) struct Membership {
    pub key: RoomKey,
    pub memory: RoomMemory,
    /// When the key last changed while this node was running.
    moved_at: Option<Instant>,
}

impl Membership {
    pub fn new(key: RoomKey, memory: RoomMemory) -> Self {
        Self {
            key,
            memory,
            moved_at: None,
        }
    }

    pub fn meet(&mut self, id: EndpointId, role: Role) {
        let members = &mut self.memory.members;
        let known = members.iter().position(|member| member.id == id);
        let before = known.map(|at| members.remove(at).role);
        members.push(Member {
            id,
            role: before.map_or(role, |before| before.max(role)),
        });
        if members.len() > MAX_MEMBERS {
            members.remove(0);
        }
    }

    /// Others may still be hearing about the new secret.
    pub fn is_settling(&self) -> bool {
        self.moved_at.is_some_and(|at| at.elapsed() < RIVAL_WINDOW)
    }

    pub fn previous(&self) -> impl Iterator<Item = &RoomKey> {
        self.memory.previous.iter().rev()
    }

    /// The way here for someone who has just proven `role` with a previous key.
    pub fn move_from(&self, previous: &RoomKey, id: EndpointId, role: Role) -> Option<Move> {
        Move {
            from: previous.id(),
            key: self.key.clone(),
            by: self.memory.moved_by?,
            members: self.memory.members.clone(),
        }
        .for_member(id, role)
    }

    /// Makes a new secret for `local` and those in `stay`.
    pub fn plan_move(&self, local: EndpointId, stay: &[EndpointId], key: RoomKey) -> Move {
        let mut members = self.memory.members.clone();
        members.retain(|member| member.id != local && stay.contains(&member.id));
        members.push(Member {
            id: local,
            role: self.key.role(),
        });
        Move {
            from: self.key.id(),
            key,
            by: local,
            members,
        }
    }

    pub fn follow(&mut self, step: &Move, local: EndpointId) {
        let before = std::mem::replace(&mut self.key, step.key.clone());
        let previous = &mut self.memory.previous;
        previous.push(before);
        if previous.len() > MAX_PREVIOUS {
            previous.remove(0);
        }
        self.memory.members = step.members.clone();
        self.memory.members.retain(|member| member.id != local);
        self.memory.members.truncate(MAX_MEMBERS);
        self.memory.moved_by = Some(step.by);
        self.moved_at = Some(Instant::now());
    }
}

struct Step {
    from: RoomId,
    to: RoomId,
    at: Instant,
    /// Everyone who was to stay, when this node made the move itself.
    named: Option<Vec<EndpointId>>,
}

/// The moves this node made while it was running, to settle rival ones.
#[derive(Default)]
pub(crate) struct Trail(Vec<Step>);

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// Known already, lost against ours, or of no concern to us.
    Ignore,
    /// `named` are those who were to stay in all moves of our own that are now
    /// void, if there are any.
    Follow { named: Option<Vec<EndpointId>> },
}

impl Trail {
    /// Whether to follow a move that a connected editor told us about. Everyone
    /// who hears of two rival moves picks the same one.
    pub fn judge(&mut self, current: RoomId, from: RoomId, to: RoomId) -> Verdict {
        if to == current {
            return Verdict::Ignore;
        }
        if from == current {
            return Verdict::Follow { named: None };
        }
        let Some(at) = self.0.iter().position(|step| step.from == from) else {
            return Verdict::Ignore;
        };
        let ours = &self.0[at];
        if ours.to <= to || ours.at.elapsed() > RIVAL_WINDOW {
            return Verdict::Ignore;
        }
        let void = self.0.split_off(at);
        Verdict::Follow {
            named: void
                .into_iter()
                .filter_map(|step| step.named)
                .reduce(|mut all, named| {
                    all.retain(|id| named.contains(id));
                    all
                }),
        }
    }

    pub fn record(&mut self, from: RoomId, to: RoomId, named: Option<Vec<EndpointId>>) {
        self.0.retain(|step| step.at.elapsed() <= RIVAL_WINDOW);
        self.0.push(Step {
            from,
            to,
            at: Instant::now(),
            named,
        });
    }
}

#[cfg(test)]
mod tests {
    use iroh::SecretKey;

    use super::*;
    use crate::room::RoomSecret;

    fn id() -> EndpointId {
        SecretKey::generate().public()
    }

    fn key() -> RoomKey {
        RoomSecret::generate().into()
    }

    #[test]
    fn only_those_named_get_the_new_key_and_never_more_than_they_had() {
        let [me, editor, viewer, removed] = [(); 4].map(|()| id());
        let mut room = Membership::new(key(), RoomMemory::default());
        let old = room.key.clone();
        for (id, role) in [
            (editor, Role::Editor),
            (viewer, Role::Viewer),
            (removed, Role::Editor),
        ] {
            room.meet(id, role);
        }
        let step = room.plan_move(me, &[editor, viewer], key());
        room.follow(&step, me);

        let given = |id, role| room.move_from(&old, id, role).map(|step| step.key.role());
        assert_eq!(given(editor, Role::Editor), Some(Role::Editor));
        assert_eq!(given(editor, Role::Viewer), Some(Role::Viewer));
        assert_eq!(given(viewer, Role::Viewer), Some(Role::Viewer));
        assert_eq!(given(viewer, Role::Editor), None);
        assert_eq!(given(removed, Role::Editor), None);
        assert_eq!(given(id(), Role::Editor), None);
    }

    #[test]
    fn viewers_have_nothing_to_hand_over_to_editors() {
        let [me, editor, viewer] = [(); 3].map(|()| id());
        let mut room = Membership::new(key(), RoomMemory::default());
        room.meet(editor, Role::Editor);
        room.meet(viewer, Role::Viewer);
        let step = room.plan_move(me, &[editor, viewer], key());
        let theirs = step.for_member(viewer, Role::Viewer).expect("is named");
        assert!(theirs.for_member(editor, Role::Editor).is_none());
    }

    #[test]
    fn memory_survives_storage() {
        let [me, other] = [(); 2].map(|()| id());
        let mut room = Membership::new(key(), RoomMemory::default());
        room.meet(other, Role::Viewer);
        room.follow(&room.plan_move(me, &[other], key()), me);
        let bytes = room.memory.to_bytes();
        assert_eq!(RoomMemory::from_bytes(&bytes), Ok(room.memory));
        assert_eq!(RoomMemory::from_bytes(&[]), Err(MemoryError));
        assert_eq!(
            RoomMemory::from_bytes(&bytes[..bytes.len() - 1]),
            Err(MemoryError)
        );
    }

    #[test]
    fn rival_moves_have_the_same_winner_in_either_order() {
        let (start, low, high) = ([5; 16], [1; 16], [2; 16]);
        let [stays, shut_out] = [(); 2].map(|()| id());
        let mut trail = Trail::default();
        trail.record(start, high, Some(vec![stays]));
        assert_eq!(
            trail.judge(high, start, low),
            Verdict::Follow {
                named: Some(vec![stays])
            }
        );
        let mut trail = Trail::default();
        trail.record(start, low, Some(vec![stays]));
        assert_eq!(trail.judge(low, start, high), Verdict::Ignore);
        // Also when the losing side has moved on since.
        let mut trail = Trail::default();
        trail.record(start, high, Some(vec![stays, shut_out]));
        trail.record(high, [0; 16], Some(vec![stays]));
        assert_eq!(
            trail.judge([0; 16], start, low),
            Verdict::Follow {
                named: Some(vec![stays])
            }
        );
    }

    #[test]
    fn a_settled_room_ignores_moves_from_elsewhere() {
        let mut trail = Trail::default();
        assert_eq!(trail.judge([3; 16], [5; 16], [1; 16]), Verdict::Ignore);
        assert_eq!(trail.judge([3; 16], [5; 16], [3; 16]), Verdict::Ignore);
    }
}
