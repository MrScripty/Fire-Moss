# Fire-Moss

Minimal P2P cursor-sharing prototype using:
- Rust backend (`libp2p` gossipsub + mDNS)
- Electron shell
- Svelte 5 renderer

## Structure
- `backend/` Rust backend (native binary + wasm build)
- `apps/renderer/` Svelte 5 UI
- `apps/electron/` Electron main/preload
- `launcher.sh` dev launcher

## Quick Start (Dev)
Install dependencies once:

```bash
# renderer + electron
npm --prefix apps/renderer install
npm --prefix apps/electron install

# Rust deps
rustup target add wasm32-unknown-unknown
cargo install wasm-pack   # only for wasm mode
```

Run native mode (full P2P via libp2p):

```bash
./launcher.sh native --p2p-port 9000 --ws-port 3210 --room demo
```

Run two instances automatically (same room, ports +1 for instance 2):

```bash
./launcher.sh native --room demo --two
```

`--two` also auto-dials instance 2 to instance 1 on localhost to avoid mDNS flakiness.

Run wasm mode (local BroadcastChannel shim):

```bash
./launcher.sh wasm --room demo
```

## Notes
- Native mode uses mDNS for local peer discovery. It should connect automatically when both peers are on the same LAN.
- Wasm mode currently uses a BroadcastChannel shim (same origin) instead of libp2p.
- Cursor coordinates are viewport-based for now.
