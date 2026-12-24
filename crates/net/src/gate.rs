//! Restricts a protocol to peers that have proven room membership.

use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use iroh::{
    EndpointId,
    endpoint::Connection,
    protocol::{AcceptError, ProtocolHandler},
};
use n0_future::time::timeout;
use tokio::sync::watch;

use crate::{room::Role, wire::close};

/// Everyone connected right now, and what they may do.
pub(crate) type Members = watch::Receiver<HashMap<EndpointId, Role>>;

/// A peer may ask for an asset just before our side has finished registering
/// it, so give the mesh handshake a moment to complete.
const MEMBERSHIP_GRACE: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
pub(crate) struct MembersOnly<P> {
    pub inner: P,
    pub members: Members,
    /// Those who lost access while we were running.
    pub barred: watch::Receiver<HashSet<EndpointId>>,
}

impl<P: ProtocolHandler> ProtocolHandler for MembersOnly<P> {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        let id = conn.remote_id();
        let mut members = self.members.clone();
        let is_member = timeout(
            MEMBERSHIP_GRACE,
            members.wait_for(|set| set.contains_key(&id)),
        )
        .await
        .is_ok_and(|found| found.is_ok());
        if !is_member {
            conn.close(close::NOT_A_MEMBER.into(), b"not a member");
            return Ok(());
        }
        let mut barred = self.barred.clone();
        let losing_access = async {
            // Fails when the node shuts down, which ends this as well.
            let _ = barred.wait_for(|set| set.contains(&id)).await;
        };
        tokio::select! {
            result = self.inner.accept(conn.clone()) => result,
            () = losing_access => {
                conn.close(close::REPLACED.into(), b"link replaced");
                Ok(())
            }
        }
    }

    async fn shutdown(&self) {
        self.inner.shutdown().await;
    }
}
