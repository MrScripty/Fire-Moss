# 4. Who can do what, and shutting someone out

Accepted, December 2026. Replaces "anyone with an invite is a full member; removing someone means
starting a new board" from [record 1](0001-peer-to-peer-in-the-browser.md).

## Context

A board was one secret, and whoever had it could do everything, for good. Groups want to show a board to
people who should not change it, and to get rid of a link that went too far. There is no server that could
refuse anybody, no accounts, and no owner. Anyone can run a modified copy of the page.

## Decision

**Two keys from one secret.** The secret of a board remains what an edit link contains, so old links,
bookmarks and stored boards work as before. One-way functions derive from it a view secret, a key pair for
editors, and a key pair for the public record of who is online. A look-only link holds the view secret and
the two public keys: enough to find and join the board and to check who is an editor, but not to act as one.

**Everyone proves their role to everyone.** Each side of a connection proves the view secret with a keyed
hash, and editors also sign. Both cover the endpoint ids of the two ends, which side is speaking, and that
side's session, so nothing shown to one member can be used elsewhere. A false signature ends the connection.

**The receiver decides.** Every member, viewers included, drops messages that change the board unless the
sender proved to be an editor. `CHANGES_BOARD` in `protocol.ts` says so for every kind of message:

| Anyone on the board | Only editors |
| --- | --- |
| Comparing the state of the document | Changes to the document |
| Reading comments, with read marks of one's own | Writing comments, and calling everyone to one |
| Presenting, and following someone | Inviting everyone to follow |
| Presence: name, cursor, selection | Strokes while they are drawn |
| Voice, and setting up direct connections | Pictures of a shared screen |
| Confirming a picture of a shared screen | A new link |
| Asking for files, earlier versions included | Lending AI models, and [using those of others](0010-lending-models.md) |

Sharing a screen puts an item on the board, comments are in the document, and linked files add versions to it, so
viewers can do none of these. The document of a viewer refuses changes in
one place (`LookOnlyDoc`), beneath everything in the interface.

**Replacing the link moves the board to a new secret.** The editor who does it names everyone who stays, and
sends them the new secret, or the view link for viewers, over the connections they already have. Editors pass
it on. The connections remain, and with them voice, shared screens and whatever someone is typing. Everyone
else is disconnected. This happens in `crates/net`, so that other programs behave the same.

**The list says who stays, not who has to go.** Only people who are visible to whoever replaces the link are
on it. Someone nobody thought of, such as a connection that hides from one member, is left out.

**People who are away come back only if they were ticked.** They prove the old secret and their endpoint id,
which QUIC authenticates and the browser keeps, to an editor who has the list. Nobody is ticked at first: a
removed person may have been on the board from a second device, and nothing connects the two. Editors keep the
public record of the last four links up to date, so that an old link still finds them.

**Two replacements at the same time.** Everyone picks the one whose room id sorts first. Whoever loses adopts
it, and replaces the link once more if it lets in anyone they had not named themselves. This only counts for 30 seconds
and between connected members. Otherwise a removed person could make a rival replacement, and pull the
others over through someone who was away.

**The stored board follows in steps that can be interrupted.** First the move is noted, then the document is
written under its new name, and only then does the note say that it is finished. Until then, opening the board
reads both copies and merges them. The note also makes the old link lead to the new board in that browser.

## Alternatives

- *Signing every change* would let viewers pass changes on when no editor is online. Yjs merges updates and
  removes old ones, so signatures would have to be kept outside of it for ever.
- *An owner who alone can remove people* would leave a board without anyone in charge once that browser's
  data is gone, or need a way to pass ownership on.
- *Joining a new board after a replacement* is simpler in the network code, but would hang up on everyone and
  take away their undo history.
- *Remembering who is removed* instead of who stays would let in every identity nobody thought of.

## Consequences

- **Nobody can be made to forget.** Whoever is removed keeps the board and files as they were. A viewer can
  save a copy, and can show the board to others.
- **Any editor can remove any other**, and whoever acts first wins. Someone with a modified program who is
  removed can answer with a replacement of their own in the same moment, and take along those who hear of it
  first. Names are what people call themselves.
- Someone with a modified program can also make others see the notice that their link was replaced, although it
  was not. Nothing is lost by that.
- A removed person still has the old secret. Someone who was away and meets them first, before any other
  editor, can end up on a board with them and without the others. The same holds if they overwrite the old
  public record. The board of those who stayed is not affected. A new link from one of them solves it.
- Groups that replace the link separately while they cannot reach each other end up with two boards.
- Someone who comes back in another browser, or with another tab open that took their identity, has to ask
  for the new link.
- A board with only viewers online has nobody to bring a new person up to date.
- The handshake changed (`fire-moss/mesh/2`), so pages opened before this version do not see pages opened
  after it, until they are reloaded. Links and stored boards are not affected.
- After a replacement the copy under the old name stays in the browser's storage, unused.
