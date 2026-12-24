//! What the command line does to the folder while no keeper is running.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use crate::{
    board::size_on_disk,
    folder,
    keeper::{Added, KeeperError},
    link::Link,
    record::Record,
};

pub struct Found {
    pub id: String,
    pub record: Record,
    pub bytes: u64,
}

fn boards(folder: &Path) -> PathBuf {
    folder.join("boards")
}

/// All boards whose record can be read.
pub fn list(folder: &Path) -> io::Result<Vec<Found>> {
    let entries = match fs::read_dir(boards(folder)) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut found = Vec::new();
    for entry in entries {
        let path = entry?.path();
        let id = path.file_name().unwrap_or_default().to_string_lossy();
        match Record::load(&path) {
            Ok(record) => found.push(Found {
                id: id.into_owned(),
                record,
                bytes: size_on_disk(&path),
            }),
            Err(err) => eprintln!("Could not read {}: {err}", path.display()),
        }
    }
    found.sort_by_key(|board| board.record.added_at);
    Ok(found)
}

pub fn add(folder: &Path, link: &Link) -> Result<Added, KeeperError> {
    let secret = &link.invite.secret;
    let known = list(folder)?.into_iter().find(|board| {
        let invite = board.record.invite();
        invite.is_some_and(|invite| invite.secret == *secret)
    });
    if let Some(mut board) = known {
        let new = !board.record.kept;
        board.record.update(link);
        board.record.save(&boards(folder).join(&board.id))?;
        return Ok(Added { id: board.id, new });
    }
    let id = secret.room_id();
    let path = boards(folder).join(&id);
    folder::create_private(&path)?;
    Record::new(link, String::new()).save(&path)?;
    Ok(Added { id, new: true })
}

pub fn remove(folder: &Path, id: &str, delete: bool) -> Result<(), KeeperError> {
    let board = list(folder)?.into_iter().find(|board| board.id == id);
    let mut board = board.ok_or(KeeperError::Unknown)?;
    let path = boards(folder).join(&board.id);
    if delete {
        fs::remove_dir_all(path)?;
    } else {
        board.record.kept = false;
        board.record.save(&path)?;
    }
    Ok(())
}
