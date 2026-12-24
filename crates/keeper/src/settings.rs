//! What applies to the whole keeper.

use std::{fs, io, path::Path};

use data_encoding::BASE64URL_NOPAD;
use serde::{Deserialize, Serialize};

use crate::{folder, protocol::short_name};

const FILE: &str = "keeper.json";
const VERSION: u32 = 1;
const DEFAULT_LIMIT: u64 = 10 * 1000 * 1000 * 1000;

#[derive(Clone, Serialize, Deserialize)]
pub struct Settings {
    version: u32,
    /// What members of the boards see.
    pub name: String,
    /// In bytes, for all boards together.
    pub storage_limit: u64,
    /// Lets a browser use the control page. Whoever has it can open every board.
    pub key: String,
    /// Whether websites may use Pumas Library through the keeper.
    pub pumas: bool,
    /// Websites that may add boards without asking.
    pub sites: Vec<Site>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Site {
    pub origin: String,
    /// The hash of what the website has to show.
    token: String,
    pub since: u64,
}

/// A long random text that nobody can guess.
pub fn secret() -> String {
    BASE64URL_NOPAD.encode(&rand::random::<[u8; 32]>())
}

/// Compares in the same time wherever the difference is.
pub fn same_secret(a: &str, b: &str) -> bool {
    blake3::hash(a.as_bytes()) == blake3::hash(b.as_bytes())
}

impl Settings {
    fn new() -> Self {
        let host = gethostname::gethostname();
        let name = short_name(&host.to_string_lossy());
        Self {
            version: VERSION,
            name: if name.is_empty() {
                "a computer".into()
            } else {
                name
            },
            storage_limit: DEFAULT_LIMIT,
            key: secret(),
            pumas: true,
            sites: Vec::new(),
        }
    }

    pub fn load(folder: &Path) -> io::Result<Self> {
        let path = folder.join(FILE);
        match fs::read(&path) {
            Ok(content) => {
                let settings: Self = serde_json::from_slice(&content)?;
                if settings.version != VERSION {
                    return Err(io::Error::other("it is from a newer version of the keeper"));
                }
                Ok(settings)
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let settings = Self::new();
                settings.save(folder)?;
                Ok(settings)
            }
            Err(err) => Err(err),
        }
    }

    pub fn save(&self, folder: &Path) -> io::Result<()> {
        folder::replace(&folder.join(FILE), &serde_json::to_vec_pretty(self)?)
    }

    /// Remembers a website, and returns what it has to show from now on.
    pub fn trust(&mut self, origin: &str) -> String {
        let token = secret();
        self.sites.push(Site {
            origin: origin.to_owned(),
            token: blake3::hash(token.as_bytes()).to_string(),
            since: folder::now(),
        });
        token
    }

    pub fn trusts(&self, origin: &str, token: &str) -> bool {
        let shown = blake3::hash(token.as_bytes());
        self.sites.iter().any(|site| {
            site.origin == origin && blake3::Hash::from_hex(&site.token).is_ok_and(|h| h == shown)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn are_the_same_after_a_restart() {
        let folder = tempfile::tempdir().expect("folder");
        let mut first = Settings::load(folder.path()).expect("creates");
        assert!(!first.name.is_empty());
        let token = first.trust("https://example.org");
        first.save(folder.path()).expect("saves");
        let second = Settings::load(folder.path()).expect("loads");
        assert_eq!(second.key, first.key);
        assert!(second.trusts("https://example.org", &token));
        assert!(!second.trusts("https://example.com", &token));
        assert!(!second.trusts("https://example.org", ""));
        let saved = fs::read_to_string(folder.path().join(FILE)).expect("reads");
        assert!(!saved.contains(&token), "only its hash is kept");
    }

    #[test]
    fn damage_is_reported_instead_of_replaced() {
        let folder = tempfile::tempdir().expect("folder");
        fs::write(folder.path().join(FILE), "{").expect("writes");
        assert!(Settings::load(folder.path()).is_err());
        assert_eq!(
            fs::read(folder.path().join(FILE)).expect("still there"),
            b"{"
        );
    }
}
