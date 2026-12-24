# 7. Versions of files

Accepted, December 2026. Affects `web/src/lib/versions`, `web/src/lib/linked`, their components, `board.ts` and
the asset library.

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
because someone else may have added another one after it. When versions added at the same moment are undone, the
latest one that is left takes the place of the one that went (`repair`), rather than the file from before both
(see [Content on the board](0002-content-on-the-board.md)).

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

## Linked files and folders

**In Chrome and Edge the board can follow a file or folder and add a version whenever a program saves.** This uses
the File System Access API, for reading only. Other browsers get an explanation.

**A file is read once it has been quiet.** Programs write in steps, empty a file first, or rename another one over
it. The size and time have to stay the same for 1.5 seconds (10 seconds for an empty file), and what was read is
thrown away if they changed during the reading. `FileSystemObserver` says when to look; without it, and on drives
that do not support it, times are compared every 3 seconds. A file with the same content is not a new version.

**Nothing of a folder is shared before the person has seen how much there is.** They can also start with only what
is saved from then on. Hidden and temporary files, folders within the folder, files over 100 MB and everything after
the first 100 files are left out, and listed.

**The link lives in the browser that made it**, with the board, the files that were read and the items that show
them. After a reload the browser may ask again, which takes a click. A lock makes sure that only one of several tabs
does the work. Others see the name of what is linked and by whom, through presence, while it is active.

**New files go beside what came from the folder before, and into a gallery with others of their kind.** Files are
kept as files, also texts and tables, because notes have no versions. What is missing from the folder stays on the
board, since a program may only have moved it. What was deleted from the board does not come back until the folder is
linked again. A renamed file with the same content stays the same item.

**Undo passes over versions that were added by themselves.** Otherwise it would take back something the person did
not do. They can bring the earlier version back.

Limits: it works only while the board is open in that browser, and browsers slow down pages in the background, so a
version can arrive up to a minute late there. Every save becomes a version, so a program that saves often fills the
board.
