# 13. Editing sound

Accepted, December 2026. Affects `web/src/lib/editors/audio`, `web/src/components/editors/audio`, `board.ts`,
`view.ts` and `undo.ts`.

## Context

People want to cut, arrange and layer the audio on a board without leaving it. Several of them may do so at once,
the original files must stay as they are, and pages from before this change can be open on the same board.

## Decision

**The arrangement lives in the audio item, one field per track and per clip**, named `track:<id>` and
`clip:<id>`, for the reason given in [Versions of files](0007-versions-of-files.md): something that holds them all
would have to be created by the first person who edits, and one of two people who do so at once would lose
everything. For the same reason nothing is stored for the sound that an arrangement begins with. It is there by
itself, as a clip and a track called `first`, until someone changes them; then a `null` says that they were deleted.

- Track, start, offset and length of a clip are one value, as half of a move makes no sense. Volume, fades and
  the source are fields beside it, so two people can change different things about one clip.
- When someone puts a clip on a track that someone else deletes, the track comes back.
- All times are whole samples at 48 kHz, so the halves of a cut meet exactly whatever is done to them later.
- The source is named `asset`, as everywhere else, so the keeper, the board history and copies find it.

**The item plays the last saved mix, which is a version like any other.** Older pages play it, and ignore the
rest. When they duplicate the item, the copy is only the mix. Their backups lack the sources.
Between editing and saving, the item says "Edited, not saved yet". A short hash of what is audible tells whether
the mix is up to date.

**If someone puts another file in its place, the arrangement stays.** The editor says so, and offers to add the
file as a track or to start over with it. Doing either by itself would take a decision about someone's work.

**The editor has its own undo**, which takes back what this person did to this arrangement. The undo of the board
passes over it, because nobody should change something they cannot see. It does take back a saved mix, since that
is a change of the board.

**On one track, the clip that starts later lies on top**, and what is under it is heard again where it ends.
Mixing overlaps would need a second rule for their volume. Whoever wants both to be heard uses two tracks.

**Cuts do not click.** Each cut edge fades within 5 ms. If another clip follows directly, the first one goes on
under it for that time, and the two add up to exactly the original when a sound was only split.

**The same plan is played and saved.** `plan.ts` lists the pieces with their volume over time. The Web Audio API
plays them, and `mix.ts` adds them up for the file. An `OfflineAudioContext` would need the whole result in memory
at once; here it goes to the encoder two seconds at a time, and the sums are tested without a browser.

**Mixes are saved as Opus in WebM, or as WAV.** Opus is about a tenth of the size, and the browser brings the
encoder. Where it does not, only WAV is offered, which fits about nine minutes in stereo into the 100 MB of a file.
[Mediabunny](https://mediabunny.dev/) (MPL-2.0) writes the WebM file: 31 kB compressed, loaded with the editor only.
It is used unchanged, which that licence allows in a program under another one; the README says where its source is.

**Decoded sound is limited to 30 minutes in stereo**, about 700 MB. A tab that takes much more is closed by the
browser. The length is asked for before anything is decoded, so what is too long is refused with an explanation.
Firefox empties the arrays of a decoded sound once it is played, so samples are always copied out in small parts.

## Alternatives

- _A list of clips in a `Y.Array`._ Moving something in it means deleting and inserting it, which doubles it when
  two people do so at once.
- _Storing the arrangement only when it is saved._ Work would be lost with a closed tab, and nobody could join in.
- _Saving after every change._ Each would be a file for everyone to download.
- _MP3 or AAC._ Browsers do not write MP3, and only some of them write AAC.

## Consequences

- Browsers decode MP3 and AAC with slightly different silence at the start. A clip from such a file can lie some
  milliseconds differently for people with different browsers.
- The document keeps a trace of every change, so long sessions make a board larger, as drawing does.
- Safari plays Opus in WebM according to its documentation. This has not been tried, like the rest of the app there.
- A mix that is louder than a file can hold is cut off at the limit. The editor measures it all the time, warns, and
  can turn all tracks down by what is needed.
