# 3. Reaching Pumas Library

Accepted, December 2026.

## Context

Pumas Library serves models over HTTP on the user's own computer. The published app is a public HTTPS
page. Tested with Pumas 0.8.2:

- Pumas answers `403` to any request whose origin is not on the same computer. This is deliberate:
  otherwise every website could use, or read, what runs there.
- It takes a new port each time it starts, and a page cannot look up which.
- Browsers add their own barrier. [Chrome](https://developer.chrome.com/blog/local-network-access) and
  [Firefox](https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox)
  ask the user before a public page may reach the computer it is on.

## Decision

**A helper that the user starts, `web/public/pumas-bridge.py`.** It listens on a fixed port on this
computer, finds Pumas through the registry that Pumas keeps, and forwards requests. It keeps the
protection that Pumas's rule gives: the origin must match a short list exactly, the host must be this
computer, and only model listing, chat, speech and Pumas's model operations are reachable. Each request
is tied to the run of Pumas that was found, so it cannot reach another program that took over the port.

It is one readable Python file without dependencies, because people are asked to run it.

**The app connects only when asked**, so nobody sees a permission question they did not cause. It accepts
only addresses on this computer, since prompts would go to any other.

**Pictures use `/v1/model-operations`** rather than the OpenAI-compatible route. The latter refuses models
that run on stable-diffusion.cpp.

## Alternatives

- **An allowed-websites setting in Pumas.** The better long-term answer, as it needs no helper. It has to
  be made in Pumas itself, and the app would then only need Pumas's address.
- **A browser extension.** Needs a store listing per browser, and broader permissions than the helper.
- **Generating through another member's Pumas.** Would let anyone with an invite use someone's computer.
  Since [record 10](0010-lending-models.md), people can offer that themselves, visibly and within limits.

## Consequences

- Whoever controls the allowed website can use the user's models while the helper runs.
- Every person who wants to generate needs their own Pumas and helper, or someone on the board who
  [lends theirs](0010-lending-models.md).
