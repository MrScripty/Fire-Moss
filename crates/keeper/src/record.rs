//! What the keeper remembers about a board, besides its content.

use std::{fs, io, path::Path};

use data_encoding::HEXLOWER;
use fire_moss_net::Invite;
use iroh::{EndpointAddr, SecretKey};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::{
    folder,
    link::{Link, Route},
};

const FILE: &str = "board.json";
const VERSION: u32 = 1;

#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    version: u32,
    /// Opens the board, so it is as secret as the board is.
    invite: String,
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

    pub fn page(&self) -> &Url {
        &self.page
    }

    pub fn route(&self) -> Route {
        Route {
            relay: self.relay.clone().map(Into::into),
            isolated: self.isolated,
        }
    }

    /// Takes over what a newer link to the same board knows.
    pub fn update(&mut self, link: &Link) {
        self.invite = link.invite.encode();
        self.page = link.page.clone();
        self.relay = link.route.relay.as_deref().cloned();
        self.isolated = link.route.isolated;
        self.kept = true;
    }
}
