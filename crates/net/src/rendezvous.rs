//! Finds current members of a room when nobody from the invite is online.
//!
//! Editors keep a small signed record, stored under a key derived from the room
//! secret, listing the editors who are in the room right now. Only members can
//! locate it, and only editors can write it. It lives on the same pkarr service
//! iroh already uses to look up endpoint addresses.
//!
//! After the link was replaced, editors also keep the record of the old room
//! up to date, so that members who were away find someone who can tell them.

use std::{collections::HashMap, time::Duration};

use iroh::{EndpointAddr, EndpointId, SecretKey, address_lookup::PkarrRelayClient};
use iroh_dns::pkarr::{SignedPacket, Timestamp};
use n0_future::time::{Instant, sleep};
use tokio::sync::{mpsc, watch};
use tracing::debug;

use crate::{
    gate::Members,
    membership::Membership,
    mesh::Command,
    room::{Role, RoomId, RoomKey},
};

const RECORD_NAME: &str = "_fire-moss";
const RECORD_TTL_SECS: u32 = 60;
/// Keeps the record well under pkarr's 1000 byte limit.
const MAX_LISTED: usize = 8;
const CHECK_INTERVAL_SECS: u64 = 45;
/// While alone, look for others more eagerly.
const LONELY_INTERVAL_SECS: u64 = 12;
/// Republish before the service may consider the record abandoned.
const REFRESH_AFTER: Duration = Duration::from_secs(4 * 60);

pub(crate) struct Rendezvous {
    pub client: PkarrRelayClient,
    pub membership: watch::Receiver<Membership>,
    pub local: EndpointId,
    pub members: Members,
    pub commands: mpsc::Sender<Command>,
}

impl Rendezvous {
    /// Runs until dropped. Failures are retried on the next round: rendezvous
    /// only helps people find each other and never affects live connections.
    pub async fn run(mut self) {
        let mut refreshed: HashMap<RoomId, Instant> = HashMap::new();
        loop {
            let membership = self.membership.borrow_and_update().clone();
            if self.round(&membership.key).await.is_err() {
                return;
            }
            for key in membership.previous() {
                self.leave_word(key, &mut refreshed).await;
            }
            let interval = if self.members.borrow().is_empty() {
                LONELY_INTERVAL_SECS
            } else {
                CHECK_INTERVAL_SECS
            };
            let jitter = rand::random_range(0..4000);
            let room = membership.key.id();
            tokio::select! {
                () = sleep(Duration::from_millis(interval * 1000 + jitter)) => {}
                // A new link has no record yet. Members come and go more often.
                changed = self.membership.wait_for(|now| now.key.id() != room) => {
                    if changed.is_err() {
                        return;
                    }
                }
            }
        }
    }

    /// `Err` means the mesh is gone.
    async fn round(&self, key: &RoomKey) -> Result<(), mpsc::error::SendError<Command>> {
        let record = self.look_up(key).await;
        let listed: Vec<EndpointId> = record.as_ref().map(parse).unwrap_or_default();
        let strangers: Vec<EndpointAddr> = listed
            .iter()
            .filter(|id| **id != self.local)
            .map(|id| EndpointAddr::new(*id))
            .collect();
        if !strangers.is_empty() {
            self.commands.send(Command::Learned(strangers)).await?;
        }

        // Viewers cannot sign, and nobody could learn anything from them.
        let Some(signer) = key.record_key() else {
            return Ok(());
        };
        let fresh = record.is_some_and(|packet| {
            let age = Timestamp::now()
                .as_micros()
                .saturating_sub(packet.timestamp().as_micros());
            Duration::from_micros(age) < REFRESH_AFTER
        });
        if !(fresh && listed.contains(&self.local)) {
            let editors: Vec<EndpointId> = self
                .members
                .borrow()
                .iter()
                .filter(|(_, role)| **role == Role::Editor)
                .map(|(id, _)| *id)
                .collect();
            self.publish(&signer, &editors, &listed).await;
        }
        Ok(())
    }

    /// Lists only ourselves and who is there already: the others look after
    /// themselves, and new ones are nobody's business who has an old link.
    async fn leave_word(&self, key: &RoomKey, refreshed: &mut HashMap<RoomId, Instant>) {
        let Some(signer) = key.record_key() else {
            return;
        };
        let last = refreshed.get(&key.id());
        if last.is_some_and(|at| at.elapsed() < REFRESH_AFTER) {
            return;
        }
        let listed = self.look_up(key).await.as_ref().map(parse);
        self.publish(&signer, &[], &listed.unwrap_or_default())
            .await;
        refreshed.insert(key.id(), Instant::now());
    }

    async fn look_up(&self, key: &RoomKey) -> Option<SignedPacket> {
        match self.client.resolve(key.record_id()).await {
            Ok(packet) => Some(packet),
            Err(err) => {
                // Also the normal answer for a brand new room.
                debug!("no rendezvous record: {err:#}");
                None
            }
        }
    }

    async fn publish(&self, signer: &SecretKey, editors: &[EndpointId], listed: &[EndpointId]) {
        let ids = select_listed(self.local, editors, listed);
        let values: Vec<String> = ids.iter().map(|id| id.to_z32()).collect();
        let packet =
            match SignedPacket::from_txt_strings(signer, RECORD_NAME, values, RECORD_TTL_SECS) {
                Ok(packet) => packet,
                Err(err) => {
                    debug!("could not build rendezvous record: {err:#}");
                    return;
                }
            };
        if let Err(err) = self.client.publish(&packet).await {
            debug!("could not publish rendezvous record: {err:#}");
        }
    }
}

fn parse(packet: &SignedPacket) -> Vec<EndpointId> {
    packet
        .txt_records(RECORD_NAME)
        .iter()
        .filter_map(|value| EndpointId::from_z32(value).ok())
        .take(MAX_LISTED)
        .collect()
}

/// Ourselves first, then editors we are connected to, then ids others listed
/// that we could not confirm. Unconfirmed ids fall off as real ones appear.
fn select_listed(
    local: EndpointId,
    editors: &[EndpointId],
    listed: &[EndpointId],
) -> Vec<EndpointId> {
    let mut out = vec![local];
    for id in editors.iter().chain(listed) {
        if out.len() == MAX_LISTED {
            break;
        }
        if !out.contains(id) {
            out.push(*id);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_record_round_trips() {
        let ids: Vec<EndpointId> = (0..MAX_LISTED)
            .map(|_| SecretKey::generate().public())
            .collect();
        let key = SecretKey::generate();
        let values: Vec<String> = ids.iter().map(|id| id.to_z32()).collect();
        let packet = SignedPacket::from_txt_strings(&key, RECORD_NAME, values, RECORD_TTL_SECS)
            .expect("record fits");
        assert_eq!(parse(&packet), ids);
    }

    #[test]
    fn connected_editors_outrank_unconfirmed_ids() {
        let local = SecretKey::generate().public();
        let editor = SecretKey::generate().public();
        let stale: Vec<EndpointId> = (0..MAX_LISTED)
            .map(|_| SecretKey::generate().public())
            .collect();
        let chosen = select_listed(local, &[editor], &stale);
        assert_eq!(chosen.len(), MAX_LISTED);
        assert_eq!(chosen[..2], [local, editor]);
    }
}
