//! Peer-to-peer room networking for Fire Moss.
//!
//! A *room* is a 32 byte secret. Everyone who holds it can find the other
//! members, prove membership to them, and exchange messages and assets. There
//! is no application server: see `README.md` for what iroh's relays do and do
//! not see.
//!
//! The core compiles natively (for tests) and to WebAssembly (for the app);
//! only the JavaScript bindings in `wasm` are browser specific.

mod gate;
mod mesh;
mod node;
mod rendezvous;
mod room;
mod wire;

#[cfg(all(target_family = "wasm", target_os = "unknown"))]
mod wasm;

pub use node::{AssetError, Node, NodeConfig, NodeEvent, RelayChoice, SendError, SpawnError};
pub use room::{Invite, InviteError, RoomSecret};
