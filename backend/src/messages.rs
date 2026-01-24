use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMessage {
    Cursor { x: f32, y: f32 },
    DocUpdate { text: String },
    Ping,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    Hello {
        peer_id: String,
        doc_ticket: Option<String>,
    },
    Cursor { peer_id: String, x: f32, y: f32, ts: u64 },
    DocUpdate { text: String },
    DocState { text: String },
}
