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

**Undo leaves nothing incomplete.** When two people change the same field at the same moment, Yjs keeps one
value. If its author then undoes the change, Yjs removes that value and restores no other, which would leave,
for example, a note without a position. So every undo step also notes what was there before it, and undo and
redo write back what they would otherwise lose (`board/undo.ts`). This happens within the same change, so that
nobody sees an incomplete item, and only for what the undo itself removed, so that nothing returns that someone
deleted. The value that returns is the one from before the step, not the other person's: Yjs no longer has that.
Yjs can overwrite the other person's change instead (`ignoreRemoteMapChanges`), but then undo would also revert
what others changed later.

**A gesture is one undo step.** Changes that follow each other within half a second are one step, which suits
typing. A drag, a resize or a sweep of the eraser is one step however long it takes, and apart from what came
before and after it, because the history is told when it begins and ends (`asOneStep`). It also ends when a
second finger or the browser interrupts it. What the person's own page writes meanwhile, such as text that is
being generated, becomes part of that step: Yjs only adds to the newest one.

**The formula engine is our own**, about 500 lines without dependencies. HyperFormula, the obvious
library, is licensed under the GPL and far larger than what notes need. Formulas are parsed and
interpreted, never evaluated as code.

**Markdown is rendered with HTML and pictures turned off.** A note can come from anyone with the invite.
Raw HTML could run code, and a picture address would reveal everyone's IP address to its server.

**A shared screen is an item without content.** The item holds who shares and where it is. The picture is
a WebRTC track. All tracks are agreed on in the first offer, so that starting to share needs no new one.
Members without a direct connection get JPEG pictures over iroh, each sent after the last was confirmed,
which adapts to slow relays. The item is not part of the undo history, and goes away with the sharing.

**Shared sound must not repeat voices.** The sound of a whole computer includes what Fire Moss itself
plays, so everyone would hear each other twice. We ask the browser to leave this page out
(`restrictOwnAudio`, Chrome 141). Without that, and unless a single tab is shared, the sound is held back
while someone else in the voice chat is unmuted. Subtracting the voices ourselves would need an echo
canceller, for browsers that update themselves anyway.

**Colours are stored by meaning.** A note stores the name of its background, and `app.css` decides how that
looks in each theme. Ink is stored as a colour, except that the one darkest ink stands for "readable on the
board" and is drawn light in the dark theme.

**The background belongs to the board.** It is stored by name next to the title, so everyone sees the same
one, and an unknown or missing name shows the first. Patterns are drawn on one canvas, because tiled CSS
gradients and masks made panning several times slower in Firefox.

Some backgrounds move. They draw at most about 30 pictures a second and stop while the page is hidden, but
still cost some battery, and some quality when someone shares a screen that shows the board. So the default
is a still one, and because the choice is made for everyone, each person can stop the movement for
themselves. That choice stays in their browser and starts from the system's setting for reduced motion.

## Consequences

- People still running a version from before this decision do not see galleries, screens or new shapes,
  and see files in a gallery one by one.
- Sound is not sent with a shared screen through a relay.
- Deleting someone's shared screen stops their sharing, so nobody shares without seeing it.
