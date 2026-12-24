//! The messages that members of a board exchange, as far as the keeper needs
//! them. The browser's side is in `web/src/lib/net/protocol.ts`,
//! `board/sync.ts` and `board/presence.svelte.ts`.

use bytes::Bytes;
use iroh_blobs::Hash;
use serde_json::{Value, json};

const SYNC_STATE: u8 = 0;
const SYNC_UPDATE: u8 = 1;
const PRESENCE: u8 = 2;
const CONTROL: u8 = 3;

const MAX_NAME: usize = 40;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Message {
    /// A snapshot of what the sender has.
    SyncState(Bytes),
    /// A change to the document.
    SyncUpdate(Bytes),
    Presence(Bytes),
    Control(Bytes),
}

impl Message {
    pub fn encode(&self) -> Bytes {
        let (kind, data) = match self {
            Self::SyncState(data) => (SYNC_STATE, data),
            Self::SyncUpdate(data) => (SYNC_UPDATE, data),
            Self::Presence(data) => (PRESENCE, data),
            Self::Control(data) => (CONTROL, data),
        };
        let mut message = Vec::with_capacity(1 + data.len());
        message.push(kind);
        message.extend_from_slice(data);
        message.into()
    }

    /// `None` for what the keeper has no use for, such as shared screens.
    pub fn decode(message: &Bytes) -> Option<Self> {
        let data = message.slice(1.min(message.len())..);
        match *message.first()? {
            SYNC_STATE => Some(Self::SyncState(data)),
            SYNC_UPDATE => Some(Self::SyncUpdate(data)),
            PRESENCE => Some(Self::Presence(data)),
            CONTROL => Some(Self::Control(data)),
            _ => None,
        }
    }

    /// Whether only editors may send this. The browser's list is `CHANGES_BOARD`.
    pub fn changes_board(&self) -> bool {
        matches!(self, Self::SyncUpdate(_))
    }

    /// Asks members to offer a file that they may have saved but not loaded.
    pub fn asset_wanted(hash: Hash) -> Self {
        let text = json!({ "t": "asset-wanted", "hash": hash.to_hex() }).to_string();
        Self::Control(text.into())
    }
}

/// Cuts a name short. The browser counts in UTF-16, and refuses longer ones.
pub fn short_name(name: &str) -> String {
    let mut length = 0;
    let fits = |c: &char| {
        length += c.len_utf16();
        length <= MAX_NAME
    };
    name.trim().chars().take_while(fits).collect()
}

/// What the keeper tells about itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Keeping {
    pub name: String,
    /// Files that are on the board but not here yet.
    pub missing: usize,
    /// Files that nobody has who is here, so they may never come.
    pub nowhere: usize,
    /// Whether files are missing because there is no room for them.
    pub full: bool,
}

/// Announces [`Keeping`] as Yjs awareness, which is how members say who they are.
///
/// There is no `user` in it. Pages from before keepers existed take only those
/// who have one for people, and ignore the rest.
pub struct Announcer {
    client: u32,
    clock: u64,
}

impl Default for Announcer {
    fn default() -> Self {
        Self {
            client: rand::random(),
            clock: 0,
        }
    }
}

impl Announcer {
    pub fn announce(&mut self, keeping: &Keeping) -> Message {
        self.clock += 1;
        let Keeping {
            name,
            missing,
            nowhere,
            full,
        } = keeping;
        let state = json!({ "keeper": { "name": name, "missing": missing, "nowhere": nowhere, "full": full } });
        let state = state.to_string();
        let mut data = Vec::with_capacity(state.len() + 24);
        for number in [1, self.client.into(), self.clock, state.len() as u64] {
            write_number(&mut data, number);
        }
        data.extend(state.into_bytes());
        Message::Presence(data.into())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Who {
    Person(String),
    Keeper(String),
}

/// Reads who is at the other end from what they say about themselves.
pub fn decode_presence(data: &[u8]) -> Option<Who> {
    let mut rest = data;
    if read_number(&mut rest)? != 1 {
        return None;
    }
    let _client = read_number(&mut rest)?;
    let _clock = read_number(&mut rest)?;
    let length = usize::try_from(read_number(&mut rest)?).ok()?;
    let state: Value = serde_json::from_slice(rest.get(..length)?).ok()?;
    let name = |who: &str| Some(short_name(state.get(who)?.get("name")?.as_str()?));
    match name("keeper") {
        Some(keeper) => Some(Who::Keeper(keeper)),
        None => name("user").map(Who::Person),
    }
}

/// Seven bits per byte, the lowest first. The highest bit says that more follow.
fn write_number(out: &mut Vec<u8>, mut number: u64) {
    while number > 0x7f {
        out.push((number & 0x7f) as u8 | 0x80);
        number >>= 7;
    }
    out.push(number as u8);
}

fn read_number(rest: &mut &[u8]) -> Option<u64> {
    let mut number = 0;
    for shift in (0..63).step_by(7) {
        let (&byte, after) = rest.split_first()?;
        *rest = after;
        number |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some(number);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn announcements_can_be_read() {
        let mut announcer = Announcer::default();
        let keeping = Keeping {
            name: "Moss attic 🌿".into(),
            missing: 300,
            nowhere: 1,
            full: false,
        };
        for _ in 0..200 {
            let message = announcer.announce(&keeping).encode();
            let Some(Message::Presence(data)) = Message::decode(&message) else {
                panic!("not a presence message");
            };
            assert_eq!(
                decode_presence(&data),
                Some(Who::Keeper(keeping.name.clone()))
            );
        }
    }

    #[test]
    fn reads_what_the_browser_sends() {
        // From `encodeAwarenessUpdate` of y-protocols, for client 2^32 - 2.
        let mut data = vec![1, 0xfe, 0xff, 0xff, 0xff, 0x0f, 1];
        let state = br##"{"user":{"name":"Ana","color":"#b3203a"},"pointer":null}"##;
        data.push(state.len() as u8);
        data.extend(state);
        assert_eq!(decode_presence(&data), Some(Who::Person("Ana".into())));
        for end in 0..data.len() {
            assert_eq!(decode_presence(&data[..end]), None);
        }
    }

    #[test]
    fn names_are_cut_at_whole_characters() {
        assert_eq!(short_name("  Ana "), "Ana");
        assert_eq!(short_name(&"🌿".repeat(30)), "🌿".repeat(20));
    }

    #[test]
    fn ignores_what_it_does_not_know() {
        assert_eq!(Message::decode(&Bytes::new()), None);
        assert_eq!(Message::decode(&Bytes::from_static(&[4, 1, 2])), None);
        assert_eq!(decode_presence(&[0xff; 30]), None);
        assert_eq!(
            Message::decode(&Bytes::from_static(&[0])),
            Some(Message::SyncState(Bytes::new()))
        );
    }
}
