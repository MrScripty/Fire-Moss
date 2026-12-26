# 11. Holidays, weather and sounds

Accepted, December 2026.

## Context

A board should dress up by itself on Christmas, Lunar New Year and Halloween, and weather should be there to
choose. People work on these boards for hours, some of them cannot bear flashing or movement, and the board
belongs to everyone on it.

## Decision

**A holiday belongs to the person, a chosen background to the board.** On the day, by the clock of their own
computer, each person sees the holiday in place of the board's background, unless they turned that off. Nothing
is written to the board, so there is nothing to put back, and people in other time zones each have their own
day. The eves of Christmas and Lunar New Year count. The dates of Lunar New Year are a table up to 2050
(`effects/occasion.ts`), because browsers calculate some of them wrong.

**Holidays and weather can also be chosen for the board at any time.** They are new names in `meta.backdrop`
([record 2](0002-content-on-the-board.md)). A look at an earlier state of the board shows the board's own
background, without today's holiday.

**What came last goes first.** Today's holiday goes before a background from an earlier day. A background
chosen on the holiday goes before that holiday, for everyone, and decides trim and sounds too. At first the
holiday always won, and choosing a background seemed to do nothing. The choice is stored with the name of the
celebration that it replaces (`meta.holidayAside`, such as `christmas-2026`) and not with a time, so that it
holds on the eve and the day, in every time zone, and not the year after. Older pages do not know that name
and go on showing the holiday.

**Scenes are painted, not filmed** (`canvas/scenes`). The sky is a CSS gradient, and everything else is drawn on
one canvas from the time alone, so that a scene that is kept still is a finished picture. Hills, trees and the
moon are painted once for each size and then only moved, on whole pixels. Mist is painted tiny and stretched.
The canvas has at most as many pixels as a 1920 × 1080 screen. That keeps every scene in the range of the
older moving backgrounds.

**Lightning cannot flash quickly.** In each 19 seconds there is at most one glow with one weaker echo. It swells
instead of jumping and lights a part of the clouds. A test goes through half an hour of it. That is far below the
three flashes a second of WCAG 2.3.1. There is none for people whose system asks for less motion, even if they let
backgrounds move.

**Trim lies behind the cards** (`components/trim`). It is CSS around the items, shows only outside their edges,
takes no part in the layout and lets the pointer through. Strokes, shapes, areas and notes without a card
have none. It holds still with more than 40 items or below half size, and is gone below a quarter.

**Sounds are made by a script** (`npm run sounds`), from sine waves and noise, so there is no licence to follow.
MP3 plays in every browser. All eleven together are 86 KB, and each is fetched when it is first heard. Only the
person who does something hears it, and many things at once make one sound. The greeting comes once a day,
after the first click or key, since browsers allow no sound before that.

## Alternatives

- **Writing the holiday to the board.** Everyone would see the same, but it would have to be undone, by someone
  who may not be there, and it would replace what the group chose.
- **Video or picture files.** Heavier than the whole app, and blurred or cut off on some screens.
- **WebGL.** Faster on large screens, but a second way of drawing, and not available everywhere.
- **Extra elements for the trim.** They would have to be kept out of selecting, measuring and exporting.
- **Rain and wind to listen to.** A loop that does not get on the nerves is long, and so not small.

## Consequences

- **Older pages show Mist** for a board with one of the new backgrounds, and keep what is stored.
- When cards touch or overlap, the trim of the upper one lies over the edge of the one below, like its shadow.
- On screens with more pixels than 1920 × 1080, scenes are slightly soft.
- Two people on the same board can see different backgrounds on a holiday, until someone chooses one.
- Someone has to add dates for Lunar New Year after 2050.
- A new holiday needs a date, a scene, trim and three sounds. A new kind of weather needs only a scene.
