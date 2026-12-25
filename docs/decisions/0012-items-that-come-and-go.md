# 12. Items that come and go

Accepted, December 2026.

## Context

Things on a board appeared and vanished from one moment to the next, which is easy to miss when someone
else does it. An animation shows it. But the board is shared, so a deleted item has to be gone for
everyone at once, and much depends on where items are and how large: lines that hold on to them, comments,
the selection, and gestures that look for what is under the pointer.

## Decision

**The board never waits for an animation.** Nothing about it is stored or sent. Each page compares the
items before and after a change (`effects/comings.ts`) and shows the difference to its own person.

**What lingers of a deleted item is its own element, put back as a picture.** Just before the page follows
the change, `effects/pictures.ts` remembers the element and its place among the others. Svelte takes it
out and stops what runs in it, and then the same element goes back in without anything that makes it an
item: it cannot be found, clicked, focused, heard or read out. It is eaten away with a clip path, and the
glow and the embers are drawn on one canvas above the board (`effects/flames.ts`, `effects/particles.ts`).
Holiday trim hangs on the element, so it burns with the edge that it is on.

**What arrives moves inside its item.** The element that carries the place and size of an item stays still,
so everything that measures it is right from the first moment. Lines, drawings and areas only fade in, as
others hold on to them or lie in them.

**Only what someone does now is shown** (`effects/announcer.ts`). The board as it opens, what others did
while someone was away, and an earlier moment that is brought back are simply there. So is what people saw
being drawn. A file that joins or leaves a gallery goes there or comes from there, and does not burn.

**A crowd costs as much as a few.** Ten items burn at once, some more crumble, and the rest are gone. The
number of particles is fixed and shared between all, and there is less detail when the browser falls behind.

## Alternatives

- **Svelte's transitions.** They also run when an item appears because the board was moved, keep elements
  that are found as items, and cannot tell who did it.
- **Leaving deleted items in the list for a while**, marked as going. Everything that goes through the items
  would have to know about it.
- **A copy of the element.** Canvases and videos are empty in a copy.
- **Animating the element of the item.** Its `transform` is its place on the board, and what measures it
  would see another size.

## Consequences

- Code that looks through the children of the board's world can meet pictures. They have no `data-item`.
- A new type of item burns as a card. If it is made of lines, `effects/outline.ts` has to know.
- More than 24 items that someone else adds in one step are taken for a board catching up, and are not animated.
