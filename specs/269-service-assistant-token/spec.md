# Spec 269: An assistant token for a service that calls Sowel

## Context

Spec 240 gives a `sowelApi` service Sowel's address; spec 241 added a restricted `swa_` token.
The Matter bridge `sowel-matter` needs one at install, without the admin copying it by hand.

## Requirements

- FR1: with `"sowelApi": true`, `env` and `files` templates may use `{{sowel.token}}` (never `provides`).
- FR2: it is an assistant token named `service: <instance name>`, owned by the admin who asked for
  the operation. Without a request user (restore, startup) or if that user is not active, the first
  active administrator owns it.
- FR3: it is made when the first container that uses it is created, and kept across recreate,
  reconfigure and update. A token that was deleted, lost its scope or whose owner is disabled is
  revoked and replaced the next time a container is made, which a start or a restart then does:
  its environment and files are written once. The owner's role does not matter:
  intents are open to standard users.
- FR4: it is revoked at uninstall, after a failed install, and when the entry stops using it.
  At uninstall, it is as soon as the container is gone, even if a volume cannot be removed.
  There is never more than one live token per instance, update rollbacks included.
- FR5: it never appears in instance views, revealed secrets or logs. A service that does not start
  has the end of its log told in the failure: the token and the passwords it was given are hidden
  there.
- FR6: a manual install makes no token: the placeholder is a marker to replace by hand.
- FR7: a container carries the id of its token (not the token) as a label. When Sowel starts, a
  container whose id is not the one in the database, after an older backup was restored beside it,
  is made again with a new token, and the token of the database is revoked.

## Limits

- A `seed` file is written once: a replaced token does not reach it.
- A token somebody deleted is replaced at the next start, restart or change of the service, not in
  the background.
- Renaming an instance alone does not rename its token.
