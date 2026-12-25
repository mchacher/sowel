# Spec 241: Assistant API token

Follows spec 239 (intents). Used by the `sowel-matter` managed service (voice-assistant bridge).

## Context

An API token takes its owner's full role. A bridge that only has to read equipments and send intents could only hold an admin token, which can reconfigure everything.

## Goals

1. An API token can carry a **scope**. `null` = today's behaviour. `"assistant"` = equipments and intents only.
2. The restriction lives in one place, as an allowlist.

## Rules

1. Created with `POST /api/v1/me/tokens` and `{ scope: "assistant" }`, or by `AuthService.createAssistantToken(userId, name)` for the managed-services catalog.
2. An assistant token may call only: `GET /equipments`, `GET /equipments/:id`, `GET /zones`, `POST /equipments/:id/intent`. Any other route answers 403 `{ code: "token_scope" }`, including the token routes themselves. The match is on the route pattern the router chose, not on the raw path; no pattern (404) is refused. A scope this version does not know refuses every route.
3. A scoped token starts with `swa_` (a plain one with `swl_`). A `swa_` token whose row has no scope is refused.
4. On `/ws` it subscribes to `equipments` only and receives only `equipment.*` events, whatever its owner's role: no `system` event is delivered to it. Deleting the token closes its sockets (1008).
5. The owner's account still applies: a disabled owner invalidates the token; a role gate still runs after the allowlist.
6. `GET /health` answers it as an anonymous caller.
7. `GET /me/tokens` lists the `scope` (`null` or `"assistant"`).

## Not covered

- Per-equipment exposure in the core: every equipment with non-empty `intents` is readable and drivable by the token. The Matter service filters what it exposes.
- A UI to create scoped tokens.
- The `{{sowel.token}}` placeholder for managed-service templates (follow-up).
- A dedicated audit entry for intents: intents reach the Activity feed with the owner as user, like orders; the token is not named there.
