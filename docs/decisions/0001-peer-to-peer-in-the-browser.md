# 1. Peer to peer in the browser

Accepted, December 2026. Replaces the Electron prototype, which used iroh-gossip and iroh-docs.

## Context

A board must work from a static page with no server of our own. Browsers cannot send UDP, so iroh in a
browser reaches every peer through a relay. Its traffic is end-to-end encrypted, but voice and large
files would depend on the relays' rate limits and take a detour.

## Decision

**iroh carries the room; WebRTC carries the weight.** Identity, joining, membership, document sync and
presence use iroh connections. Each pair also tries to open a direct WebRTC connection, negotiated over
their authenticated iroh connection, for voice and files. If that fails, both continue over iroh.

**Members form a full mesh.** Each connection starts with both sides proving that they know the room
secret, bound to both endpoint ids. Members tell each other whom they know. This replaces iroh-gossip,
which does not authenticate members, and limits a room to 33 people.

**The document is a Yjs CRDT.** iroh-docs keeps the last value written per key, so simultaneous typing
in one text would lose work. Peers compare state when they connect and every 12 seconds after, which
also repairs anything lost while the mesh was incomplete.

**Finding a room without a server.** An invite holds the room secret and the addresses of a few members.
A key derived from the secret signs a small public record that lists members, so an old link still
finds a room whose members' addresses have changed. The record does not reveal the secret.

**Files are content.** Items refer to files by BLAKE3 hash, and a received file is checked against it.

## Consequences

- Relays, address lookup and STUN remain third-party services. The relay can be replaced in the
  settings; the README lists what each service can see.
- Direct connections reveal IP addresses to other members.
- Anyone with an invite is a full member. Removing someone means starting a new board. *Changed by
  [record 4](0004-who-can-do-what.md).*
- A board is available only while a member who has it is online.
