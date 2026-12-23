//! Restricts a protocol to peers that have proven room membership.

use std::{collections::HashSet, time::Duration};

use iroh::{
    EndpointId,
    endpoint::Connection,
    protocol::{AcceptError, ProtocolHandler},
};
use n0_future::time::timeout;
use tokio::sync::watch;

use crate::wire::close;

pub(crate) type Members = watch::Receiver<HashSet<EndpointId>>;

/// A peer may ask for an asset just before our side has finished registering
/// it, so give the mesh handshake a moment to complete.
const MEMBERSHIP_GRACE: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
pub(crate) struct MembersOnly<P> {
    pub inner: P,
    pub members: Members,
}

impl<P: ProtocolHandler> ProtocolHandler for MembersOnly<P> {
    async fn accept(&self, conn: Connection) -> Result<(), AcceptError> {
        let id = conn.remote_id();
        let mut members = self.members.clone();
        let is_member = timeout(MEMBERSHIP_GRACE, members.wait_for(|set| set.contains(&id)))
            .await
            .is_ok_and(|found| found.is_ok());
        if !is_member {
            conn.close(close::NOT_A_MEMBER.into(), b"not a member");
            return Ok(());
        }
        self.inner.accept(conn).await
    }

    async fn shutdown(&self) {
        self.inner.shutdown().await;
    }
}
