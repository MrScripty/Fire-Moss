# 14. Editing pictures

Accepted, December 2026.

## Context

People want to crop a picture, make it brighter or point at something in it without leaving the board
for another program. Others may look at, replace or delete the same picture meanwhile. Pictures range from
small transparent logos to photos of 24 megapixels and more, on computers with and without a graphics card.

## Decision

**An edit is a description until it is saved.** The editor keeps how the picture is turned and cropped, the
settings of the sliders and a list of marks (`editors/image/edit.ts`). Each step is a new description, so undo
is a list of them. Saving applies the last one once to the original at full size. Nothing about an open
editor is shared, and nothing of the description is stored on the board: the result is an ordinary picture,
which older pages show as well.

**The result is the next version of the picture** ([versions](0007-versions-of-files.md)), so the one before
stays available, or a new picture beside it if someone asks for that.

**The box on the board changes together with the version.** Versions keep the box of the first one. For a crop
that would show a small part enlarged or between empty margins, so what is left stays where it was, at the size
that it had. Both are one change, and undo takes back both. A picture that keeps its shape keeps its box.

**What others do meanwhile is answered when saving.** The editor says so as soon as someone adds a version or
deletes the picture. It then asks whether the edited picture is to be the newest version or a new
picture, and offers only the second when the first is gone. It does not merge anything.

**Marks have their place on the original picture**, not in what is seen. They stay on what they point at when the
picture is cropped or turned later. The wished crop is kept as well, and the one that is used follows from it and
from the tilt, so a crop grows back when a tilt is undone, and never reaches past the edge of the picture.

**Light and colour go through a cube of colours.** It is worked out in one place, for 33 steps of red, green and
blue. A small WebGL program looks colours up in it, and so does plain code for browsers without a graphics
card, or where the browser only imitates one, which is slower than doing without. Both give the same result
within a few of 256 steps, which a test compares. The preview works on a copy of at most 2048 pixels, and on
the pixels in view once a closer view comes to rest. `filter` of the 2D canvas is not used, as Safari lacks it.

**Secrets are covered with one solid colour.** Blurred or pixelated letters can be worked out again. The editor
says that the version before still shows what was there, which "Save as a new picture" does not change either.

**Files stay of their kind where that makes sense:** JPEG and WebP stay what they are at a quality of 92 percent,
and everything else, and whatever is transparent, becomes PNG. Safari cannot write WebP and writes JPEG.

## Alternatives

- **An editor from a library.** Those that do all of this bring several hundred kilobytes, their own look and
  their own idea of a document. What is needed here is less than 30 kB when it is sent, loaded at the first use.
- **Storing the description on the board**, so that edits stay changeable or are made by several people at once.
  Every page would have to be able to draw it, the same way for years, and older ones could not.
- **Overwriting the file.** Files are found by their content, and the earlier one would be lost.
- **Doing the geometry with WebGL too.** Text and lines are drawn by the 2D canvas in any case, and one way for
  the screen and the file is easier to keep the same than two.

## Consequences

- Saving writes a new file, which leaves out the notes in the old one: the place where a photo was taken, the
  camera, its colour profile. For the place that is an advantage. The earlier version still has them.
- Colours outside of sRGB, which newer phones record, become the nearest ones inside it.
- Pictures above 50 megapixels, or above what the browser can hold, are edited at a smaller size, and the editor
  says at which one. Of a moving picture only the first frame can be edited, and a drawing made of lines becomes
  one of pixels. People are told before they start.
- JPEG and WebP lose a little each time that they are saved. Several changes in one go lose it once.
- What is open in the editor is gone when the page is closed. The browser asks first.
- Marks cannot be changed any more after saving. The version before does not have them.
