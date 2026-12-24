# 7. Versions of files

Accepted, December 2026. Affects `web/src/lib/versions`, `web/src/components/versions`, `board.ts` and the
asset library.

## Context

Work on a mix, a render or a model goes through many versions. Adding each as a new item scatters them over the
board and breaks what was arranged around the first one. A new version should take the place of the old one for
everyone, nothing should get lost, and people should be able to judge the difference.

## Decision

**The item describes the version on show, as before.** Its `asset`, `name`, `bytes` and type stay what they
were, so a page from before this change simply shows the newest version. Size, place, connections, gallery,
playback position and the view of a 3D model belong to the item and stay.

**Every version is a field of its own in the item**, named `version:<id>`, with the fields of a file and who
added it, when, and a remark. A list or map inside the item would have to be created by the first person who
adds a version, and when two people do so at once, Yjs keeps only one of the two. For the same reason the first
version of an older item is stored under its hash, so that everyone stores the same thing. When two versions
arrive at once, both are kept and everyone sees the same one.

**Bringing a version back adds it again as the newest.** Those after it stay.

**Undo takes back one version in one step.** Noting down the version that was replaced is not part of that step,
because someone else may have added another one after it. Yjs can leave a field empty when changes made at the
same moment are undone; the latest version that is left then takes its place (`repair`).

**Dropping a file on another one asks which is meant.** While a single file from the computer is held over a
file of its kind, two halves appear: "New version" and "Add to gallery". Dragging items that are already on the
board works as before and always makes galleries. Browsers do not tell the name of a dragged file until it is
dropped, so 3D models and uncommon files are checked at that moment.

**Comparing is private and happens in a dialog.** It shares nothing, and silences the board on one's own screen
while it is open.

- _Audio_ is decoded into memory and both versions run on one clock, so switching is exact to the sample and only
  a 12 ms crossfade is heard. The louder mix nearly always seems the better one, so loudness is measured by ITU-R
  BS.1770 and the louder version is turned down. This can be switched off, and the difference is shown. Recordings
  over 15 minutes would need too much memory; they play as two media elements kept within 40 ms of each other,
  without matching the loudness, and the dialog says so.
- _Video_ uses the same two media elements.
- _3D models_ are drawn to the same scale. On the board each model fills its item, which would hide a change of
  size.
- _Text_ is compared by line up to 200 KB per file.

**Earlier versions are downloaded when someone looks at them, saves one, or saves a copy of the board.** iroh only
offers files that are in memory, so someone reached through a relay asks for a file that nobody offered
(`asset-wanted`), and whoever has it saved gets it ready.

**A comment leads back to the version it was made on.** It stores the hash of the file, so the version is found by
that, and nothing about versions is stored with comments.

## Alternatives

- _One list of versions beside the items_, in a root type of its own. Deleting, copying and undoing an item would
  then have to keep two places in step.
- _Deriving the version on show from the list_, by time. Older pages would show another one than newer pages.
- _Showing a comparison to others._ This needs a shared state for playback, view and slider. Bringing a version
  back, or adding a copy of it, already lets others see it.

## Consequences

- Versions are never removed on their own, so boards and backups grow with every one. Deleting the item removes
  them from the board. Files that were downloaded stay in the browser, as they did before.
- Who added a version and when is what their browser says. Any member can write anything, as everywhere on a board.
- A person who saves a copy while nobody online has an earlier version gets a copy without that file, and is told.
