//! A board's shared document, compatible with Yjs in the browser.
//!
//! The keeper only passes on what members wrote. It never changes anything,
//! and understands no more than the title and which files are referred to.

use std::{
    collections::BTreeSet,
    panic::{AssertUnwindSafe, catch_unwind},
};

use iroh_blobs::Hash;
use yrs::{
    Any, Array, ArrayRef, Doc, Map, MapRef, OffsetKind, Options, Out, ReadTxn, Snapshot, Text,
    Transact, Update,
    types::text::YChange,
    updates::{decoder::Decode, encoder::Encode},
};

/// The field that refers to a file, wherever in the document it is.
const ASSET_FIELD: &str = "asset";
const MAX_TITLE: usize = 120;
/// Anything nested deeper was not made by the app.
const MAX_DEPTH: usize = 64;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum DocumentError {
    #[error("the change could not be read")]
    Unreadable,
    /// The document may be inconsistent, and has to be loaded again.
    #[error("the change broke the document")]
    Broken,
}

pub struct Document {
    doc: Doc,
}

impl Default for Document {
    fn default() -> Self {
        Self::new()
    }
}

impl Document {
    pub fn new() -> Self {
        let mut options = Options {
            offset_kind: OffsetKind::Utf16,
            ..Options::default()
        };
        // Would add changes of its own.
        options.cleanup_formatting = false;
        Self {
            doc: Doc::with_options(options),
        }
    }

    /// Takes in a change. Returns the part of it that was new, if any.
    pub fn apply(&mut self, update: &[u8]) -> Result<Option<Vec<u8>>, DocumentError> {
        let apply = || {
            let update = Update::decode_v1(update).map_err(|_| DocumentError::Unreadable)?;
            let mut txn = self.doc.transact_mut();
            txn.apply_update(update)
                .map_err(|_| DocumentError::Broken)?;
            let changed = txn.before_state() != &txn.state_vector() || !txn.delete_set().is_empty();
            Ok(changed.then(|| txn.encode_update_v1()))
        };
        // Members can send anything. What one of them sends must not end the
        // program, and with it the other boards.
        catch_unwind(AssertUnwindSafe(apply)).unwrap_or(Err(DocumentError::Broken))
    }

    /// Says what we have, including deletions, for others to compare.
    pub fn snapshot(&self) -> Vec<u8> {
        self.doc.transact().snapshot().encode_v1()
    }

    /// What someone with this snapshot is missing, or `None` if we have the same.
    pub fn missing_from(&self, snapshot: &[u8]) -> Result<Option<Vec<u8>>, DocumentError> {
        let theirs = Snapshot::decode_v1(snapshot).map_err(|_| DocumentError::Unreadable)?;
        let txn = self.doc.transact();
        if theirs == txn.snapshot() {
            return Ok(None);
        }
        Ok(Some(txn.encode_state_as_update_v1(&theirs.state_map)))
    }

    /// The whole document as one change.
    pub fn state(&self) -> Vec<u8> {
        self.doc
            .transact()
            .encode_state_as_update_v1(&Default::default())
    }

    pub fn title(&self) -> String {
        let txn = self.doc.transact();
        let Some(meta) = txn.root_refs().find(|(name, _)| *name == "meta") else {
            return String::new();
        };
        let title = as_map(&meta.1).and_then(|meta| meta.get(&txn, "title"));
        match title {
            Some(Out::Any(Any::String(title))) => title.chars().take(MAX_TITLE).collect(),
            _ => String::new(),
        }
    }

    /// Every file that anything in the document refers to.
    pub fn assets(&self) -> BTreeSet<Hash> {
        let txn = self.doc.transact();
        let mut found = BTreeSet::new();
        for (_, root) in txn.root_refs() {
            collect(&txn, &root, 0, &mut found);
        }
        found
    }
}

/// The named entries of any shared type. Types that arrived from elsewhere do
/// not say what they are until someone uses them, so this does not ask.
fn as_map(value: &Out) -> Option<MapRef> {
    match value {
        Out::YMap(map) => Some(map.clone()),
        Out::UndefinedRef(branch) => Some(MapRef::from(*branch)),
        _ => None,
    }
}

fn collect(txn: &impl ReadTxn, value: &Out, depth: usize, found: &mut BTreeSet<Hash>) {
    if depth > MAX_DEPTH {
        return;
    }
    if let Some(map) = as_map(value) {
        for (key, entry) in map.iter(txn) {
            match &entry {
                Out::Any(any) => collect_field(key, any, depth, found),
                shared => collect(txn, shared, depth + 1, found),
            }
        }
    }
    match value {
        Out::YArray(array) => collect_list(txn, array, depth, found),
        Out::UndefinedRef(branch) => collect_list(txn, &ArrayRef::from(*branch), depth, found),
        Out::YText(text) => {
            for part in text.diff(txn, YChange::identity) {
                collect(txn, &part.insert, depth + 1, found);
            }
        }
        Out::Any(any) => collect_plain(any, depth, found),
        _ => {}
    }
}

fn collect_list(txn: &impl ReadTxn, list: &ArrayRef, depth: usize, found: &mut BTreeSet<Hash>) {
    for entry in list.iter(txn) {
        collect(txn, &entry, depth + 1, found);
    }
}

