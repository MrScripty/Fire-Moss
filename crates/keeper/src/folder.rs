//! The folder everything is kept in, and careful writing into it.

use std::{
    env,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

/// Where the platform keeps the data of programs.
pub fn default_path() -> Option<PathBuf> {
    let home = env::home_dir();
    if cfg!(windows) {
        let local = env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let base = local.or_else(|| Some(home?.join("AppData/Local")))?;
        Some(base.join("Fire Moss Keeper"))
    } else if cfg!(target_os = "macos") {
        Some(home?.join("Library/Application Support/Fire Moss Keeper"))
    } else {
        let xdg = env::var_os("XDG_DATA_HOME").filter(|value| !value.is_empty());
        let base = xdg
            .map(PathBuf::from)
            .or_else(|| Some(home?.join(".local/share")))?;
        Some(base.join("fire-moss-keeper"))
    }
}

/// Creates a folder that only this user can look into. It holds the keys to boards.
pub fn create_private(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

/// Options for a file that only this user can read.
pub fn private_file() -> OpenOptions {
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
}

/// Replaces a file as a whole. After a crash either the old or the new content is there.
pub fn replace(path: &Path, content: &[u8]) -> io::Result<()> {
    let new = path.with_extension("new");
    let mut file = private_file()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&new)?;
    file.write_all(content)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&new, path)?;
    sync_parent(path)
}

/// Makes a new name in a folder survive a power cut.
pub fn sync_parent(path: &Path) -> io::Result<()> {
    // Windows cannot open folders, and records names by itself.
    if cfg!(unix)
        && let Some(parent) = path.parent()
    {
        File::open(parent)?.sync_all()?;
    }
    Ok(())
}

/// Moves something damaged out of the way, without deleting it.
pub fn set_aside(path: &Path) -> io::Result<PathBuf> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let mut attempt = 0;
    loop {
        let suffix = if attempt == 0 {
            String::new()
        } else {
            format!("-{attempt}")
        };
        let aside = path.with_file_name(format!("{name}.damaged-{}{suffix}", now()));
        if !aside.exists() {
            fs::rename(path, &aside)?;
            return Ok(aside);
        }
        attempt += 1;
    }
}

/// Seconds since 1970.
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_files_that_only_their_owner_can_read() {
        let folder = tempfile::tempdir().expect("folder");
        let inside = folder.path().join("a/b");
        create_private(&inside).expect("creates");
        let path = inside.join("keys.json");
        replace(&path, b"one").expect("writes");
        replace(&path, b"two").expect("replaces");
        assert_eq!(fs::read(&path).expect("reads"), b"two");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path| fs::metadata(path).expect("exists").permissions().mode() & 0o777;
            assert_eq!(mode(&path), 0o600);
            assert_eq!(mode(&inside), 0o700);
        }
        let aside = set_aside(&path).expect("moves");
        assert!(!path.exists() && aside.exists());
    }
}
