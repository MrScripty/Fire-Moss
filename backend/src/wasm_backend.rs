use wasm_bindgen::prelude::*;
use web_sys::{BroadcastChannel, MessageEvent};

use crate::messages::ServerMessage;

#[wasm_bindgen]
pub struct WasmBackend {
    peer_id: String,
    channel: BroadcastChannel,
    _onmessage: Closure<dyn FnMut(MessageEvent)>,
}

#[wasm_bindgen]
impl WasmBackend {
    #[wasm_bindgen(constructor)]
    pub fn new(room: String, on_event: js_sys::Function) -> Result<WasmBackend, JsValue> {
        console_error_panic_hook::set_once();

        let peer_id = uuid::Uuid::new_v4().to_string();
        let channel_name = format!("fire-moss-{}", room);
        let channel = BroadcastChannel::new(&channel_name)?;

        let peer_id_clone = peer_id.clone();
        let on_event_clone = on_event.clone();
        let callback = Closure::wrap(Box::new(move |event: MessageEvent| {
            if let Some(payload) = event.data().as_string() {
                if let Ok(msg) = serde_json::from_str::<ServerMessage>(&payload) {
                    if let ServerMessage::Cursor { peer_id, .. } = msg {
                        if peer_id == peer_id_clone {
                            return;
                        }
                    }
                }
                let _ = on_event_clone.call1(&JsValue::NULL, &JsValue::from_str(&payload));
            }
        }) as Box<dyn FnMut(_)>);

        channel.set_onmessage(Some(callback.as_ref().unchecked_ref()));

        let hello = ServerMessage::Hello {
            peer_id: peer_id.clone(),
            doc_ticket: None,
        };
        if let Ok(payload) = serde_json::to_string(&hello) {
            let _ = on_event.call1(&JsValue::NULL, &JsValue::from_str(&payload));
        }

        Ok(WasmBackend {
            peer_id,
            channel,
            _onmessage: callback,
        })
    }

    #[wasm_bindgen(js_name = peerId)]
    pub fn peer_id(&self) -> String {
        self.peer_id.clone()
    }

    #[wasm_bindgen(js_name = sendCursor)]
    pub fn send_cursor(&self, x: f32, y: f32) -> Result<(), JsValue> {
        let msg = ServerMessage::Cursor {
            peer_id: self.peer_id.clone(),
            x,
            y,
            ts: now_millis(),
        };
        let payload = serde_json::to_string(&msg).unwrap_or_default();
        self.channel.post_message(&JsValue::from_str(&payload))
    }

    #[wasm_bindgen(js_name = sendDocUpdate)]
    pub fn send_doc_update(&self, text: String) -> Result<(), JsValue> {
        let msg = ServerMessage::DocUpdate { text };
        let payload = serde_json::to_string(&msg).unwrap_or_default();
        self.channel.post_message(&JsValue::from_str(&payload))
    }
}

fn now_millis() -> u64 {
    js_sys::Date::now() as u64
}
