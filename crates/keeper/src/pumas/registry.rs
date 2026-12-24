//! The database in which Pumas records the libraries that are open.

use std::{env, path::PathBuf, time::Duration};

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use tracing::debug;

use super::Endpoint;

/// Many entries belong to libraries that were closed.
const NEWEST: &str =
    "SELECT description_json FROM http_services ORDER BY owner_started_at DESC LIMIT 20";

#[derive(Debug, Clone)]
pub struct Registry {
    path: PathBuf,
}

impl Registry {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// Where Pumas puts it. `None` if the platform does not say where that is.
    pub fn default_location() -> Option<Self> {
        let set = |name| env::var_os(name).filter(|value| !value.is_empty());
        if let Some(path) = set("PUMAS_REGISTRY_DB_PATH") {
            return Some(Self::new(path.into()));
        }
        let home = env::home_dir();
        let config = if cfg!(windows) {
            let roaming = set("APPDATA").map(PathBuf::from);
            roaming.or_else(|| Some(home?.join("AppData/Roaming")))?
        } else if cfg!(target_os = "macos") {
            home?.join("Library/Application Support")
        } else {
            let xdg = set("XDG_CONFIG_HOME").map(PathBuf::from);
            xdg.or_else(|| Some(home?.join(".config")))?
        };
        Some(Self::new(config.join("pumas").join("registry.db")))
    }

    /// The addresses in it, the newest first. Takes a moment.
    pub fn endpoints(&self) -> Vec<Endpoint> {
        // Opening it would create it otherwise.
        if !self.path.is_file() {
            return Vec::new();
        }
        self.read().unwrap_or_else(|err| {
            debug!("could not read the registry of Pumas: {err}");
            Vec::new()
        })
    }

    fn read(&self) -> rusqlite::Result<Vec<Endpoint>> {
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let connection = Connection::open_with_flags(&self.path, flags)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        let mut statement = connection.prepare(NEWEST)?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let endpoint = |text: String| {
            let description: Value = serde_json::from_str(&text).ok()?;
            Endpoint::parse(description.get("endpoint")?.as_str()?)
        };
        Ok(rows.flatten().filter_map(endpoint).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_newest_library_and_skips_damaged_rows() {
        let folder = tempfile::tempdir().expect("folder");
        let path = folder.path().join("registry.db");
        let registry = Registry::new(path.clone());
        assert_eq!(registry.endpoints(), []);
        assert!(!path.exists(), "looking must not create it");

        let database = Connection::open(&path).expect("creates");
        database
            .execute_batch(
                r#"CREATE TABLE http_services (owner_started_at, description_json);
                INSERT INTO http_services VALUES
                    (1, '{"endpoint":"http://127.0.0.1:1111"}'),
                    (3, '{"endpoint":"http://127.0.0.1:3333"}'),
                    (4, 'not json'),
                    (5, '{"endpoint":"http://example.org:80"}'),
                    (6, '{"endpoint":7}'),
                    (7, NULL);"#,
            )
            .expect("fills");
        let found: Vec<String> = registry.endpoints().iter().map(|e| e.to_string()).collect();
        assert_eq!(found, ["127.0.0.1:3333", "127.0.0.1:1111"]);

        std::fs::write(&path, "not a database").expect("damages");
        assert_eq!(registry.endpoints(), []);
    }
}
