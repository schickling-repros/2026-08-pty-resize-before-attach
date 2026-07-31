# PTY - RESIZE before ATTACH acquires geometry authority

A fresh protocol socket can send terminal input before attaching, but a
`RESIZE` on that command-only socket also admits it as a writable client and
changes the shared terminal geometry without sending a `SCREEN` baseline.

## Reproduction

```sh
nix develop -c node repro.mjs
```

The script first proves that pre-`ATTACH` `DATA` remains valid. It then sends
`RESIZE(13, 37)` followed by `STATUS` as a causal barrier and asserts that the
socket is still absent from attached client counts and geometry negotiation.

## Expected

- Pre-`ATTACH` `DATA` reaches the session.
- Pre-`ATTACH` `RESIZE` is ignored or rejected.
- Client counts remain zero, terminal geometry remains `24x80`, and no
  `GEOMETRY` or `SCREEN` baseline is emitted.

## Actual

The socket is reported as a writable attached client, the terminal changes to
`13x37`, and a `GEOMETRY` frame is emitted without a `SCREEN`. The final
assertion fails.

## Versions

- PTY: `0.12.0`, commit `9eb958c5aae026d5c05690ab72b528662c55708d`
- Runtime: Node.js 24 from the pinned Nix development shell
- OS: Linux or macOS

## Related issue

To be filed after the reproduction is independently verified.
