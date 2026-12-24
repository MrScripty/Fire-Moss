//! JavaScript bindings. Types here only convert; behaviour lives in `node`.

use std::rc::Rc;

use bytes::Bytes;
use iroh::{EndpointId, SecretKey};
use iroh_blobs::Hash;
use js_sys::{Function, Uint8Array};
use wasm_bindgen::prelude::*;

use crate::{Invite, Node, NodeConfig, NodeEvent, RelayChoice, Role, RoomMemory, RoomSecret};

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

fn js_error(err: impl std::fmt::Display) -> JsError {
    JsError::new(&err.to_string())
}

fn key_bytes(bytes: &[u8]) -> Result<[u8; 32], JsError> {
    bytes
        .try_into()
        .map_err(|_| JsError::new("expected exactly 32 bytes"))
}

fn peer_id(text: &str) -> Result<EndpointId, JsError> {
    text.parse().map_err(js_error)
}

/// Creates a new endpoint identity.
#[wasm_bindgen(js_name = generateIdentity)]
pub fn generate_identity() -> Vec<u8> {
    SecretKey::generate().to_bytes().to_vec()
}

/// Creates an invite to a brand new room.
#[wasm_bindgen(js_name = createRoom)]
pub fn create_room() -> String {
    Invite::new(RoomSecret::generate(), []).encode()
}

/// The content hash used as an asset's id.
#[wasm_bindgen(js_name = hashAsset)]
pub fn hash_asset(data: &[u8]) -> String {
    Hash::new(data).to_hex()
}

/// Stable local name for the room an invite leads to. Throws if the invite is
/// damaged, so it doubles as validation.
#[wasm_bindgen(js_name = roomId)]
pub fn room_id(invite: &str) -> Result<String, JsError> {
    Ok(Invite::decode(invite).map_err(js_error)?.key.room_id())
}

/// Whether an invite lets its holder edit. Throws if the invite is damaged.
#[wasm_bindgen(js_name = invitesEditor)]
pub fn invites_editor(invite: &str) -> Result<bool, JsError> {
    Ok(Invite::decode(invite).map_err(js_error)?.key.role() == Role::Editor)
}

/// Whether `RoomNode.spawn` would accept this as the memory of a room.
#[wasm_bindgen(js_name = isMemory)]
pub fn is_memory(bytes: &[u8]) -> bool {
    RoomMemory::from_bytes(bytes).is_ok()
}

/// An invite with the same key but no peer hints, for storing locally.
#[wasm_bindgen(js_name = bareInvite)]
pub fn bare_invite(invite: &str) -> Result<String, JsError> {
    let invite = Invite::decode(invite).map_err(js_error)?;
    Ok(Invite::new(invite.key, []).encode())
}

/// Something that happened in the room.
#[wasm_bindgen]
pub struct RoomEvent(NodeEvent);

#[wasm_bindgen]
impl RoomEvent {
    /// `online`, `offline`, `peer-up`, `peer-down`, `message`, `datagram`,
    /// `room-full`, `moved` or `link-replaced`.
    #[wasm_bindgen(getter)]
    pub fn kind(&self) -> String {
        match self.0 {
            NodeEvent::Online(true) => "online",
            NodeEvent::Online(false) => "offline",
            NodeEvent::PeerUp { .. } => "peer-up",
            NodeEvent::PeerDown(_) => "peer-down",
            NodeEvent::Message { .. } => "message",
            NodeEvent::Datagram { .. } => "datagram",
            NodeEvent::RoomFull => "room-full",
            NodeEvent::Moved { .. } => "moved",
            NodeEvent::LinkReplaced => "link-replaced",
        }
        .into()
    }

    /// The peer it is about. For `moved`, who replaced the link.
    #[wasm_bindgen(getter)]
    pub fn peer(&self) -> Option<String> {
        match &self.0 {
            NodeEvent::PeerUp { peer, .. }
            | NodeEvent::PeerDown(peer)
            | NodeEvent::Message { peer, .. }
            | NodeEvent::Datagram { peer, .. } => Some(peer.to_string()),
            NodeEvent::Moved { by, .. } => Some(by.to_string()),
            NodeEvent::Online(_) | NodeEvent::RoomFull | NodeEvent::LinkReplaced => None,
        }
    }

    /// For `peer-up` and `message`, whether the peer has proven that it may
    /// change the room.
    #[wasm_bindgen(getter, js_name = fromEditor)]
    pub fn from_editor(&self) -> bool {
        matches!(
            &self.0,
            NodeEvent::PeerUp { role, .. } | NodeEvent::Message { role, .. }
                if *role == Role::Editor
        )
    }

    /// The new invite of a `moved` event, without addresses.
    #[wasm_bindgen(getter)]
    pub fn invite(&self) -> Option<String> {
        match &self.0 {
            NodeEvent::Moved { invite, .. } => Some(invite.encode()),
            _ => None,
        }
    }

    #[wasm_bindgen(getter)]
    pub fn data(&self) -> Option<Uint8Array> {
        match &self.0 {
            NodeEvent::Message { data, .. } | NodeEvent::Datagram { data, .. } => {
                Some(Uint8Array::from(data.as_ref()))
            }
            _ => None,
        }
    }
}

