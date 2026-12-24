//! Lets the real Yjs talk to the keeper's document, for `web/e2e/keeper-sync.spec.ts`.
//!
//! Reads one request per line, a letter and hexadecimal data, and answers each
//! with one line: `u` takes in a change and answers with what was new in it,
//! `s` takes a snapshot and answers with what is missing from it, `q` answers
//! with a snapshot, `d` with the whole document, and `a` with the files.

use std::io::{BufRead, Write, stdin, stdout};

use data_encoding::HEXLOWER;
use fire_moss_keeper::document::Document;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut document = Document::new();
    for line in stdin().lock().lines() {
        let line = line?;
        let (request, data) = line.split_at_checked(1).ok_or("an empty request")?;
        let data = HEXLOWER.decode(data.as_bytes())?;
        let answer = match request {
            "u" => document.apply(&data)?.unwrap_or_default(),
            "s" => document.missing_from(&data)?.unwrap_or_default(),
            "q" => document.snapshot(),
            "d" => document.state(),
            "a" => {
                let assets = document.assets();
                assets.iter().flat_map(|hash| *hash.as_bytes()).collect()
            }
            _ => return Err("an unknown request".into()),
        };
        writeln!(stdout(), "{}", HEXLOWER.encode(&answer))?;
    }
    Ok(())
}
