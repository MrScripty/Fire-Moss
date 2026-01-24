# Fire-Moss

Stand-Alone feature demo for Studio-Whip, implementing real time P2P networks for collaborating in teams.

Minimal P2P cursor-sharing prototype using:
- Rust backend (Iroh gossip + Iroh docs KV-CRDT)
- Electron shell
- Svelte 5 renderer

## Structure
- `backend/` Rust backend (native binary)
- `apps/renderer/` Svelte 5 UI
- `apps/electron/` Electron main/preload
- `launcher.sh` dev launcher

## Quick Start (Dev)
Install dependencies once:

```bash
# renderer + electron
npm --prefix apps/renderer install
npm --prefix apps/electron install

```

Run native mode (full P2P via Iroh):

```bash
./launcher.sh native --p2p-port 9000 --ws-port 3210 --room demo
```

Start a second instance by passing the doc ticket printed by the first backend:

```bash
./launcher.sh native --room demo --ticket "<doc-ticket>"
```

Run two instances automatically (same room, ports +1 for instance 2):

```bash
./launcher.sh native --room demo --two
```

You can also use `--two-instances` as an alias for `--two`.

## Notes
- Native mode uses Iroh gossip for cursor presence and Iroh docs for text replication.
- The shared text is stored as a single KV entry in the doc; updates are whole-text overwrites.
- Cursor coordinates are viewport-based for now.
