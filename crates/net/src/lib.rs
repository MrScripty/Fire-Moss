//! Peer-to-peer room networking for Fire Moss.
//!
//! A *room* is a 32 byte secret. Everyone who holds it can find the other
//! members, prove membership to them, and exchange messages and assets. A key
//! derived from it makes a *viewer*, who can do the same but cannot prove to be
//! an *editor*. There is no application server: see `README.md` for what iroh's
//! relays do and do not see.
//!
//! What a program that joins a room has to do itself:
//!
//! - Ignore every [`NodeEvent::Message`] that changes something unless its
//!   `role` is [`Role::Editor`]. The node carries messages without knowing what
//!   they mean.
//! - Store the invite and [`Node::memory`], and replace both when
//!   [`NodeEvent::Moved`] arrives. The node itself carries on.
//! - Keep its endpoint id. Members who were away when the link was replaced are
//!   recognised by it.
//!
//! The core compiles natively (for tests) and to WebAssembly (for the app);
//! only the JavaScript bindings in `wasm` are browser specific.

mod gate;
mod membership;
mod mesh;
mod node;
mod rendezvous;
mod room;
mod wire;

#[cfg(all(target_family = "wasm", target_os = "unknown"))]
mod wasm;

pub use membership::{Member, MemoryError, RoomMemory};
pub use node::{
    AssetError, Node, NodeConfig, NodeEvent, RelayChoice, ReplaceError, SendError, SpawnError,
};
pub use room::{Invite, InviteError, Role, RoomKey, RoomSecret, ViewKey};
