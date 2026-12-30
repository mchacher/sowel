# Access and security { #authentication-authorization }

Who may do what, how a session starts and ends, and what protects the server.
{ .sowel-lead }

## Accounts and sessions { #accounts-and-sessions }

| Subject               | How it works                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Roles**             | `admin`, then `standard`. The [API reference](../api-reference.md#roles-authorization) says which routes each one may use.                                                                                                                                                                              |
| **Passwords**         | bcrypt, cost 12                                                                                                                                                                                                                                                                                         |
| **Sessions**          | JWT signed with HS256. An access token lasts 15 minutes, a refresh token 30 days.                                                                                                                                                                                                                       |
| **API tokens**        | Prefix `swl_`, 32 random bytes, only the SHA-256 hash is stored. The older prefixes `wch_` and `cbl_` still work.                                                                                                                                                                                       |
| **Restricted tokens** | Prefix `swa_`. A scope cuts the token down to a list of routes, `SCOPE_ALLOWLISTS`, before the role is looked at: `assistant` reads equipments and sends intents (spec 241), `display` reads what a wall display shows and has no WebSocket (spec 274). A scope the server does not know opens nothing. |
| **First run**         | `POST /api/v1/auth/setup` creates the first administrator                                                                                                                                                                                                                                               |

**Every `/api/v1/*` route requires authentication**, by a global Fastify `onRequest` hook (spec 105). The public routes are the `PUBLIC_ROUTES` of `src/auth/auth-middleware.ts` (`/health`, `/auth/status`, `/auth/setup`, `/auth/login`, `/auth/refresh`, `/auth/mfa/verify`), the OAuth callbacks of plugins, and the visitor's routes of [shared access](#shared-access-spec-181). A new route is protected unless it joins them.

### Ending sessions { #session-revocation }

`verifyAccessToken` reads the account again at each HTTP request (issue #1305). A disabled or deleted account is refused, and the role that applies is the stored one, whatever the token says.

- **A password change** deletes the account's refresh tokens and raises `users.token_version`, which every access token carries as its `tv` claim. Older access tokens are then refused, and the caller gets a new pair.
- **A role change, a disable, or an MFA reset by an administrator** deletes the user's refresh tokens.
- **A WebSocket is checked when it connects**, so each of these also closes the user's open sockets, with code 1008 (issue #1307), whether they came with a JWT or an API token. The client connects again and gets the account as it is now, or 4001 when its token is refused.

## Two-factor authentication { #two-factor-authentication-spec-151 }

Spec 151. Each user may turn on a TOTP code (RFC 6238, `otplib`) in **My account > Security**. `MfaService` (`src/auth/mfa-service.ts`) handles the enrolment, the codes, 10 single-use backup codes (stored as SHA-256 hashes, and renewable) and the trusted devices.

```mermaid
flowchart TB
  accTitle: Login with a second factor
  accDescr: A login with the right password gives the session tokens when the account has no second factor or the device is trusted. Otherwise it gives an mfaToken, which only the route auth/mfa/verify accepts, with a TOTP or backup code, before the session tokens are given.
  login["POST /auth/login<br/>name and password"]
  ask{"Second factor needed?"}
  pending["mfaToken<br/>good for one route only"]
  verify["POST /auth/mfa/verify<br/>TOTP or backup code"]
  tokens["Access and refresh tokens"]:::key
  login --> ask
  ask -- "no, or trusted device" --> tokens
  ask -- yes --> pending --> verify --> tokens
```

- **The intermediate token opens nothing.** A `JwtPayload` has a `purpose`, `access` or `mfa_pending`, and `AuthService.verifyAccessToken()` refuses the second one on every protected route.
- **A trusted device** skips the second step at its next logins, with an opaque token of which the server keeps the hash. It lasts as long as the user chose, `UserPreferences.mfaTrustedDeviceDays` (1 to 90 days, 30 by default). A password change removes them all.
- **Guessing is limited** per user, beyond the limit per IP address. 10 wrong codes in 15 minutes, TOTP and backup codes together, answer `429` with `Retry-After` until the 15 minutes have passed, even for a right code. A success, or a restart, resets the count. The password step is deliberately not locked, since anyone could then lock the owner out.
- **A lost phone** has no recovery by email or SMS. An administrator can turn off another user's second factor (`DELETE /users/:id/mfa`). An administrator locked out runs `scripts/auth/reset-mfa.mjs <username>` through `docker exec`.
- **Tables**: `user_mfa_totp`, `user_mfa_backup_codes` and `mfa_trusted_devices` (migration `022_mfa_totp.sql`).

The full design is in [spec 151](https://github.com/mchacher/sowel/tree/main/specs/151-mfa-totp).

## WebSocket { #websocket-authentication-spec-105 }

`/ws` requires authentication (spec 105). A browser cannot add a header to a WebSocket, so it passes the token as a subprotocol, `Sec-WebSocket-Protocol: bearer.<token>`. Other programs may use `Authorization: Bearer <token>`.

| Close code | Meaning                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- |
| `4001`     | No token, or a refused one                                                                        |
| `4003`     | The `Origin` header is not in the allowed origins, or a restricted token's scope has no live feed |
| `1008`     | The user's sessions have just been ended                                                          |

## Headers { #security-headers-spec-105 }

`@fastify/helmet` sets a Content-Security-Policy that only allows scripts from the same origin, inline styles (for Tailwind) and WebSocket connections. It also sends `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and HSTS when the request came over HTTPS.

## Allowed origins { #cors-defaults }

`CORS_ORIGINS` is `http://localhost:3000,http://localhost:5173` by default. `*` is allowed and logs a warning at startup, two when `API_HOST` is not a loopback address.

## Shared access { #shared-access-spec-181 }

Spec 181. `src/shared-access/` lets someone without an account open a `gate` equipment for a while, with a code or a link. It is off by default (`sharedAccess.enabled`), and every one of its routes then answers like an unknown one.

- **One manager holds the rules.** `SharedAccessManager` serves the owner's routes (`/api/v1/shared-access/*`), the anonymous routes of the visitor's page (`/api/v1/shared-access/public/*`, also at `/access/api/*`) and the `deps.sharedAccess` given to plugins. None of them touches `SharedAccessStore` (SQLite, migrations `035` and `036`) directly.
- **A press is decided, then sent.** The decision looks at whether the access is revoked or on hold, its dates and hours, whether the gate is listed and armed, and the ceilings. The press then waits in the queue of its gate (`gate-queue.ts`: double presses, 15 s per order, 5 waiting at most) and goes through `EquipmentManager.executeOrder`, with the source `{ kind: "shared_access" }`. Inversion, value resolution, delivery follow-up and the activity feed come with it.
- **The visitor's page** is served from strings by `guest-page.ts`, at `/access/`, apart from the interface: strict CSP, `no-store`, no cookie. Failures count against one global budget that stops guessing (`guessing.ts`). Limiting the tries of one visitor is the reverse proxy's job.
- **Secrets.** Codes are kept in clear, because the owner reads them out over the phone. Link tokens are derived from `sharedAccess.linkSecret`, one per house, which the settings API never returns. Phone tokens are random. Only the hashes of the link and phone tokens are stored.

See also the [user guide](../../user/shared-access.md), the [API](../api-reference.md#shared-access-spec-181) and [spec 181](https://github.com/mchacher/sowel/tree/main/specs/181-shared-access).
