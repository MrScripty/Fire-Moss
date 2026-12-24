//! What the keeper remembers about a board, besides its content.

use std::{fs, io, path::Path};

use data_encoding::{BASE64, HEXLOWER};
use fire_moss_net::{Invite, Role, RoomKey, RoomMemory};
use iroh::{EndpointAddr, SecretKey};
use serde::{Deserialize, Serialize};
use tracing::warn;
use url::Url;

use crate::{
    folder,
    link::{Link, Route},
    room::Membership,
};

const FILE: &str = "board.json";
const VERSION: u32 = 1;
/// More former links than this are not recognised any more.
const MAX_FORMERLY: usize = 64;

#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    version: u32,
    /// Opens the board, so it is as secret as the board is.
    invite: String,
    /// Stored in one piece with the invite, because they only fit together.
    memory: String,
    /// Names of the rooms that earlier links led to. They open nothing.
    formerly: Vec<String>,
    /// The link was replaced, and nobody has told us the new one.
    pub outdated: bool,
    /// The same as long as the board is kept, so that invites that name this
    /// keeper go on working.
    key: String,
    /// Where the app is that opens the board.
    page: Url,
    relay: Option<Url>,
    isolated: bool,
    /// Whether to keep it online. Without, only the copy is here.
    pub kept: bool,
    pub title: String,
    pub added_at: u64,
    pub changed_at: Option<u64>,
    /// Members seen lately, to find the board again after a restart.
    pub peers: Vec<EndpointAddr>,
}

impl Record {
    pub fn new(link: &Link, title: String) -> Self {
        Self {
            version: VERSION,
            invite: link.invite.encode(),
            memory: BASE64.encode(&RoomMemory::default().to_bytes()),
            formerly: Vec::new(),
            outdated: false,
            key: HEXLOWER.encode(&SecretKey::generate().to_bytes()),
            page: link.page.clone(),
            relay: link.route.relay.as_deref().cloned(),
            isolated: link.route.isolated,
            kept: true,
            title,
            added_at: folder::now(),
            changed_at: None,
            peers: Vec::new(),
        }
    }

    pub fn load(board: &Path) -> io::Result<Self> {
        let record: Self = serde_json::from_slice(&fs::read(board.join(FILE))?)?;
        // Finds damage now rather than when it matters.
        if record.version != VERSION || record.invite().is_none() || record.key().is_none() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(record)
    }

    pub fn save(&self, board: &Path) -> io::Result<()> {
        folder::replace(&board.join(FILE), &serde_json::to_vec_pretty(self)?)
    }

    pub fn invite(&self) -> Option<Invite> {
        Invite::decode(&self.invite).ok()
    }

    pub fn key(&self) -> Option<SecretKey> {
        let bytes = HEXLOWER.decode(self.key.as_bytes()).ok()?;
        Some(SecretKey::from_bytes(&bytes.try_into().ok()?))
    }

    pub fn membership(&self) -> Option<Membership> {
        let memory = BASE64.decode(self.memory.as_bytes()).ok();
        let memory = memory.and_then(|bytes| RoomMemory::from_bytes(&bytes).ok());
        Some(Membership {
            key: self.invite()?.key,
            memory: memory.unwrap_or_else(|| {
                // Only matters to those who were away when the link was replaced.
                warn!("the list of members could not be read, and starts anew");
                RoomMemory::default()
            }),
        })
    }

    /// Remembers what the room says about our membership.
    pub fn follow(&mut self, membership: &Membership) {
        let known = self.invite().map(|invite| invite.key);
        if let Some(known) = known.filter(|known| *known != membership.key) {
            self.formerly.push(room_name(&known));
            if self.formerly.len() > MAX_FORMERLY {
                self.formerly.remove(0);
            }
            self.invite = Invite::new(membership.key.clone(), []).encode();
            self.outdated = false;
        }
        self.memory = BASE64.encode(&membership.memory.to_bytes());
    }

    pub fn may_edit(&self) -> bool {
        self.invite()
            .is_some_and(|invite| invite.key.role() == Role::Editor)
    }

    /// Whether `key` opens this board, or did before the link was replaced.
    pub fn knows(&self, key: &RoomKey) -> bool {
        self.is_open_to(key) || self.formerly.contains(&room_name(key))
    }

    fn is_open_to(&self, key: &RoomKey) -> bool {
        self.invite()
            .is_some_and(|invite| room_name(&invite.key) == room_name(key))
    }

    pub fn page(&self) -> &Url {
        &self.page
    }

    /// Everyone who may lead us to the board.
    pub fn known(&self) -> Vec<EndpointAddr> {
        let invited = self.invite().map_or_else(Vec::new, |invite| invite.peers);
        self.peers.iter().cloned().chain(invited).collect()
    }

    pub fn route(&self) -> Route {
        Route {
            relay: self.relay.clone().map(Into::into),
            isolated: self.isolated,
        }
    }

    /// Takes over what another link to the same board knows, and keeps the
    /// board from now on. Returns whether that makes a difference to a keeper
    /// who is in the room.
    pub fn update(&mut self, link: &Link) -> bool {
        let current = self.is_open_to(&link.invite.key);
        let gains = !self.may_edit() && link.invite.key.role() == Role::Editor;
        let loses = self.may_edit() && link.invite.key.role() != Role::Editor;
        let matters = current && (gains || self.outdated);
        // An old link knows nothing that is still true, and one that only lets
        // people look must not take away that we can edit.
        if current && !loses {
            self.invite = link.invite.encode();
            self.page = link.page.clone();
            self.relay = link.route.relay.as_deref().cloned();
            self.isolated = link.route.isolated;
        }
        self.kept = true;
        self.outdated = false;
        matters
    }
}

/// The same for everyone who is in the room, whatever they may do.
fn room_name(key: &RoomKey) -> String {
    let look_only = key.lowered(Role::Viewer);
    look_only.expect("everyone may look").room_id()
}
