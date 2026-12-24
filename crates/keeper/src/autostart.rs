//! Starts the keeper when the person logs in, if they turn that on.
//!
//! Uses what each system offers for that, where people can also find it and
//! take it away without the keeper.

use std::{io, path::PathBuf};

pub struct Autostart {
    /// The file that makes the system start the program. On Windows, the key
    /// in the registry, below the current user.
    place: PathBuf,
    /// The program and what to pass to it.
    command: Vec<String>,
}

#[cfg(windows)]
const VALUE: &str = "Fire Moss Keeper";

impl Autostart {
    /// `None` if the system does not say where such files go.
    pub fn new(command: Vec<String>) -> Option<Self> {
        Some(Self {
            place: default_place()?,
            command,
        })
    }

    /// Somewhere else, so that tests leave the real place alone.
    pub fn at(place: PathBuf, command: Vec<String>) -> Self {
        Self { place, command }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn default_place() -> Option<PathBuf> {
    let xdg = std::env::var_os("XDG_CONFIG_HOME").filter(|value| !value.is_empty());
    let config = xdg
        .map(PathBuf::from)
        .or_else(|| Some(std::env::home_dir()?.join(".config")))?;
    Some(config.join("autostart/fire-moss-keeper.desktop"))
}

#[cfg(target_os = "macos")]
fn default_place() -> Option<PathBuf> {
    let agents = std::env::home_dir()?.join("Library/LaunchAgents");
    Some(agents.join("io.github.mrscripty.fire-moss-keeper.plist"))
}

#[cfg(windows)]
fn default_place() -> Option<PathBuf> {
    Some(r"Software\Microsoft\Windows\CurrentVersion\Run".into())
}

#[cfg(unix)]
impl Autostart {
    pub fn is_on(&self) -> bool {
        self.place.is_file()
    }

    pub fn turn_on(&self) -> io::Result<()> {
        if let Some(folder) = self.place.parent() {
            std::fs::create_dir_all(folder)?;
        }
        crate::folder::replace(&self.place, entry(&self.command).as_bytes())
    }

    pub fn turn_off(&self) -> io::Result<()> {
        match std::fs::remove_file(&self.place) {
            Err(err) if err.kind() != io::ErrorKind::NotFound => Err(err),
            _ => Ok(()),
        }
    }
}

/// See <https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html>.
#[cfg(all(unix, not(target_os = "macos")))]
fn entry(command: &[String]) -> String {
    let quote = |word: &String| {
        let mut quoted = String::from("\"");
        for c in word.chars() {
            match c {
                // Once for the quotes, and once more for the file.
                '"' | '`' | '$' => quoted.extend(["\\\\", c.encode_utf8(&mut [0; 4])]),
                '\\' => quoted.push_str("\\\\\\\\"),
                '%' => quoted.push_str("%%"),
                _ => quoted.push(c),
            }
        }
        quoted + "\""
    };
    let command: Vec<String> = command.iter().map(quote).collect();
    format!(
        "[Desktop Entry]\nType=Application\nName=Fire Moss Keeper\n\
         Comment=Keeps shared boards online\nExec={}\nTerminal=false\nNoDisplay=true\n",
        command.join(" ")
    )
}

/// See `man launchd.plist`.
#[cfg(target_os = "macos")]
fn entry(command: &[String]) -> String {
    let escape = |word: &String| {
        let word = word.replace('&', "&amp;").replace('<', "&lt;");
        format!("    <string>{}</string>\n", word.replace('>', "&gt;"))
    };
    let command: String = command.iter().map(escape).collect();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>io.github.mrscripty.fire-moss-keeper</string>
  <key>ProgramArguments</key>
  <array>
{command}  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
"#
    )
}

#[cfg(windows)]
impl Autostart {
    fn key(&self, access: u32) -> io::Result<winreg::RegKey> {
        let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        user.open_subkey_with_flags(&self.place, access)
    }

    pub fn is_on(&self) -> bool {
        let key = self.key(winreg::enums::KEY_READ);
        key.is_ok_and(|key| key.get_value::<String, _>(VALUE).is_ok())
    }

    pub fn turn_on(&self) -> io::Result<()> {
        let key = self.key(winreg::enums::KEY_WRITE)?;
        key.set_value(VALUE, &entry(&self.command))
    }

    pub fn turn_off(&self) -> io::Result<()> {
        match self.key(winreg::enums::KEY_WRITE)?.delete_value(VALUE) {
            Err(err) if err.kind() != io::ErrorKind::NotFound => Err(err),
            _ => Ok(()),
        }
    }
}

/// `start /min` because the program would open a console window otherwise.
#[cfg(windows)]
fn entry(command: &[String]) -> String {
    // Paths cannot contain quotes on Windows, and neither can web addresses.
    let quoted: Vec<String> = command.iter().map(|word| format!("\"{word}\"")).collect();
    format!("cmd /c start \"\" /min {}", quoted.join(" "))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn can_be_turned_on_and_off() {
        let folder = tempfile::tempdir().expect("folder");
        let place = folder.path().join("autostart/keeper");
        let command = ["/opt/a \"b\" & <c>/keeper", "run"].map(String::from);
        let autostart = Autostart::at(place.clone(), command.into());
        assert!(!autostart.is_on());
        autostart.turn_off().expect("nothing to do");
        autostart.turn_on().expect("turns on");
        assert!(autostart.is_on());
        let entry = std::fs::read_to_string(&place).expect("reads");
        if cfg!(target_os = "macos") {
            assert!(entry.contains("<string>/opt/a \"b\" &amp; &lt;c&gt;/keeper</string>"));
        } else {
            assert!(entry.contains("Exec=\"/opt/a \\\\\"b\\\\\" & <c>/keeper\" \"run\"\n"));
        }
        autostart.turn_off().expect("turns off");
        assert!(!autostart.is_on());
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn can_be_turned_on_and_off() {
        let place = r"Software\Fire Moss Keeper test";
        let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        user.create_subkey(place).expect("creates");
        let command = [r"C:\Program Files\keeper.exe", "run"].map(String::from);
        let autostart = Autostart::at(place.into(), command.into());
        assert!(!autostart.is_on());
        autostart.turn_off().expect("nothing to do");
        autostart.turn_on().expect("turns on");
        assert!(autostart.is_on());
        let entry: String = autostart
            .key(winreg::enums::KEY_READ)
            .and_then(|key| key.get_value(VALUE))
            .expect("reads");
        assert_eq!(
            entry,
            r#"cmd /c start "" /min "C:\Program Files\keeper.exe" "run""#
        );
        autostart.turn_off().expect("turns off");
        assert!(!autostart.is_on());
        user.delete_subkey_all(place).expect("cleans up");
    }
}