/// A running member of a room.
#[wasm_bindgen]
pub struct RoomNode {
    // Shared so an in-flight call never blocks another one or `shutdown`.
    node: Rc<Node>,
}

#[wasm_bindgen]
impl RoomNode {
    /// `relay_url` replaces n0's public relays. `lookup_url` is the pkarr
    /// service used to find peers; without it only invite links work. `memory`
    /// is what `memory()` returned for this room before; damaged memory is
    /// refused.
    pub async fn spawn(
        identity: Vec<u8>,
        invite: String,
        relay_url: Option<String>,
        lookup_url: Option<String>,
        memory: Option<Vec<u8>>,
    ) -> Result<RoomNode, JsError> {
        let invite = Invite::decode(&invite).map_err(js_error)?;
        let relay = match relay_url {
            Some(url) => RelayChoice::Custom(url.parse().map_err(js_error)?),
            None => RelayChoice::Public,
        };
        let lookup_service = lookup_url
            .map(|url| url.parse())
            .transpose()
            .map_err(js_error)?;
        let node = Node::spawn(NodeConfig {
            secret_key: SecretKey::from_bytes(&key_bytes(&identity)?),
            room: invite.key,
            memory: match memory {
                Some(bytes) => RoomMemory::from_bytes(&bytes).map_err(js_error)?,
                None => RoomMemory::default(),
            },
            bootstrap: invite.peers,
            relay,
            lookup_service,
            store: None,
        })
        .await
        .map_err(js_error)?;
        Ok(Self {
            node: Rc::new(node),
        })
    }

    #[wasm_bindgen(getter)]
    pub fn id(&self) -> String {
        self.node.id().to_string()
    }

    /// `undefined` when we may not give that much away. The members `first` are
    /// named before others, as an invite has room for a few only.
    pub fn invite(&self, can_edit: bool, first: Vec<String>) -> Option<String> {
        let first: Vec<_> = first.iter().filter_map(|id| id.parse().ok()).collect();
        let role = if can_edit { Role::Editor } else { Role::Viewer };
        let invite = self.node.invite_naming(role, &first)?;
        Some(invite.encode())
    }

    /// To be stored with the invite after each `peer-up` and `moved`.
    pub fn memory(&self) -> Vec<u8> {
        self.node.memory().to_bytes()
    }

    /// The ids of everyone who may return, whether or not they are here.
    pub fn members(&self) -> Vec<String> {
        let members = self.node.members();
        members.iter().map(|member| member.id.to_string()).collect()
    }

    /// Makes the old link useless to all but ourselves and `stay`. Done when
    /// the `moved` event arrives.
    #[wasm_bindgen(js_name = replaceLink)]
    pub fn replace_link(&self, stay: Vec<String>) -> Result<(), JsError> {
        let stay = stay
            .iter()
            .map(|id| peer_id(id))
            .collect::<Result<_, _>>()?;
        self.node.replace_link(stay).map_err(js_error)
    }

    /// Resolves with the next event, or `undefined` after shutdown.
    #[wasm_bindgen(js_name = nextEvent)]
    pub async fn next_event(&self) -> Option<RoomEvent> {
        let node = self.node.clone();
        node.next_event().await.map(RoomEvent)
    }

    /// Sends reliably to `peer`, or to everyone when it is omitted.
    pub fn send(&self, data: Vec<u8>, peer: Option<String>) -> Result<(), JsError> {
        let to = peer.as_deref().map(peer_id).transpose()?;
        self.node.send(to, Bytes::from(data)).map_err(js_error)
    }

    /// Sends without delivery guarantees.
    #[wasm_bindgen(js_name = sendDatagram)]
    pub fn send_datagram(&self, data: Vec<u8>, peer: Option<String>) -> Result<(), JsError> {
        let to = peer.as_deref().map(peer_id).transpose()?;
        self.node
            .send_datagram(to, Bytes::from(data))
            .map_err(js_error)
    }

    /// Offers `data` to the room and returns its hash.
    #[wasm_bindgen(js_name = addAsset)]
    pub async fn add_asset(&self, data: Vec<u8>) -> Result<String, JsError> {
        let node = self.node.clone();
        let hash = node.add_asset(Bytes::from(data)).await.map_err(js_error)?;
        Ok(hash.to_hex())
    }

    /// Fetches an asset from whoever has it, calling `on_progress` with the
    /// number of bytes received.
    #[wasm_bindgen(js_name = fetchAsset)]
    pub async fn fetch_asset(
        &self,
        hash: String,
        max_size: f64,
        on_progress: Function,
    ) -> Result<Uint8Array, JsError> {
        let node = self.node.clone();
        let hash: Hash = hash
            .parse()
            .map_err(|_| js_error(crate::AssetError::InvalidHash))?;
        let data = node
            .fetch_asset(hash, max_size as u64, |bytes| {
                // A throwing progress callback must not abort the transfer.
                let _ = on_progress.call1(&JsValue::NULL, &JsValue::from_f64(bytes as f64));
            })
            .await
            .map_err(js_error)?;
        Ok(Uint8Array::from(data.as_ref()))
    }

    pub async fn shutdown(&self) {
        let node = self.node.clone();
        node.shutdown().await;
    }
}
