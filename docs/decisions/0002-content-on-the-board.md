# 2. Content on the board

Accepted, December 2026.

## Context

Diagrams, galleries, spreadsheets and shared screens all have to survive several people changing them
at once, boards made before they existed, and members who are only reachable through a relay.

## Decision

**Items refer to each other by id, and positions are derived.** A line stores which items its ends hold
on to; a file stores which gallery it is in. Where a line runs and what a gallery shows follows from
that on every member's side (`board/view.ts`). Storing the results instead would let two people's
changes contradict each other. A reference to something that is gone is ignored, so a file whose gallery
was deleted elsewhere shows by itself instead of being lost.

**A spreadsheet is a second view of a note.** Cells are a shared map, so people filling different cells
never collide. Two people changing the same cell keep the last value. Rows and columns can only be added
or removed at the end: inserting one would have to rewrite the references in other people's formulas
while they type.

**The formula engine is our own**, about 500 lines without dependencies. HyperFormula, the obvious
library, is licensed under the GPL and far larger than what notes need. Formulas are parsed and
interpreted, never evaluated as code.

**Markdown is rendered with HTML and pictures turned off.** A note can come from anyone with the invite.
Raw HTML could run code, and a picture address would reveal everyone's IP address to its server.

**A shared screen is an item without content.** The item holds who shares and where it is. The picture is
a WebRTC track. All tracks are agreed on in the first offer, so that starting to share needs no new one.
Members without a direct connection get JPEG pictures over iroh, each sent after the last was confirmed,
which adapts to slow relays. The item is not part of the undo history, and goes away with the sharing.

## Consequences

- People still running a version from before this decision do not see galleries, screens or new shapes,
  and see files in a gallery one by one.
- Sound is not sent with a shared screen through a relay.
- Deleting someone's shared screen stops their sharing, so nobody shares without seeing it.
