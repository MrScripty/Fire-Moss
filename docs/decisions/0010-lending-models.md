# 10. Lending AI models to the board

Accepted, December 2026. Changes one rejected alternative of [record 3](0003-reaching-pumas-library.md).

## Context

Generating needs Pumas Library and a computer that is strong enough. In most groups one person has that, and
the others could not use it. Record 3 rejected generating through another member's Pumas, because it "would
let anyone with an invite use someone's computer". That was about something that would come with every invite.
Since [record 4](0004-who-can-do-what.md) a board knows who can edit, and can shut people out.

## Decision

**Lending is a choice of the person whose computer it is.** It is off until they turn it on, for one board, and
off again after a reload. They tick the models; one that is loaded later has to be ticked too. While it is on,
the board shows that beside its name, with a way to stop it, except while presenting. They see who asks for
what, in full, and can stop each request. The offer is told through presence.

**Everyone who can edit may ask.** Turning it on is the agreement. Whoever may only look is turned away by the
rule for all messages (`CHANGES_BOARD`), and again where the queue is kept. The same goes for a connection
that does not say who it is.

**A request is one of three small forms, never a call to pass on.** It has a kind of work, the name of an
offered model, a prompt, and text from the board or one of four picture sizes (`offers/messages.ts`). The
lender's browser builds the call to Pumas from that, with the same code as for its own (`pumas/orders.ts`). No
address, path or header travels in either direction. A model that is named after a file is offered without its
folder.

**The lender's side keeps the limits** (`offers/host.ts`), as nobody else's program can be trusted to:

| | |
| --- | --- |
| At a time | One request, and the lender's own first. It waits for one that has begun |
| Queue | One request per person, 8 people waiting, first come first served |
| Request | 4,000 characters, and 20,000 from the board |
| Answer | 50,000 characters, 10 minutes |

Work ends when whoever asked stops it, leaves or is removed, and when the model is no longer offered. The next
request begins only once the call to Pumas has ended.

**Only a reason from a fixed list travels back when something fails.** Texts of errors can contain folders and
names from the lender's computer, so they are shown to the lender alone.

**The asking side trusts the answers as little.** They count for the open request, from the one who was asked,
up to the same limits. Pictures and speech arrive as a hash, are fetched and checked like every file, and are
put on the board by whoever asked. When a chosen model disappears, the app never turns to another person's
computer by itself, since what was written was meant for the first one.

## Alternatives

- **Passing requests to Pumas through.** Shorter, and every new route of Pumas would be open to the board.
- **Agreeing to each request.** Lending is for groups who trust each other to edit the same board, and someone
  who has to click each time will stop lending. It can be added in front of the queue.
- **Remembering the offer.** Convenient, and people would lend their computer without knowing it.
- **The document instead of messages.** Everyone would keep all requests for good, and they would run again
  for whoever opens an old copy.

## Consequences

- **The lender can read everything that is sent**, and nothing proves that the model they name made the answer.
- Everyone on the board, viewers included, receives the names of the models that are offered.
- **Any editor can keep the computer busy**, up to the limits. Someone with several browser profiles counts as
  several people. The remedy is to stop lending, or to remove them.
- Whatever editors may ask of a model runs on the lender's computer, and what it makes is stored in the
  lender's browser too, also when the asker no longer wants it.
- Stopping ends the call to Pumas. Whether Pumas stops computing at that moment is up to Pumas.
- The limits hold for each open board. Someone who lends on two boards at once gives each its own queue.
- The page has to stay open. Pages from before this version ignore offers.
- A [keeper](0005-keeping-boards-online.md) on the board is no person. It is never shown as lending, nobody can ask it,
  and it ignores these messages. As the helper on the lender's computer it serves as well as the Python one.
- **Next step:** a keeper could lend models while nobody has a page open. The messages contain nothing that needs
  a browser. It would have to say what it offers through its own presence, and its owner would need the same view of
  what is asked and the same way to stop it.
