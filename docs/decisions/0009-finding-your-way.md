# 9. Finding your way on a large board

Accepted, December 2026.

## Context

A project grows until nobody knows where things are. Groups need parts of a board that have a name, that
can be moved as one, and that they can send each other to. Several people change the same part at once,
and pages that were opened before this change stay open for days.

## Decision

**An area is an item** (`type: 'area'`) in the same shared map as the others. Selecting, undo, presence
and duplicating work on it without a second mechanism, and older pages skip item types they do not know
without changing them.

**What lies in an area follows from position and is not stored.** An item belongs to an area when its
middle is inside and it is smaller than the area. The areas in an area belong to it by the same rule, and
a line when both of its ends do (`board/areas.ts`). So nobody has to keep a list correct: not an older
page that drags something out, not an undo, not two people who change the area and its contents while
they are apart.

**Moving an area writes the place of everything in it** (`board/move.ts`), because older pages only know
places on the board. Two rules keep simultaneous moves sensible: whoever takes something out of an area
that is on the move keeps it, and when two people drag the same area, the one whose change lost lets go,
so that the contents never scatter. Moves of many items are sent in larger steps.

**The inside of an area is as good as empty.** Only its edge and its title take the pointer. A selection
rectangle takes an area only when it encloses all of it, and lines do not hold on to one they are drawn in.

**Areas are drawn behind everything**, the largest first, and are not restacked by hand. The exception
is something larger that an area marks a part of, such as a floor plan: there it is drawn on top.

**Search reads what is on the board at that moment.** Nothing is indexed ahead or stored. Items are replaced
when they change, so the prepared text is remembered per item, and a key press on a board of 2000 long
notes takes a few milliseconds. Every word has to be found; whole words come before beginnings of words
and those before the rest, and names before contents (`lib/search/match.ts`). Each feature registers what
can be found in it (`lib/search/search.ts`).

**Ctrl+F is taken from the browser**, whose own search cannot find what is off screen. A second press gives
it back. While someone steps through results, the board moves for them alone: nothing is selected, and a
gallery, which shows the same to everyone, is only turned once a file in it is chosen.

**Presenting is walking through the areas.** Their order is a number stored in each area. Moving one changes
that number alone, to a value between its new neighbours, so that people can rearrange different areas at
once. What is on show is told through presence, like cursors, and is gone when the presenter leaves.

**Those who follow fit the area, not the camera.** Everyone works out for themselves how to show the whole
area in their own window, between their toolbars. When the presenter looks closer, the same is done with
the part of the board that they see (`lib/presenting/`). Following is always a choice: people are asked, and
moving the board steps out. Comments are hidden from the presenter's screen, and someone who wants to show
one to everyone has to wait until the end.

**A link to an area is the invite followed by `&area=` and its id.** `&` cannot occur in an invite. Parts
that a version does not know are ignored, so later ones can be added without breaking anything.

## Alternatives

- **Storing the area in each item**, with places relative to it. Moving an area would then be a single
  change. But older pages would show the contents in the wrong place and write wrong places back, and
  items whose area was deleted elsewhere would jump.
- **Storing the area in each item, and places as they are.** Two sources for one fact, which older pages,
  undo and simultaneous edits would make disagree.
- **Putting the area into the query of the link.** Older pages would open the board, but the web server
  would see which area is visited, and going to an area would load the page again.
- **A search library** with an index. Fuzzy matching would find misspelt words, but also much that was not
  meant, and an index would have to follow every key press that anyone makes.
- **Slides**, with their own content or their own views of the board. They would be a second thing to keep
  up to date, and what is worth showing is usually worth an area.
- **Making everyone follow.** People are often busy elsewhere on the board.

## Consequences

- Whatever is in the way when an area is put down, or drawn around something, belongs to it from then on.
- A page from before this change shows no areas. It says that a link to one is damaged, until it is
  loaded again.
- A comment on the empty inside of an area is about that place on the board, and stays there when the area
  moves. A comment on its title or edge goes along.
- Someone with a page from before this change gets no invitation. If they follow a presenter, the middle of
  the view and the zoom are copied as before, so a smaller window may not show all of an area.
- A link to an area is also an invite.
