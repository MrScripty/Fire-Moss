//! Finds current members of a room when nobody from the invite is online.
//!
//! Members keep a small signed record, stored under a key derived from the
//! room secret, listing endpoint ids that are in the room right now. Only
//! people with the secret can locate or write it. It lives on the same pkarr
//! service iroh already uses to look up endpoint addresses.

use std::{collections::HashSet, time::Duration};

use iroh::{EndpointAddr, EndpointId, SecretKey, address_lookup::PkarrRelayClient};
use iroh_dns::pkarr::{SignedPacket, Timestamp};
use n0_future::time::sleep;
use tokio::sync::mpsc;
use tracing::debug;

use crate::{gate::Members, mesh::Command};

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
    pub key: SecretKey,
    pub local: EndpointId,
    pub members: Members,
    pub commands: mpsc::Sender<Command>,
}

impl Rendezvous {
    /// Runs until dropped. Failures are retried on the next round: rendezvous
    /// only helps people find each other and never affects live connections.
    pub async fn run(self) {
        loop {
            if self.round().await.is_err() {
                return;
            }
            let interval = if self.members.borrow().is_empty() {
                LONELY_INTERVAL_SECS
            } else {
                CHECK_INTERVAL_SECS
            };
            let jitter = rand::random_range(0..4000);
            sleep(Duration::from_millis(interval * 1000 + jitter)).await;
        }
    }

    /// `Err` means the mesh is gone.
    async fn round(&self) -> Result<(), mpsc::error::SendError<Command>> {
        let record = match self.client.resolve(self.key.public()).await {
            Ok(packet) => Some(packet),
            Err(err) => {
                // Also the normal answer for a brand new room.
                debug!("no rendezvous record: {err:#}");
                None
            }
        };
        let listed: Vec<EndpointId> = record.as_ref().map(parse).unwrap_or_default();
        let strangers: Vec<EndpointAddr> = listed
            .iter()
            .filter(|id| **id != self.local)
            .map(|id| EndpointAddr::new(*id))
            .collect();
        if !strangers.is_empty() {
            self.commands.send(Command::Learned(strangers)).await?;
        }

        let fresh = record.is_some_and(|packet| {
            let age = Timestamp::now()
                .as_micros()
                .saturating_sub(packet.timestamp().as_micros());
            Duration::from_micros(age) < REFRESH_AFTER
        });
        if !(fresh && listed.contains(&self.local)) {
            self.publish(&listed).await;
        }
        Ok(())
    }

    async fn publish(&self, listed: &[EndpointId]) {
        let members = self.members.borrow().clone();
        let ids = select_listed(self.local, &members, listed);
        let values: Vec<String> = ids.iter().map(|id| id.to_z32()).collect();
        let packet =
            match SignedPacket::from_txt_strings(&self.key, RECORD_NAME, values, RECORD_TTL_SECS) {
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

/// Ourselves first, then peers we are connected to, then ids others listed
/// that we could not confirm. Unconfirmed ids fall off as real ones appear.
fn select_listed(
    local: EndpointId,
    members: &HashSet<EndpointId>,
    listed: &[EndpointId],
) -> Vec<EndpointId> {
    let mut out = vec![local];
    for id in members.iter().chain(listed) {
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
    fn connected_members_outrank_unconfirmed_ids() {
        let local = SecretKey::generate().public();
        let member = SecretKey::generate().public();
        let stale: Vec<EndpointId> = (0..MAX_LISTED)
            .map(|_| SecretKey::generate().public())
            .collect();
        let chosen = select_listed(local, &HashSet::from([member]), &stale);
        assert_eq!(chosen.len(), MAX_LISTED);
        assert_eq!(chosen[..2], [local, member]);
    }
}
