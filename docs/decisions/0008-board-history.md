# 8. Board history

Accepted, December 2026. Affects `web/src/lib/history`, `web/src/components/history`, `web/src/lib/context.ts`,
`Board.replace` and the asset library.

## Context

Anyone with the invite can delete anything, and undo only takes back one's own changes, until the page is closed.
People should not have to be afraid of a mistake, whoever makes it. Yjs forgets the content of what was deleted, so
its own snapshots cannot bring it back, and telling it to forget nothing would let every board grow for ever.

## Decision

**A moment is a file with the items of the board**, compressed, and stored and passed on like any other file. The list
of moments is a root of its own in the document, `history`.

**It holds the items and nothing else.** The complete state of the document would carry along the traces of everything
that was ever deleted, comments that people took back, and the list of moments itself. The items are copied field by
field into a new document in a fixed order, so equal boards give equal bytes. That is how the app knows that nothing
changed, on whichever computer. The copy does not know what the fields mean, so whatever an item keeps, like the
versions of its file, comes along. Shared screens and whether a clip plays are left out.

**The files of a moment are listed beside it.** They may be gone from the board, and a copy of the board or a program
that keeps it must still find them. A second root, `history-files`, names each file once in a field named `asset`; a
moment holds only the first 8 digits of each hash. Two hundred files in fifty moments take about 100 KB this way,
instead of 700 KB. Who removes the last moment that needs a file removes its entry. Adding a moment always writes the
entries again, because in Yjs writing wins from removing at the same time.

**People take turns.** A moment is kept ten minutes after the first change since the last one, when nobody has changed
anything for four seconds. The person with the lowest id does it, and each next one waits a minute longer. Nothing has
to be agreed on, and it works when the first one may only look or has an older version of the app. When people keep
different moments because they were not connected, both stay.

**A moment is also kept before something drastic**: when someone deletes ten items or more, or at least three that make
up half of the board, and before anything is brought back. If the state before cannot be kept, nothing is brought back.

**They are thinned out** to one an hour after four hours, one a day after a day, and none after a month, with at most 80
or 60 MB of them. In each hour or day the last one stays, or the one from before a large deletion. Moments with a name
stay until someone deletes them, up to 100 or 200 MB. Naming an automatic one keeps it.

**Only files of moments are ever removed from the browser.** They have a database of their own, and nothing that removes
files can reach the one with people's files. All boards in a browser share it, so each file is noted with its board, and
stays when a second board lists it too. When the link of a board is replaced, the board gets another id. Its files are
then recognised by the ids it had before, which are noted before anything else happens, so closing the page halfway
does no harm. Each file starts with the id of its moment. A file without it is not kept there,
so that nobody can have a picture removed by listing it as a moment.

**Looking at a moment means looking at another board.** It is made from the file, connected to nothing and frozen. The
components that show items are given that board instead of the open one, through an interface (`Surroundings`) that says
what they may use, so that the compiler refuses one that would reach past it. Turning the pages of a gallery and playing
clips work, and reach nobody. The view is a modal dialog, which keeps the pointer, the keyboard and pasted things from
the open board. Edges show what was deleted, changed or added since, and follow the open board while others work.

**Bringing back is a change like any other.** Existing items are changed in place, and only where they differ, so that
what someone types at that moment merges. It is one step for undo. Some things stay as they are:

- comments, because what people said is not a state of the board; they find their items again
- the title and the background, which are settings, and one step to change
- the history itself
- whether a clip plays, and versions of files that were added since: the version of then is on show again, and the later
  ones stay in the list
- items that others added after the button was pressed, or that this version of the app cannot read

Bringing back a gallery brings back what was in it. Lines that let go when an item was deleted hold on to it again,
unless they were moved or connected since.

**People who may only look see the history too.** They hold the files, so that a moment does not go when an editor
leaves, but keep, name, delete and bring back nothing. They do not count when people take turns. Pages of a gallery and
clips, which they cannot operate on the open board, work in an earlier one, as nobody else notices.

**What comes in a moment is not trusted.** Unpacking stops at 32 MB, and the number of parts is checked before Yjs reads
them. Items go through the same decoders as those of the open board.

## Alternatives

- _Yjs snapshots without garbage collection._ Every deleted character would stay in every copy of the board for ever.
- _The complete Yjs state in each moment._ See above. It would also bring back comments that were deleted.
- _A log of changes instead of states._ Smaller, but one missing part would make everything after it unreadable.
- _One person or server that keeps the history._ It would be gone when they are.
- _Listing the full hashes with each moment._ Simpler, but too large for boards with many files.

## Consequences

- Anyone who can edit can delete moments, or write false ones, as with everything on a board. History protects from mistakes, not
  from someone who wants to do harm. A copy of the board does.
- Everyone who has the board open downloads its moments, a few KB to a few MB each. Files that people added are only
  downloaded when someone looks at them, so an old moment can miss a picture that nobody here has any more.
- People's files are still never removed from a browser, also when no moment needs them any more.
- Times and names are what the browser of the person says.
- What happens between two automatic moments cannot be brought back, except by undo.
- A group that never pauses for 0.7 seconds gets no automatic moments.
- New kinds of data with a root of their own are not part of a moment, unless they are added to it.
- A moment of a large board takes up to 32 MB while it is packed. Boards beyond that get no moments, and the list says so.
