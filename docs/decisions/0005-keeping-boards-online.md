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
since undo or an older version may need them. At the limit the keeper takes no more files and says so.

**The key of each board's member is kept**, so that links that name the keeper work after a restart.

It waits for its relay before it meets anyone. Members pass on the address they were given, and browsers can
use only the relay in it. Invites no longer contain IP addresses where relays are used: a keeper would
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
- A keeper passes on whatever members do, including deletions. It is not a backup.
- It speaks no WebRTC, so browsers receive files from it through a relay.
- Stored files are checked when they arrive and when they are sent, not in between.
- Each board has its own connection and its own database. At most 64 are kept at a time.
- The programs are not signed, which would need paid certificates.
- yrs needs Rust 1.95, so the whole repository moved to it.
