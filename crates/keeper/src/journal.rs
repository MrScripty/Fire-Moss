//! Saves a board's document as a list of changes, so that small edits cost
//! small writes, and rewrites it as one state when the list grows long.
//!
//! The file starts with [`MAGIC`]. Each record is a length, the start of the
//! BLAKE3 hash of its content, and the content. A crash can only damage the
//! end, and every change is complete in itself, so all that precedes the damage
//! is good.

use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use crate::folder;

const MAGIC: &[u8; 8] = b"FMKEEP1\n";
const CHECK: usize = 16;
const HEAD: usize = 4 + CHECK;
/// Below this size a long list costs nothing worth saving.
const REWRITE_ABOVE: u64 = 1024 * 1024;

pub struct Journal {
    path: PathBuf,
    /// `None` after a failure that left the file in an unknown condition.
    file: Option<File>,
    /// How much of the file is known to be good.
    length: u64,
    /// How long it was when it was last written as one state.
    base: u64,
    unsaved: bool,
}

/// What [`Journal::open`] found.
pub struct Opened {
    pub journal: Journal,
    pub records: Vec<Vec<u8>>,
    /// Where a copy of the file is, if part of it could not be read.
    pub damaged: Option<PathBuf>,
}

impl Journal {
    pub fn open(path: &Path) -> io::Result<Opened> {
        let content = match fs::read(path) {
            Ok(content) => content,
            Err(err) if err.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(err) => return Err(err),
        };
        let (records, length) = read_records(&content);
        let damaged = if length < content.len() {
            let aside = folder::set_aside(path)?;
            folder::replace(path, &content[..length])?;
            Some(aside)
        } else {
            None
        };
        let mut journal = Self {
            path: path.to_owned(),
            file: None,
            length: length as u64,
            base: records.first().map_or(0, |first| first.len() as u64),
            unsaved: false,
        };
        if length == 0 {
            folder::replace(path, MAGIC)?;
            journal.length = MAGIC.len() as u64;
        }
        journal.file = Some(journal.reopen()?);
        Ok(Opened {
            journal,
            records,
            damaged,
        })
    }

    fn reopen(&self) -> io::Result<File> {
        let mut file = File::options().read(true).write(true).open(&self.path)?;
        file.seek(SeekFrom::Start(self.length))?;
        Ok(file)
    }

    /// Bytes on disk.
    pub fn size(&self) -> u64 {
        self.length
    }

    /// Adds a change. It is safe from a power cut after [`Self::sync`]. After an
    /// error the document has to be written with [`Self::rewrite`].
    pub fn append(&mut self, content: &[u8]) -> io::Result<()> {
        let file = self.file.as_mut().ok_or_else(broken)?;
        let record = record(content)?;
        if let Err(err) = file.write_all(&record) {
            // Part of it may be there, and nothing may follow a broken record.
            self.file = None;
            return Err(err);
        }
        self.length += record.len() as u64;
        self.unsaved = true;
        Ok(())
    }

    pub fn sync(&mut self) -> io::Result<()> {
        if self.unsaved {
            let file = self.file.as_ref().ok_or_else(broken)?;
            if let Err(err) = file.sync_data() {
                // What the disk holds is unknown after this, also if a second try succeeds.
                self.file = None;
                return Err(err);
            }
            self.unsaved = false;
        }
        Ok(())
    }

    /// Whether the document should be written as one state now.
    pub fn wants_rewrite(&self) -> bool {
        self.file.is_none() || self.length > REWRITE_ABOVE.max(self.base.saturating_mul(3))
    }

    /// Replaces all changes by the state they led to.
    pub fn rewrite(&mut self, state: &[u8]) -> io::Result<()> {
        let mut content = MAGIC.to_vec();
        content.extend(record(state)?);
        // Windows does not replace a file that is open.
        self.file = None;
        folder::replace(&self.path, &content)?;
        self.length = content.len() as u64;
        self.base = state.len() as u64;
        self.unsaved = false;
        self.file = Some(self.reopen()?);
        Ok(())
    }
}

fn broken() -> io::Error {
    io::Error::other("an earlier change could not be saved")
}

fn check(content: &[u8]) -> [u8; CHECK] {
    let mut check = [0; CHECK];
    check.copy_from_slice(&blake3::hash(content).as_bytes()[..CHECK]);
    check
}

fn record(content: &[u8]) -> io::Result<Vec<u8>> {
    let length = u32::try_from(content.len())
        .map_err(|_| io::Error::other("the board is too large to save"))?;
    let mut record = Vec::with_capacity(HEAD + content.len());
    record.extend(length.to_le_bytes());
    record.extend(check(content));
    record.extend(content);
    Ok(record)
}