/// Looks through plain JSON values.
fn collect_plain(value: &Any, depth: usize, found: &mut BTreeSet<Hash>) {
    if depth > MAX_DEPTH {
        return;
    }
    match value {
        Any::Map(map) => {
            for (key, entry) in map.iter() {
                collect_field(key, entry, depth, found);
            }
        }
        Any::Array(entries) => {
            for entry in entries.iter() {
                collect_plain(entry, depth + 1, found);
            }
        }
        _ => {}
    }
}

fn collect_field(key: &str, value: &Any, depth: usize, found: &mut BTreeSet<Hash>) {
    match value {
        Any::String(text) if key == ASSET_FIELD => found.extend(asset_hash(text)),
        nested => collect_plain(nested, depth + 1, found),
    }
}

/// Reads 64 lowercase hexadecimal digits, the only form the app writes.
pub fn asset_hash(text: &str) -> Option<Hash> {
    let plain = text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    plain.then(|| text.parse().ok()).flatten()
}

#[cfg(test)]
mod tests {
    use yrs::{ArrayPrelim, MapPrelim, TextPrelim, WriteTxn, any};

    use super::*;

    fn hash(name: &str) -> (Hash, String) {
        let hash = Hash::new(name);
        (hash, hash.to_hex())
    }

    /// Edits a document as another member would, and returns its whole state.
    fn written(edit: impl FnOnce(&mut yrs::TransactionMut)) -> Vec<u8> {
        let doc = Doc::new();
        edit(&mut doc.transact_mut());
        doc.transact()
            .encode_state_as_update_v1(&Default::default())
    }

    #[test]
    fn finds_files_anywhere_in_the_document() {
        let names = ["item", "plain", "listed", "nested", "root", "embedded"];
        let [item, plain, listed, nested, root, embedded] = names.map(hash);
        let state = written(|txn| {
            let items = txn.get_or_insert_map("items");
            let entry = items.insert(txn, "a", MapPrelim::default());
            entry.insert(txn, "asset", item.1.clone());
            entry.insert(txn, "history", any!([{"asset": (plain.1.clone())}, 7]));
            let versions = entry.insert(txn, "versions", ArrayPrelim::default());
            let version = versions.push_back(txn, MapPrelim::default());
            version.insert(txn, "asset", listed.1.clone());
            versions.push_back(txn, any!({"deep": {"asset": (nested.1.clone())}}));
            txn.get_or_insert_map("cover")
                .insert(txn, "asset", root.1.clone());
            let text = txn.get_or_insert_text("text");
            text.push(txn, "words");
            text.insert_embed(txn, 2, any!({"asset": (embedded.1.clone())}));
            let note = entry.insert(txn, "text", TextPrelim::new("asset"));
            note.push(txn, &hash("only written about").1);
            // None of these are references.
            entry.insert(txn, "other", hash("other").1);
            let shouted = entry.insert(txn, "loud", MapPrelim::default());
            shouted.insert(txn, "asset", hash("loud").1.to_uppercase());
            shouted.insert(txn, "asset2", hash("asset2").1);
        });
        let mut document = Document::new();
        assert!(document.apply(&state).expect("applies").is_some());
        let expected = [item, plain, listed, nested, root, embedded].map(|(hash, _)| hash);
        assert_eq!(document.assets(), expected.into());
    }

    #[test]
    fn tells_what_is_new_and_what_is_missing() {
        let state = written(|txn| {
            let meta = txn.get_or_insert_map("meta");
            meta.insert(txn, "title", "Moss 🌿");
        });
        let (mut a, mut b) = (Document::new(), Document::new());
        assert!(a.apply(&state).expect("applies").is_some());
        assert_eq!(a.apply(&state), Ok(None), "known already");
        assert_eq!(a.title(), "Moss 🌿");
        let missing = a.missing_from(&b.snapshot()).expect("reads");
        b.apply(&missing.expect("something is missing"))
            .expect("applies");
        assert_eq!(b.title(), "Moss 🌿");
        assert_eq!(a.missing_from(&b.snapshot()), Ok(None));
    }

    #[test]
    fn passes_deletions_on() {
        let doc = Doc::new();
        let items = doc.get_or_insert_map("items");
        items.insert(&mut doc.transact_mut(), "a", 1);
        let (mut a, mut b) = (Document::new(), Document::new());
        let state = |doc: &Doc| {
            doc.transact()
                .encode_state_as_update_v1(&Default::default())
        };
        a.apply(&state(&doc)).expect("applies");
        b.apply(&state(&doc)).expect("applies");
        items.remove(&mut doc.transact_mut(), "a");
        assert!(a.apply(&state(&doc)).expect("applies").is_some());
        // The state vectors are equal now. Only the deletions differ.
        let missing = a.missing_from(&b.snapshot()).expect("reads");
        let news = b.apply(&missing.expect("a deletion is missing"));
        assert!(news.expect("applies").is_some());
        assert_eq!(a.missing_from(&b.snapshot()), Ok(None));
    }

    #[test]
    fn refuses_what_it_cannot_read() {
        let mut document = Document::new();
        for garbage in [&[][..], &[1], &[255; 40], b"hello"] {
            assert!(document.apply(garbage).is_err());
            assert!(document.missing_from(garbage).is_err());
        }
        assert_eq!(document.title(), "");
    }
}
