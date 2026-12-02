# Spec 230: night notes

Spec 230 is built slice after slice on the branch `feat/230-solite-annexes`, during the nights
the maintainer authorised autonomous work, with a joint test the next day. Each slice appends its
section here: what was decided without the maintainer, what differs from the spec, and what is
left for the session with a real box. Nothing here is merged until the maintainer reads it.

## Slice A: attach a box (2026-12-03 night)

### Decisions taken without the maintainer

1. **Mockup gate waived** for this slice, on the maintainer's instruction. The Annexes page is
   built from the Administration patterns already there (the Integrations card, the shared-access
   dialog and buttons, reused from `components/shared-access/ui.tsx`).
2. **Open point 5, no version check**: Sowel attaches any box that answers the pairing.
3. **Open point 6, the `Origin` header**: the `ws` client sends none (checked by a test against
   the fake box and live against Solite's host program, which accepted the socket).
4. **`ws` declared as a direct dependency** at the version already installed (`^8.21.3`,
   transitive through `@fastify/websocket` until now): the backend now imports it at run time.
   The lockfile only gains the line in the root's dependencies.
5. **Sowel's `url` sent to the box** is the `Origin` of the browser that attaches (when it is a
   plain `http(s)://host[:port]` of 128 characters or fewer). Sowel has no setting for its own LAN
   address; the shared-access public URL is an Internet address for guests, not the right one.
6. **The detach on removal waits 5 s** at most (the spec gives 10 s to every request; an admin
   waiting 10 s on « Remove » for a box that is off seemed too long). The pairing also has 5 s,
   as the spec says.
7. **Attaching a box when 8 annexes exist**: the bound can only be checked after the pairing
   (the box's name, which may be an existing annex's, comes in its answer). When it is a new box,
   Sowel gives the token back at once (`DELETE /system/sowel` with it) and answers 409, so the box
   is not left believing it is attached.
8. **The attach is serialised** (one pairing at a time per Sowel), so two attaches at once cannot
   both pass the bound or both create the same box.
9. **A zone that is an annex's parent cannot be deleted** (409 `The annex "<name>" is attached
under this zone: give it another parent zone first.`). Without it the foreign key of
   `annexes.parent_zone_id` made the delete fail with a raw SQLite error (a 500). The text is not
   FR9's (« Managed by the annex ») because the parent zone is not the annex's.
10. **`annexManager.start()` is skipped in shadow mode** (`runUnlessShadow`): a copy of production
    must not take a live seat on the boxes with production's tokens.
11. **A health that answers without `version`** while the socket is open: Sowel counts it as not
    connected, closes the socket and tries again (status `unreachable`, `The box did not confirm
the link`). A revoked token closes the socket with 4001 anyway, which turns `detached`.
12. **Frames over 1 MiB** close the socket (the `ws` client's `maxPayload`, close 1009) and the
    link starts over; the box's batches are far smaller.
13. **The same box attached again** keeps the annex's `attachedAt` (the first attach date); the
    box's own `attachedAt` is the new one.
14. **The fake box** is a plain `node:http` server with a `ws` server on it (the plan said Fastify;
    nothing of Fastify was needed). Its JSON is recorded from the host program 0.12.0.
15. **Address rule**: also accepts one trailing slash (`http://192.168.1.42/`, a copied address)
    and refuses the legacy IPv4 forms that `URL` rewrites (`192.168.1` would become `192.168.0.1`).

### Differences from the spec

- None in behaviour. The fake box is `node:http` rather than Fastify (decision 14).
- The box's 429 text is `Rate limit exceeded, retry in 1 minute`; Sowel translates any 429 to the
  spec's text, as the table says.

### What the host program showed (for slices B to D)

- `POST /api/v1/system/sowel/pairing-code` needs `Content-Type: application/json` and a body
  (`{}` works); without them it answers 415. While the box is attached, it answers 409
  `Already attached to Sowel` and gives no code.
- On the Mac (loopback) the box's name is `solite` and its `Host` rule takes only
  `127.0.0.1:<port>` and `localhost:<port>`.
- While attached, a pairing with a wrong code answers 409, not 401: the « wrong code » case can only
  be seen on a detached box.
- The box's detach (its page, or `DELETE /api/v1/system/sowel`) closes Sowel's socket with 4001 at
  once: Sowel shows Detached within a second.
- The `connected` message carries `"version":"0.1.0"`, not the box's version: the version comes
  from the health.
- A fifth live client gets HTTP 503 `{"error":"Busy"}` before the upgrade.
- A frozen box (`kill -STOP` on the host program: no FIN, no ping) turned Unreachable after 43 s,
  then Connected 1 s after `kill -CONT`.
- `--data <dir>` keeps the host program's files (account, `sowel.json`) out of the Solite tree.
- The box's login and setup share one limit of 10 a minute: scripts must reuse a session.

### Left for the session with a real box

- The acceptance criterion « two annexes at once »: two host programs are one box for Sowel (same
  name `solite`); needs the real box plus the host program.
- A real box's address by name (`solite-xxxxxx.local` or `.lan`) from Sowel, and from Sowel in
  Docker (bridge network: `.local` names may not resolve; the IP always works).
- The box switched off at the plug (no FIN): Unreachable within 60 s on the real network.
- The box's own pages say « attached to <home name> » with the link back to Sowel (`url`).
- The Annexes page on a phone (only desktop captures were taken).
