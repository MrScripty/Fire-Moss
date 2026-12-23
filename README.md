# Fire Moss

An endless board that a group of people edit together in real time, in the browser. Browsers connect
to each other with [iroh](https://www.iroh.computer/) and WebRTC. There is no application server, no
account, and no copy of your board anywhere but in the browsers of the people who opened it.

On a board you can:

- write notes together, with several people typing in the same note at once
- draw freehand, and add rectangles, ellipses, lines and arrows
- drop in pictures, audio (MP3 and others), video, 3D models (`.glb`, `.stl`, `.obj`) and any other file
- play audio and video in step, and turn a 3D model for everyone
- talk in the built-in voice chat
- see everyone's cursor and selection, and follow someone around

Once GitHub Pages is enabled for this repository (see [Publishing](#publishing)), the app is served at
<https://mrscripty.github.io/Fire-Moss/>.

## Using it

Start a board, choose **Invite** and send the link. Whoever has the link can edit the board, so treat
it like a key. There is no way to withdraw a link; to shut someone out, save a copy and open it as a
new board.

A board is saved in your browser and is still there when you come back, even if nobody else is
around. Changes made apart are merged when people meet again. Two things follow from having no server:

- A new person receives the board from someone who has it open. If nobody does, they wait.
- Clearing your browser's data deletes your copy. **Board settings → Save a copy** writes a
  `.firemoss` file that can be opened as a new board.

| Limit | |
| --- | --- |
| People on a board at once | 32 other people; voice sends one stream per person, so expect fewer to be comfortable |
| File size | 100 MB |
| Browsers | Tested in Chromium and Firefox. Safari has not been tried |

Double-click writes a note, the wheel pans, Ctrl+wheel zooms and holding space drags the board. Hover
over a tool to see its key.

## What passes through other people's computers

Browsers cannot find or reach each other entirely unaided. Fire Moss uses shared public services for
that, none of which can read a board:

| Service | Used for | Sees |
| --- | --- | --- |
| [n0's public iroh relays](https://docs.iroh.computer/concepts/relays) | Joining, live edits, and everything else when a direct connection fails | Your IP address, whom you talk to and how much. Content is end-to-end encrypted |
| n0's address lookup (`dns.iroh.link`) | Finding members when the addresses in a link are out of date | Your IP address and public keys, not the invite |
| Google and Cloudflare STUN | Setting up direct connections | Your IP address |
| GitHub Pages | Serving the app | An ordinary page visit. The invite is in the part of the URL that browsers do not send |

Voice and files go directly between browsers when the networks allow it, which means that **people on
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
| `npm --prefix web run build && npm --prefix web run test:e2e` | Several real browsers sharing boards through a local relay. Run `npx playwright install chromium firefox` in `web/` first |
| `cargo run -p fire-moss-xtask -- hooks` | Optional: has git check formatting on commit, and types and tests on push |

Opening the app with `?relay=http://localhost:3340/` uses only that relay and no public service.
`cargo run -p fire-moss-xtask --features relay -- relay` starts one there.

### Layout

| Path | |
| --- | --- |
| `crates/net` | Rooms, membership, the peer mesh and file transfer, on iroh. Compiled to WebAssembly |
| `crates/xtask` | Build and test tooling |
| `web/src/lib` | Board document, sync, presence, voice, storage. No interface code |
| `web/src/items` | How each kind of item looks and behaves |
| `web/src/components` | The board, toolbars, dialogs and start page |

Why it is built this way is recorded in [docs/decisions](docs/decisions/0001-peer-to-peer-in-the-browser.md).

### Publishing

`.github/workflows/ci.yml` checks every push and pull request, and publishes `main` to GitHub Pages.
Enable it once under **Settings → Pages → Source: GitHub Actions**.

## Licence

See [LICENSE](LICENSE).
