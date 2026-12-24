# 6. Comments

Accepted, December 2026.

## Context

Feedback has to stick to the work: to an area of a picture, a moment in a clip, a spot on a model or a
cell. The work moves, is replaced and is deleted, and several people comment at once. Playback, the
angle of a model and the page of a gallery are shared by everyone on the board, so going to a comment
could pull others out of what they are watching.

## Decision

**Comments have a root of their own in the document**, `comments`, next to `items`. A thread is a shared
map: what it is about (`anchor`), where it was on the board (`place`), a few words for what it was about,
whether it is resolved, and a shared list of messages. Because messages are a list of shared maps, two
people who reply at once both keep their reply, in the same order for everyone and without trusting clocks.

**A comment names the item, never the gallery around it.** Places are kept in terms of the content: a
part of the picture, seconds, the model's own coordinates, a cell. So a comment follows its file in and
out of galleries. In a note the distance from the top is kept in units, since text does not stretch when
a note grows.

**Comments outlive their item.** When an item is deleted, the same change writes down where its comments
were, and their pins stay there and say what is missing. If undo brings the item back, they are on it
again. Copies of an item start without comments: a conversation is about one thing, and two copies of it
would drift apart.

**Undo does not reach comments.** The undo history only covers `items`. Ctrl+Z after a remark undoes the
last change to the board, not what someone said. Deleting your own words asks first instead.

**Deleting empties a message and leaves its place.** Removing the thread would also remove a reply that
someone is sending at that moment. A thread with only deleted messages is not shown.

**Going to a comment changes only your own view.** The board moves, and where the shared state does not
show the place, the clip, model or gallery differs for you until the comment is closed. The bubble says
so. While it does, playing, seeking and turning are private too. **Show everyone** is the separate,
explicit step: it changes the shared state and asks the others' pages to go to the comment. Someone who
is typing gets a question instead of being moved.

**A spot remembers the view it was made from.** That view shows the spot for certain, which cannot be said
of one that is computed from the direction of the surface. Whether something is in front of a spot is
worked out when the model comes to rest, because it takes long for detailed models.

**Pins are drawn in pixels over the board**, not inside the items. They stay readable at every zoom, are
never cut off, and moving the board moves a single element. Pins that would cover each other become one
with a number. A dashed pin means that the place is out of sight here.

**A file's hash is stored with the comment**, in a field named `asset`. When the item holds another file,
the comment says that it is about an earlier version. Saved copies include such files if this browser has
them.

## Alternatives

- **Comments inside the items.** They would go away with the item, be undone with it, and be copied with it.
- **Going to a comment for everyone, always.** Simpler, as nothing would differ between people. But reading
  comments during a review would stop the clip for the whole group.
- **Resolving by deleting.** Loses why something was done.

## Consequences

- There are no accounts, so a name is what someone typed. The app offers to change only what was written in
  the same browser, which it recognises by a random id that is stored with each comment. That id is visible
  to everyone on the board and the same on all of a person's boards. It is a convenience, not protection:
  a modified app can change or forge any comment, as it can any item.
- What was read is remembered in the browser. Someone new sees all comments as unread.
- People with a version of the app from before comments do not see them. If they delete an item, its comments
  go back to where they were made. Unknown kinds of places from later versions are shown there as well.
- A board holds 2000 threads with 200 messages each, of 4000 characters.
