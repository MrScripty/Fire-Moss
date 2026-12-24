//! Links to boards, as people pass them around.

use fire_moss_net::{Invite, InviteError};
use iroh::RelayUrl;
use url::Url;

/// Where a board opens when only the secret part of a link is known.
const PUBLISHED_AT: &str = "https://mrscripty.github.io/Fire-Moss/";
const MARK: &str = "#board=";
const MAX_LINK: usize = 8 * 1024;

/// How the members of a board find each other.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Route {
    /// `None` for iroh's public relays.
    pub relay: Option<RelayUrl>,
    /// Whether to use no other service than that relay. See `loadSettings` in
    /// `web/src/lib/net/settings.ts`. Without a relay either, only members whose
    /// address is in the invite can be reached, as in tests.
    pub isolated: bool,
}

#[derive(Debug, Clone)]
pub struct Link {
    /// The address of the app, without the invite.
    pub page: Url,
    pub invite: Invite,
    pub route: Route,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum LinkError {
    #[error("That is not a link to a board. Copy it from Invite on the board.")]
    NotABoard,
    #[error("That link was made by a newer version of Fire Moss. Update the keeper and try again.")]
    TooNew,
}

impl From<InviteError> for LinkError {
    fn from(error: InviteError) -> Self {
        match error {
            InviteError::Malformed => Self::NotABoard,
            InviteError::UnsupportedVersion => Self::TooNew,
        }
    }
}

impl Link {
    /// Reads a whole link, or only the part that follows `#board=`.
    pub fn parse(text: &str) -> Result<Self, LinkError> {
        let text = text.trim();
        if text.is_empty() || text.len() > MAX_LINK {
            return Err(LinkError::NotABoard);
        }
        let (page, code) = text.split_once(MARK).unwrap_or((PUBLISHED_AT, text));
        let invite = Invite::decode(code)?;
        let page = Url::parse(page).map_err(|_| LinkError::NotABoard)?;
        if !matches!(page.scheme(), "https" | "http") || page.host().is_none() {
            return Err(LinkError::NotABoard);
        }
        let relay = page.query_pairs().find(|(name, _)| name == "relay");
        let route = match relay {
            Some((_, relay)) if !relay.is_empty() => Route {
                relay: Some(relay.parse().map_err(|_| LinkError::NotABoard)?),
                isolated: true,
            },
            _ => Route::default(),
        };
        Ok(Self {
            page,
            invite,
            route,
        })
    }
}

/// The link that opens a board.
pub fn compose(page: &Url, invite: &Invite) -> String {
    format!("{page}{MARK}{}", invite.encode())
}

#[cfg(test)]
mod tests {
    use fire_moss_net::RoomSecret;

    use super::*;

    #[test]
    fn reads_links_and_bare_codes() {
        let invite = Invite::new(RoomSecret::generate(), []);
        let code = invite.encode();
        let link = Link::parse(&format!(" https://example.org/moss/#board={code}\n"));
        let link = link.expect("reads");
        assert_eq!(link.invite, invite);
        assert_eq!(link.route, Route::default());
        assert_eq!(
            compose(&link.page, &invite),
            format!("https://example.org/moss/#board={code}")
        );
        let bare = Link::parse(&code).expect("reads");
        assert_eq!(bare.page.as_str(), PUBLISHED_AT);

        let isolated = format!("http://localhost:4185/?relay=http://localhost:3353/#board={code}");
        let route = Link::parse(&isolated).expect("reads").route;
        assert!(route.isolated);
        assert_eq!(
            route.relay.expect("a relay").as_str(),
            "http://localhost:3353/"
        );
    }

    #[test]
    fn refuses_everything_else() {
        let code = Invite::new(RoomSecret::generate(), []).encode();
        for text in [
            "",
            "https://example.org/",
            "https://example.org/#board=",
            &format!("javascript:alert(1)#board={code}"),
            &format!("file:///etc/passwd#board={code}"),
            &format!("https://example.org/?relay=nonsense#board={code}"),
            &"a".repeat(MAX_LINK + 1),
        ] {
            assert_eq!(Link::parse(text).err(), Some(LinkError::NotABoard));
        }
    }
}
