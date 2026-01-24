pub mod messages;

#[cfg(target_arch = "wasm32")]
mod wasm_backend;

#[cfg(target_arch = "wasm32")]
pub use wasm_backend::*;
