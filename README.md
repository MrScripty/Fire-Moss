# Fire Moss

An endless board that a group of people edit together in real time, in the browser. Browsers connect
to each other with [iroh](https://www.iroh.computer/) and WebRTC. There is no application server, no
account, and no copy of your board anywhere but in the browsers of the people who opened it, and in a
[keeper](#keeping-a-board-online) if one of them runs one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.webp" />
  <img src="docs/images/board-light.webp" alt="A board called Moss Rover with four people on it: pictures and a 3D model of a small robot, a diagram, a budget, a to-do list that Jun is typing in, sounds and a hand-drawn map" />
</picture>

On a board you can:

- write notes together in Markdown, with several people typing in the same note at once
- turn a note into a spreadsheet with formulas, and back
- draw freehand, and build diagrams from labelled shapes and arrows that stay connected
- drop in pictures, audio (MP3 and others), video, 3D models (`.glb`, `.stl`, `.obj`) and any other file
- drag files of one kind onto each other to collect them in a gallery
- crop, adjust, draw on and combine pictures right on the board
- put a newer version of a file in the place of the old one, and compare the two
- cut, arrange and layer sounds, alone or with others, without changing the original files
- let the board follow a file or folder on your computer, and add a version whenever a program saves
- divide a large board into named areas, and send someone a link that opens it right there
- search everything on it, spreadsheet cells, comments and file names included
- save any file, or all of them at once, to your computer
- comment on an area of a picture, a moment in a clip, a spot on a 3D model or a cell, and talk it over
- look at the board as it was earlier, and bring back all of it or only some items
- play audio and video in step, and turn a 3D model for everyone
- share your screen, and talk in the built-in voice chat
- work in a light or a dark theme, on a plain, patterned or slowly moving background, or in rain, snow or fog
- see the board dress up by itself on Christmas, Lunar New Year and Halloween
- generate text, pictures and speech with [Pumas Library](#generating-with-pumas-library) on your own computer,
  or on that of someone who lends it to the board
- see everyone's cursor and selection, and follow someone around
- present a board area by area in full screen, with everyone who follows seeing the same
- invite people who can edit, or who can only look, and remove someone again

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/comments.webp" alt="A comment on the wheels of a robot in a picture, with a reply being written" /><br />
      <b>Talk about an exact spot</b> in a picture, a clip, a 3D model or a cell
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/sound-editor.webp" alt="Three tracks of sound with clips that are cut and faded" /><br />
      <b>Cut, arrange and layer sounds</b>, together if you like
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/picture-editor.webp" alt="A picture with a warm look, and sliders for light and colour" /><br />
      <b>Edit pictures</b> without leaving the board
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/christmas.webp" alt="The same board on Christmas, with snow and strings of lights on every card" /><br />
      <b>Dress up</b> for holidays, or bring in the weather
    </td>
  </tr>
</table>

The app is served at <https://mrscripty.github.io/Fire-Moss/>.

## Using it

Start a board, choose **Invite** and send the link. There are two kinds. With **Can edit**, whoever has the
link can change the board, invite others and remove people, so treat it like a key. With **Can only look**,
they see everything live, can save files and join the voice chat, and cannot change anything, whatever program
they use.

To shut someone out, choose **Invite → Remove** next to their name, or **Replace the link** if it reached
people you do not know. All old links stop working. Everyone else who is here gets the new one by itself and
carries on. People who are away get it when they come back if you tick them; otherwise they have to ask.

- Whoever was removed keeps what they already have. They get nothing new.
- A board has no owner: anyone who can edit can remove anyone, including you.
- [How this works, and where it ends](docs/decisions/0004-who-can-do-what.md).

A board is saved in your browser and is still there when you come back, even if nobody else is
around. Changes made apart are merged when people meet again. Two things follow from having no server:

- A new person receives the board from someone who can edit and has it open. If nobody does, they
  wait, unless someone [keeps the board online](#keeping-a-board-online).
- Clearing your browser's data deletes your copy. **Board settings → Save a copy** writes a
  `.firemoss` file that can be opened as a new board.

| Limit | |
| --- | --- |
| People on a board at once | 32 other people; voice and shared screens send one stream per person, so expect fewer to be comfortable |
| File size | 100 MB |
| Spreadsheets | 26 columns and 200 rows |
| Editing sound | 30 minutes of source files at once, 40 tracks, 1000 clips |
| Shared screens | A few pictures per second, without sound, for people who cannot be reached directly. Phone browsers can watch but not share |
| Browsers | Tested in Chromium and Firefox. Safari has not been tried |

Double-click writes a note, the wheel or the middle button pans, Ctrl+wheel zooms and holding space
drags the board. The theme and the background are under **Board settings**: the theme only changes what
you see yourself, and the background is the same for everyone on the board. If it moves, you can keep it
still on your own screen; it starts still if your system asks for less motion. What is added to the board
settles in a puff of spores and what is deleted burns away, with snow, red paper or bats on holidays. Undo
works while it burns, and under **Effects on my screen** you can turn this off for yourself. Hover over a
tool to see its key.

- **Holidays:** on Christmas, Lunar New Year and Halloween, and on the eve of the first two, your own screen
  gets a scene, trim around the cards and a short greeting. The board itself does not change, and afterwards
  you see its background again. A background that someone chooses on the day takes the holiday's place for
  everyone, until the next holiday. **Board settings → Effects on my screen** turns dressing up off for
  yourself, and the sounds too. A holiday can also be chosen as the background for everyone, on any day.

- **Diagrams:** drag from a green dot beside a shape to pull out an arrow. Let go on another item to
  connect them, or on an empty spot to add the next shape. Double-click a shape or arrow to label it.
- **Areas:** choose the area tool and draw one, or select a few things and press Ctrl+G. What has its
  middle in an area moves along when you drag the area by its title or edge. Inside it, everything works
  as on the open board. Deleting an area keeps what is in it; **Delete with contents** does not. Titles
  keep their size when you zoom out. **Copy link** makes an invite that opens the board at that area.
- **Presenting:** the button beside the board's name lists the areas. Put them in order and start. The
  arrow keys, space, a click or a swipe go on and back, dragging and scrolling look closer, L shows a red
  dot to point with, and Escape ends it. People who are here are asked to follow. They see all of each
  area whatever the size of their window, and step out by moving the board themselves.
- **Search:** press Ctrl+K or Ctrl+F. The arrow keys move the board from one result to the next, Enter
  stays there and Escape goes back to where you were. Before you type, it lists the areas. Pressing Ctrl+F
  twice opens the browser's own search, which only sees what is on screen.
- **Galleries:** drop a file onto another of the same kind. Hold Alt to only move it.
- **Versions:** drag a file from your computer onto one of the same kind and let go on **New version**, or select
  the file on the board and choose **New version**. It takes the place, size and connections of the old one for
  everyone, and undo takes it back. The tab above a file opens its versions: look at an earlier one, bring it
  back, save it, note what changed, or compare two. Mixes play on while you switch between A and B, and are played
  equally loud unless you turn that off; pictures lie beside or over each other; videos and 3D models
  move together. Only you see what you compare. Earlier versions are downloaded when you look at them, and
  a saved copy of the board includes them all.
- **Editing pictures:** double-click a picture, or select it and choose **Edit**. Crop, straighten and resize it,
  change its light and colours, draw and write on it, or lay other pictures on top. Nobody sees it before you
  save, as the next version or as a new picture beside it. To hide something, use the cover, not the pen, and
  remember that the version before still shows it. Saving leaves out what a camera noted, such as the place.
  [How this works, and where it ends](docs/decisions/0014-editing-pictures.md).
- **Editing sound:** double-click an audio clip, or select it and choose **Edit**. S cuts at the playhead, the ends
  of a clip trim it, and dots at its top fade it in and out. Drag clips along the time and between tracks; they meet
  edges, the playhead and the ruler unless you hold Alt. Tracks play together. Within one track, the clip that starts
  later covers the other. **Add sound** takes files from your computer and any audio or video on the board. Everyone
  who can edit sees changes at once, and the board plays the earlier sound until someone chooses **Save**, which adds
  the mix as a new version. The arrangement stays with the clip, so you can always change it further.
- **Linked files and folders:** in Chrome and Edge, open **Files on this board** and link a file or folder on your
  computer. When a program saves, everyone gets the new version. Fire Moss only reads, and only while the board
  is open in your browser. After a reload, one click allows it again.
- **Spreadsheets:** start a cell with `=`, as in `=SUM(B2:B9)`. Clicking or dragging over cells while
  typing a formula fills in their names. There are functions for totals (`SUM`, `AVERAGE`, `MIN`,
  `MAX`, `COUNT`, `COUNTA`, `MEDIAN`, `STDEV`, `PRODUCT`), conditions (`IF`, `IFERROR`, `AND`, `OR`,
  `NOT`, `SUMIF`, `COUNTIF`), rounding and maths (`ROUND`, `ROUNDUP`, `ROUNDDOWN`, `INT`, `ABS`, `SQRT`,
  `POWER`, `MOD`, `PI`) and text (`CONCAT`, `LEN`, `UPPER`, `LOWER`, `TRIM`).
- **Comments:** press C, then click a place or drag over an area. On the line of a clip you comment on that
  moment. Ctrl+Alt+M comments on what is selected, or on the cell you are in. Going to a comment only changes
  what you see yourself: the clip and the model stay as they are for others, until you choose
  **Show everyone**. Comments stay when their item is deleted, and undo does not touch them. Names are what
  people typed, so a comment does not prove who wrote it.
- **Board history:** while people work, the board is kept every ten minutes, and before someone deletes a lot. The clock
  in the top bar lists these moments, and there you can save one with a name. Looking at one changes nothing for others.
  Click items to bring back only those. Bringing back can be undone, and the state before it is kept as well. Automatic
  moments become fewer with time and go after a month; those with a name stay. Comments, the board's name and its
  background are not taken back.
- **Shared sound:** the sound of a whole computer includes the voices of the people talking on the board.
  Chrome and Edge from version 141 leave those out. Where a browser cannot, the shared sound pauses while
  someone else in the voice chat is unmuted. The sound of a single browser tab never has this problem.

## Keeping a board online

Fire Moss Keeper is a small app that stays in your boards while nobody has them open, so that a link works
at any hour. It runs on a computer that is always on: one at home, or a cheap server. It is optional, and
members see "Kept online by" and its name in the top bar.

1. Download it from the [releases page](https://github.com/MrScripty/Fire-Moss/releases), unpack it, and
   start it. Until there is a first release, build it with
   `cargo build --profile keeper -p fire-moss-keeper`; it is then in `target/keeper`.
2. Its page opens in your browser. Leave the app itself running.
3. On a board, choose **Invite → Keep online**, and agree on the keeper's page. Or paste a link that can edit
   there, which also works when the keeper runs on another computer.

The programs are not signed, so your system warns about them the first time. macOS says that it cannot
check the app: open **System Settings → Privacy & Security** and choose **Open Anyway**. Windows says that
it protected your PC: choose **More info → Run anyway**. Compare the file with `SHA256SUMS` on the
releases page if you want to be sure that it is the one built there.

What to know about it:

- It holds a **full copy of each board and its files**, not encrypted, readable for whoever can use your
  account on that computer. It also stores the invite links, which are as secret as the boards.
- Everything stays in one folder: `~/.local/share/fire-moss-keeper` on Linux,
  `~/Library/Application Support/Fire Moss Keeper` on macOS, `%LOCALAPPDATA%\Fire Moss Keeper` on Windows.
- It uses up to 10 GB unless you change that on its page, and leaves 500 MB of the disk free. When it is
  full it says so and takes no more files. It never deletes anything to make room.
- Files that were removed from a board stay, because someone may undo that, and so do old moments of its
  [history](docs/decisions/0008-board-history.md). The keeper's page says how much that is, and **Free** deletes it.
- It keeps the newest state, not a history, and passes on deletions like everyone else does. It is no
  replacement for **Board settings → Save a copy**.
- Links work at any time, also those that you sent before the keeper joined. Only when the app is opened with
  [`?relay=`](#development) must a link name someone who is there, so copy it after the keeper joined.
- If someone replaces the link of a board, they choose which keepers go on. One that was left out says so on
  its page. Add the new link there if you have it.
- With a link that can only look, the keeper makes a copy for you, but others cannot get the board from it.
- Files from a keeper come through a relay unless another member has them too, so large ones take longer.

It also does what the [Pumas helper](#generating-with-pumas-library) does, on the same address, so you need
only one of the two.

### Without a screen

```bash
fire-moss-keeper run --headless    # start without opening a browser
fire-moss-keeper add -             # then paste an invite link, which keeps it out of the shell history
fire-moss-keeper list
fire-moss-keeper remove 1a2b3c4d   # the start of an id from the list; the copy stays
fire-moss-keeper open --print      # the address of its page, for one browser, for ten minutes
```

All of them accept `--data-folder`. See `fire-moss-keeper run --help` for the rest. On a server with systemd,
save this as `/etc/systemd/system/fire-moss-keeper.service` and run
`sudo systemctl enable --now fire-moss-keeper`:

```ini
[Unit]
Description=Fire Moss Keeper
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/local/bin/fire-moss-keeper run --headless --data-folder /var/lib/fire-moss-keeper
DynamicUser=yes
StateDirectory=fire-moss-keeper
StateDirectoryMode=0700
Restart=on-failure
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

Add boards with `sudo fire-moss-keeper add - --data-folder /var/lib/fire-moss-keeper`. The smallest server you
can rent is enough for a few boards. No port has to be opened. Its page is only reachable on the server
itself; to see it from elsewhere, forward the port with `ssh -L 8317:127.0.0.1:8317 your.server`.

## Generating with Pumas Library

Someone who runs [Pumas Library](https://github.com/MrScripty/Pumas-Library) can use its models from a
board. Prompts go to their own computer only; what comes out is added to the board for everyone. They can
also [lend their models](#lending-your-models-to-the-board) to the others, who then need none of this.

Pumas refuses requests from websites, so a small helper passes them along. It only listens on your
computer, only accepts the Fire Moss website, and only reaches the routes that list models and generate
content. It needs Python 3.9 or later and nothing else.

1. Start Pumas Library and load a model.
2. Choose **Generate with Pumas** in the toolbar, and download the helper from there.
3. Run `python3 pumas-bridge.py` (on Windows, `py pumas-bridge.py`), and leave it running.
4. Choose **Connect to Pumas**. Chrome and Firefox ask whether the site may reach apps on your
   computer; allow it.

[Fire Moss Keeper](#keeping-a-board-online) can take the helper's place, and needs no Python.

If you serve Fire Moss from another address, add `--allow-origin https://your.address`. Speech needs a
version of Pumas Library later than 0.8.2.

### Lending your models to the board

One strong computer can serve the whole group. Once you are connected, choose **Let others use your models** in
the same panel, tick the models and choose **Offer to this board**. Everyone who can edit the board then finds
them under **Generate with Pumas**, marked as being on your computer.

- Their requests run on your computer, one at a time, and yours go first. You see who asks for what, and can
  stop one request or all of them.
- **You can read what they ask for**, including the notes they send along. They are told so.
- It is off until you turn it on, and off again when you leave or reload the page, which has to stay open.
- They cannot reach Pumas itself or anything else on your computer. They can keep it busy, so
  lend only to people you trust with that.
- [How this works, and where it ends](docs/decisions/0010-lending-models.md).

## What passes through other people's computers

Browsers cannot find or reach each other entirely unaided. Fire Moss uses shared public services for
that, none of which can read a board:

| Service | Used for | Sees |
| --- | --- | --- |
| [n0's public iroh relays](https://docs.iroh.computer/concepts/relays) | Joining, live edits, and everything else when a direct connection fails | Your IP address, whom you talk to and how much. Content is end-to-end encrypted |
| n0's address lookup (`dns.iroh.link`) | Finding members when the addresses in a link are out of date | Your IP address and public keys, not the invite |
| Google and Cloudflare STUN | Setting up direct connections | Your IP address |
| GitHub Pages | Serving the app | An ordinary page visit. The invite is in the part of the URL that browsers do not send |

Voice, shared screens and files go directly between browsers when the networks allow it, which means that **people on
a board can learn each other's IP address**. Hover over
someone's circle in the top bar to see whether they are connected directly or through a relay.

The public relays are free, rate-limited and come without an uptime promise. For anything you depend
on, [run your own](https://docs.iroh.computer/connecting/custom-relays) and enter its address under
**Board settings → Connection**.

## Development

You need Rust (rustup installs the version in `rust-toolchain.toml`), Node 24, and a C compiler that
targets WebAssembly: `clang` from your package manager on Linux, `brew install llvm` on macOS.

```bash
npm --prefix web ci
npm --prefix web run wasm    # compiles the network module; repeat after changing crates/net
npm --prefix web run dev
```

Open the printed address in two different browsers, or one normal and one private window.

| Command | |
| --- | --- |
| `cargo test --workspace` | Network tests with real iroh endpoints on this machine |
| `npm --prefix web run check` | Type checks |
| `npm --prefix web test` | Unit tests |
| `npm --prefix web run test:bridge` | Tests of the Pumas helper |
| `npm --prefix web run build && npm --prefix web run test:e2e` | Several real browsers sharing boards through a local relay. Run `npx playwright install chromium firefox` in `web/` first |
| `FIRE_MOSS_TEST_LANE=1 npm --prefix web run test:e2e` | The same on other ports, to test two copies of the repository at once |
| `npm --prefix web run sounds` | Makes the short sounds again after a change to `web/scripts/sounds.ts`. Needs `ffmpeg` |
| `cargo run -p fire-moss-xtask -- hooks` | Optional: has git check formatting on commit, and types and tests on push |

Opening the app with `?relay=http://localhost:3340/` uses only that relay and no public service.
`cargo run -p fire-moss-xtask --features relay -- relay` starts one there.

### Layout

| Path | |
| --- | --- |
| `crates/net` | Rooms, roles, replacing links, the peer mesh and file transfer, on iroh. Compiled to WebAssembly |
| `crates/keeper` | Fire Moss Keeper: `board.rs` keeps one board, `keeper.rs` all of them, `server` and `ui` are its page, and `pumas` finds and talks to Pumas Library |
| `crates/xtask` | Build and test tooling |
| `web/src/lib` | Board document, sync, presence, voice, storage. No interface code |
| `web/src/lib/editors` | What the editors for files do, one folder each. Loaded when one is opened |
| `web/src/items` | How each kind of item looks and behaves |
| `web/src/components` | The board, toolbars, dialogs and start page |
| `web/public/pumas-bridge.py` | The helper between the website and Pumas Library |

Why it is built this way is recorded in `docs/decisions`:
[peer to peer in the browser](docs/decisions/0001-peer-to-peer-in-the-browser.md),
[content on the board](docs/decisions/0002-content-on-the-board.md),
[reaching Pumas Library](docs/decisions/0003-reaching-pumas-library.md),
[who can do what](docs/decisions/0004-who-can-do-what.md),
[keeping boards online](docs/decisions/0005-keeping-boards-online.md),
[comments](docs/decisions/0006-comments.md),
[versions of files](docs/decisions/0007-versions-of-files.md),
[board history](docs/decisions/0008-board-history.md),
[finding your way on a large board](docs/decisions/0009-finding-your-way.md),
[lending AI models to the board](docs/decisions/0010-lending-models.md),
[holidays, weather and sounds](docs/decisions/0011-holidays-weather-and-sounds.md),
[items that come and go](docs/decisions/0012-items-that-come-and-go.md),
[editing sound](docs/decisions/0013-editing-sound.md) and
[editing pictures](docs/decisions/0014-editing-pictures.md).

### Publishing

`.github/workflows/ci.yml` checks every push and pull request, and publishes `main` to GitHub Pages.
Enable it once under **Settings → Pages → Source: GitHub Actions**.

`.github/workflows/keeper-release.yml` builds Fire Moss Keeper for Linux, macOS and Windows and attaches the
programs to a GitHub release when a tag like `keeper-v0.1.0` is pushed. The number has to match
`crates/keeper/Cargo.toml`.

## Licence

See [LICENSE](LICENSE). The sound editor includes [Mediabunny](https://github.com/Vanilagy/mediabunny), unchanged, under the
Mozilla Public License 2.0; its source is there.
