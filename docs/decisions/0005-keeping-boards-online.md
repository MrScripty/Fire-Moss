# 5. Keeping boards online

Accepted, December 2026.

## Context

A board lives in the browsers of the people who have it open. Someone who opens a link while nobody is
there waits. A group needs its links to work at any hour, without a server that all of them depend on or
that could read every board. Some people already run a helper for Pumas Library on their computer
([decision 3](0003-reaching-pumas-library.md)).

## Decision

**An app that anyone can run, and that is an ordinary member.** Fire Moss Keeper joins a board with its
invite, as a browser does: the same room protocol from `crates/net`, the same documents through
[yrs](https://github.com/y-crdt/y-crdt), the same exchange when someone joins and every twelve seconds.
Nothing depends on it. Several people can keep the same board.

**It says what it is through presence**, as a `keeper` instead of a `user`. The app shows it apart from the
people, and gives up its attempt at a direct connection. Pages from before this ignore it.

**It fetches what the document refers to**, which is every `asset` field anywhere in it. New kinds of items
and saved versions work without a change here as long as they use that name. Browsers only serve files
that they have loaded, so the keeper can ask for one with an `asset-wanted` message.

**Nothing is deleted without being asked.** The document is a journal of checked records, written within a
second, and replaced as a whole when it grows. Files are stored by their hash, and only named once they are
complete and on the disk. Damaged parts are set aside and come back from the next member. Removed files stay,
since undo or an older version may need them. This includes files of moments that the
[history](0008-board-history.md) has dropped, so the page says how much is not needed any more, and frees it when
asked. At the limit the keeper takes no more files and says so.

**Lost files hold up nothing.** The history lists files that may be long gone. New files are copied first, a few at a
time, because browsers load what they are asked for into memory. A file that nobody who is here has after four tries
is no longer called missing, and is looked for again when someone comes.

**The key of each board's member is kept**, so that links that name the keeper work after a restart. Links from before
the keeper joined lead to it as well: like every editor, it leaves word who is in the room at the address lookup, under
a key made from the board's secret. Finding it there takes a few seconds. A link names four members at most, and
keepers come before people in it, which is faster and works without the lookup.

**It follows the board to a new link** ([decision 4](0004-who-can-do-what.md)). The new secret and the list of
members are written in one step, before anything else is done with them. Names of the rooms that earlier links
led to are kept, so that adding an old link finds the board instead of starting a second copy.

**Whoever replaces the link decides about each keeper by name.** The dialog lists them, ticked when only the link
is replaced, and not ticked when someone is removed: it may be that person's computer, and whoever runs a
keeper can copy its link.

**When it is told that the link was replaced, but not given the new one, it leaves.** Viewers say so to everyone
with an old link, also to those who are to stay, because only editors can pass on the new one. So the keeper
waits a minute for an editor, then leaves and looks again every 15 minutes. While it waits it neither gives
nor takes anything: under the old link it would keep alive a board that is over.

**With a look-only link it makes a copy and says that it cannot do more.** Members take changes only from
editors, so nobody could get the board from it, and it is not shown as keeping the board online. Adding a
link that can edit changes that without a second copy. The website always hands over a link that can edit.

Invites no longer contain IP addresses where relays are used: a keeper would
otherwise tell everyone who gets the link where its owner lives.

**The Pumas helper is part of it**, on the same address with the same rules, so both websites and people
have one thing to run. `src/pumas` does not know about the web server, so that other parts can use it.

**Its page is protected in layers**, since its links open boards and any website can send requests to
this computer:

- It listens on this computer only, and refuses host names that were pointed here.
- Changes need a key in a header, which other websites cannot send. It never travels in a cookie, because
  cookies are shared between all ports of a computer. A browser gets it for a code that works once, which
  only the program itself gives out.
- The Fire Moss website can say which board it wants kept. The person agrees on the keeper's page the first
  time. From then on that website has a token of its own, which can be taken back.

## Alternatives

- **A hosted service.** Would be a server to pay for, to trust and to keep safe.
- **Running a browser without a window.** Heavy, loses its storage, and cannot be one file.
- **A window of its own instead of a page.** Larger, and useless on a server.
- **Agreeing by the origin alone.** The published address is shared by all projects of that account, and a
  mistake in the website would fill people's disks.
- **Encrypting the copy.** The key would be next to it. Encrypt the disk instead.

## Consequences

- Whoever runs a keeper can read the boards it keeps, also after they leave the group. So can everyone who
  gets hold of its folder.
- Any member can claim to be a keeper. It gains nothing by it, but "Kept online" is only as true as the
  member who says it.
- Someone with a look-only link and a modified program can send a keeper away by saying that the link was
  replaced. It says so on its page, and keeping the board again brings it back.
- A keeper passes on whatever editors do, including deletions. It is not a backup.
- With `?relay=` there is no lookup. There a link works only while someone it names is there, so links from before the
  keeper joined do not lead to it.
- It speaks no WebRTC, so browsers receive files from it through a relay.
- Stored files are checked when they arrive and when they are sent, not in between.
- Each board has its own connection and its own database. At most 64 are kept at a time.
- The programs are not signed, which would need paid certificates.
- yrs needs Rust 1.95, so the whole repository moved to it.