/// The records up to the first damaged one, and where the good part ends.
fn read_records(content: &[u8]) -> (Vec<Vec<u8>>, usize) {
    let mut records = Vec::new();
    let Some(mut rest) = content.strip_prefix(MAGIC) else {
        return (records, 0);
    };
    let mut good = MAGIC.len();
    while let Some(found) = read_record(&mut rest) {
        good += HEAD + found.len();
        records.push(found);
    }
    (records, good)
}

fn read_record(rest: &mut &[u8]) -> Option<Vec<u8>> {
    let mut head = [0; HEAD];
    rest.read_exact(&mut head).ok()?;
    let (length, expected) = head.split_first_chunk::<4>()?;
    let length = usize::try_from(u32::from_le_bytes(*length)).ok()?;
    let (content, after) = rest.split_at_checked(length)?;
    if check(content) != expected {
        return None;
    }
    *rest = after;
    Some(content.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filled(records: &[&[u8]]) -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::tempdir().expect("folder");
        let path = folder.path().join("document.log");
        let mut journal = Journal::open(&path).expect("creates").journal;
        for record in records {
            journal.append(record).expect("appends");
        }
        journal.sync().expect("saves");
        (folder, path)
    }

    #[test]
    fn returns_what_was_saved() {
        let (_folder, path) = filled(&[b"one", b"", b"three"]);
        let opened = Journal::open(&path).expect("opens");
        assert_eq!(opened.records, [&b"one"[..], b"", b"three"]);
        assert!(opened.damaged.is_none());

        let mut journal = opened.journal;
        journal.rewrite(b"state").expect("rewrites");
        journal.append(b"more").expect("appends");
        let opened = Journal::open(&path).expect("opens");
        assert_eq!(opened.records, [&b"state"[..], b"more"]);
        assert_eq!(opened.journal.size(), fs::metadata(&path).unwrap().len());
    }

    #[test]
    fn loses_only_a_change_that_was_cut_off() {
        let (_folder, path) = filled(&[b"one", b"two"]);
        let whole = fs::read(&path).expect("reads");
        fs::write(&path, &whole[..whole.len() - 1]).expect("cuts");
        let opened = Journal::open(&path).expect("opens");
        assert_eq!(opened.records, [b"one"]);
        assert_eq!(
            fs::read(opened.damaged.expect("sets a copy aside")).expect("reads"),
            whole[..whole.len() - 1]
        );
        // What comes next is not written behind the damage.
        let mut journal = opened.journal;
        journal.append(b"three").expect("appends");
        let opened = Journal::open(&path).expect("opens");
        assert_eq!(opened.records, [&b"one"[..], b"three"]);
        assert!(opened.damaged.is_none());
    }

    #[test]
    fn keeps_a_copy_of_files_it_cannot_read() {
        let (_folder, path) = filled(&[b"one"]);
        for garbage in [&b"not a journal"[..], &[0; 4096]] {
            fs::write(&path, garbage).expect("damages");
            let opened = Journal::open(&path).expect("opens");
            assert!(opened.records.is_empty());
            let aside = opened.damaged.expect("sets a copy aside");
            assert_eq!(fs::read(aside).expect("reads"), garbage);
        }
        let mut flipped = filled(&[b"one"]);
        let mut content = fs::read(&flipped.1).expect("reads");
        *content.last_mut().expect("not empty") ^= 1;
        fs::write(&flipped.1, content).expect("damages");
        flipped.1 = flipped.1.clone();
        assert!(Journal::open(&flipped.1).expect("opens").records.is_empty());
    }

    #[test]
    fn asks_for_a_rewrite_when_changes_outgrow_the_state() {
        let (_folder, path) = filled(&[]);
        let mut journal = Journal::open(&path).expect("opens").journal;
        assert!(!journal.wants_rewrite());
        journal.append(&vec![0; 2 * 1024 * 1024]).expect("appends");
        assert!(journal.wants_rewrite());
        journal.rewrite(&vec![0; 1024 * 1024]).expect("rewrites");
        assert!(!journal.wants_rewrite());
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_write_is_repaired_by_a_rewrite() {
        let (_folder, path) = filled(&[b"one"]);
        let mut journal = Journal::open(&path).expect("opens").journal;
        // A file that cannot be written stands in for a full disk.
        journal.file = Some(File::open(&path).expect("opens"));
        assert!(journal.append(b"two").is_err());
        assert!(journal.append(b"three").is_err() && journal.wants_rewrite());
        journal.rewrite(b"all").expect("rewrites");
        assert_eq!(Journal::open(&path).expect("opens").records, [b"all"]);
    }
}
