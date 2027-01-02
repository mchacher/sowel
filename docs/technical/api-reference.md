# API reference

Sowel exposes a REST API under `/api/v1/` and a WebSocket endpoint at `/ws`. All endpoints require authentication unless noted otherwise. Responses use JSON, compressed with gzip from 1 KB when the request accepts it (`Accept-Encoding: gzip`).

**Base URL**: `http://<host>:3000`

**Authentication**: Pass a JWT access token as `Authorization: Bearer <token>` header, or an API token as `Authorization: Bearer swl_<token>`. Both are checked against the account on every HTTP request: a disabled or deleted account is refused, and the role applied is the one currently stored. A WebSocket is checked once, when it connects; a password change, disable, role change or admin MFA reset closes the user's open sockets with code 1008, and the client should reconnect (4001 means the token is now refused).

## Authentication

Public endpoints, no auth required for `status` and `setup`.

| Method | Path                   | Description                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/v1/auth/status`  | Check if first-run setup is required. Returns `{ setupRequired: boolean }`.                                                                                                                                                                                                                                                                                                                      |
| `POST` | `/api/v1/auth/setup`   | Create the first admin user (first-run only). Body: `{ username, password, displayName, language? }`. Returns JWT tokens.                                                                                                                                                                                                                                                                        |
| `POST` | `/api/v1/auth/login`   | Authenticate. Body: `{ username, password, trustedDeviceToken? }`. Returns `{ accessToken, refreshToken }`, or `{ mfaRequired: true, mfaToken }` if the account has TOTP MFA enabled and `trustedDeviceToken` is absent/invalid (spec 151). Rate limited: 10 req/min per IP, and `429` + `Retry-After` after 10 wrong codes for the same account in 15 minutes (TOTP and backup codes together). |
| `POST` | `/api/v1/auth/refresh` | Refresh access token. Body: `{ refreshToken }`. Returns new token pair.                                                                                                                                                                                                                                                                                                                          |
| `POST` | `/api/v1/auth/logout`  | Invalidate refresh token. Body: `{ refreshToken }`. Returns 204.                                                                                                                                                                                                                                                                                                                                 |

Spaces around `username` are ignored at login. They are removed when an account is created (`/auth/setup` and `POST /api/v1/users`), and a username made only of spaces is refused with `400`. The password is always taken as typed.

## Two-factor authentication (MFA)

Spec 151: optional per-user TOTP (RFC 6238) second factor with single-use backup codes. Public endpoint (login second factor) plus authenticated self-service management under `/me/mfa`.

| Method   | Path                                     | Description                                                                                                                                                                                                                                                                     |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/auth/mfa/verify`                | **Public.** Completes login after an `mfaRequired` challenge. Body: `{ mfaToken, code, isBackupCode?, trustDevice? }`. Returns `{ accessToken, refreshToken, ... }`, plus `trustedDeviceToken` + `trustedDeviceExpiresAt` when `trustDevice` was set. Rate limited: 10 req/min. |
| `GET`    | `/api/v1/me/mfa`                         | Current MFA status: `{ enabled, confirmedAt, backupCodesRemaining }`.                                                                                                                                                                                                           |
| `POST`   | `/api/v1/me/mfa/totp/setup`              | Start (or restart) enrollment. Returns `{ secret, otpauthUrl, qrCodeDataUrl }`.                                                                                                                                                                                                 |
| `POST`   | `/api/v1/me/mfa/totp/confirm`            | Confirm enrollment. Body: `{ code }`. Returns `{ backupCodes: string[] }`: 10 codes, shown only once.                                                                                                                                                                           |
| `DELETE` | `/api/v1/me/mfa/totp`                    | Disable MFA. Body: `{ password, code, isBackupCode? }`. Requires a live password + code regardless of session trust. Returns 204.                                                                                                                                               |
| `POST`   | `/api/v1/me/mfa/backup-codes/regenerate` | Invalidate unused codes and issue 10 new ones. Body: `{ password, code, isBackupCode? }`. Returns `{ backupCodes: string[] }`.                                                                                                                                                  |
| `GET`    | `/api/v1/me/mfa/trusted-devices`         | List devices exempted from the MFA step at login.                                                                                                                                                                                                                               |
| `DELETE` | `/api/v1/me/mfa/trusted-devices/:id`     | Revoke a trusted device. Returns 204.                                                                                                                                                                                                                                           |

Trusted-device duration is a per-user preference: `mfaTrustedDeviceDays` in `PUT /api/v1/me/preferences`, 1-90 (default 30), clamped server-side.

!!! note

    An `mfaToken` returned by `/auth/login` is single-purpose (JWT `purpose: "mfa_pending"`) and is rejected by every other endpoint: it cannot be used as a normal `Authorization: Bearer` token.

## Roles & authorization

Two roles exist: `admin` and `standard`. Most reads (`GET`) are available to any
authenticated user, but not all: the sections tagged **(Admin)** below are
admin-only for reads too, because what they return is configuration and secrets
(the full backup, the server log, the settings map, broker credentials,
notification channel tokens, the user list). Those reads are gated by the route
that serves them, not by the global mutation gate, which only inspects
`POST/PUT/PATCH/DELETE`.

**All configuration mutations are admin-only** (spec 131): a
`standard` user gets `403 { "error": "Admin access required" }` on any
`POST/PUT/PATCH/DELETE` except the usage/personal allowlist below. Sections tagged
**(Admin)** require the admin role; the gate is fail-closed, so any mutating
endpoint not in the allowlist is admin-only.

**Standard write allowlist** (the only mutations a `standard` may perform):

| Method         | Path                                                                                                      | Purpose                          |
| -------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------- |
| POST           | `/api/v1/equipments/:id/orders/:alias`                                                                    | Actuate an equipment             |
| POST           | `/api/v1/equipments/:id/intent`                                                                           | Intent (spec 239)                |
| POST / DELETE  | `/api/v1/equipments/:id/timed-action`                                                                     | Timed action (spec 174)          |
| POST           | `/api/v1/zones/:id/orders/:orderKey`                                                                      | Zone command                     |
| POST           | `/api/v1/modes/:id/activate`, `/deactivate`                                                               | Switch the active mode           |
| POST           | `/api/v1/modes/:id/apply-to-zone/:zoneId`                                                                 | Apply a mode to a zone           |
| POST           | `/api/v1/recipe-instances/:id/actions`                                                                    | Fire a recipe action (#1211)     |
| PUT            | `/api/v1/ev-sessions/:id/attribution`                                                                     | Say which car charged (spec 191) |
| PUT            | `/api/v1/me`, `/api/v1/me/preferences`, `/api/v1/me/password`                                             | Own account                      |
| POST / DELETE  | `/api/v1/me/tokens[/:id]`                                                                                 | Own API tokens                   |
| POST / DELETE  | `/api/v1/me/mfa/totp/setup`, `/totp/confirm`, `/totp`, `/backup-codes/regenerate`, `/trusted-devices/:id` | Own MFA (spec 151)               |
| POST / DELETE  | `/api/v1/push/subscriptions`                                                                              | Own push subscription            |
| PATCH / DELETE | `/api/v1/push/subscriptions/:id`                                                                          | Own push device (spec 199)       |
| POST           | `/api/v1/auth/logout`                                                                                     | End own session                  |

An API token inherits its creator's role, so a standard-scoped token is subject to
the same gate (no privilege escalation).

**Modes are split between the two sides** (issue #912). _When_ a mode is on is
runtime state, changed several times a day, so a `standard` user may switch it.
What a mode _is_ (its name, its zone impacts, its actions) is configuration and
stays admin-only: `POST /api/v1/modes`, `PUT`/`DELETE /api/v1/modes/:id` and the
impact routes all return `403` for a non-admin.

A mode's impacts may include `recipe_toggle` and `recipe_params` actions, which
enable, disable or re-parameterise a recipe instance durably. A `standard` user
is refused these writes when asking for them directly, and deactivating the mode
does not undo them. This is deliberate: an admin authored the impacts, and the
standard user only chooses when they run. The same delegation already applies to the calendar and to a physical
button bound to a mode, neither of which carries a role.

## Current user (me)

Authenticated user's own profile and tokens.

| Method   | Path                     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/me`             | Get current user profile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `PUT`    | `/api/v1/me`             | Update display name. Body: `{ displayName }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `PUT`    | `/api/v1/me/preferences` | Update preferences (language, theme, `startupAnimation`, etc.). Body: `{ preferences }`, which replaces them all.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PUT`    | `/api/v1/me/password`    | Change password. Body: `{ currentPassword, newPassword }`. Ends every session of the account at once (refresh tokens deleted, access tokens issued before the change refused) and, when called with a session (JWT), returns a fresh `{ accessToken, refreshToken, expiresIn, user }` that the client must adopt. Called with an API token, it returns `{ success: true }` only, and the API token keeps working.                                                                                                                                                                                                                                                                           |
| `GET`    | `/api/v1/me/tokens`      | List own API tokens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`   | `/api/v1/me/tokens`      | Create API token. Body: `{ name, expiresAt?, scope? }`. Returns token string (shown only once). `scope: "assistant"` (spec 241) limits the token to `GET /equipments`, `GET /equipments/:id`, `GET /zones`, `POST /equipments/:id/intent` and the `equipments` WebSocket topic; `scope: "display"` (spec 274) limits it to `GET /equipments`, `GET /energy/battery-control`, `GET /energy/history`, `GET /energy/installation` and `GET /system/sunlight`, without WebSocket (closed with 4003). Anything else answers 403 `{ code: "token_scope" }`. A scoped token string starts with `swa_`. The owner's role still applies. The list returns each token's `scope` (`null` = full role). |
| `DELETE` | `/api/v1/me/tokens/:id`  | Revoke an API token. Returns 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Users (admin)

All user management routes require admin role.

| Method   | Path                    | Description                                                                                                                                                                                                                                       |
| -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/users`         | List all users.                                                                                                                                                                                                                                   |
| `POST`   | `/api/v1/users`         | Create user. Body: `{ username, password, displayName, role }`.                                                                                                                                                                                   |
| `PUT`    | `/api/v1/users/:id`     | Update user. Body: `{ displayName?, role?, enabled? }`. A role change or a disable ends all of that user's sessions. Returns 400 when it would disable your own account, or demote or disable the last enabled admin.                             |
| `DELETE` | `/api/v1/users/:id`     | Delete user. Cannot delete self or the last enabled admin (a disabled admin does not count). Returns 204.                                                                                                                                         |
| `DELETE` | `/api/v1/users/:id/mfa` | Force-disable another user's MFA (spec 151 FR6): recovery path when they lost both their TOTP device and backup codes. No challenge from the admin. Also ends all of that user's sessions, since the lost device may still hold one. Returns 204. |

## Devices

| Method   | Path                             | Description                                                                                                                                                                                                                                                                                                |
| -------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/devices`                | List all devices with current data and orders.                                                                                                                                                                                                                                                             |
| `GET`    | `/api/v1/devices/:id`            | Get device with data and orders.                                                                                                                                                                                                                                                                           |
| `PUT`    | `/api/v1/devices/:id`            | Update device. Body: `{ name?, zoneId?, measuresOnly?, removeOrderBindings? }`. `measuresOnly: true` (spec 263) stops its commands from being bound. While some are bound, it answers 409 with `equipments: [{ id, name }]` and writes nothing, unless `removeOrderBindings: true` confirms their removal. |
| `DELETE` | `/api/v1/devices/:id`            | Remove device. Returns 204.                                                                                                                                                                                                                                                                                |
| `GET`    | `/api/v1/devices/suggest`        | Suggest compatible devices for an equipment type. Query: `?type=<equipmentType>`.                                                                                                                                                                                                                          |
| `GET`    | `/api/v1/devices/battery-alerts` | Active low-battery alerts (spec 143). Returns a list of `BatteryAlert`.                                                                                                                                                                                                                                    |
| `GET`    | `/api/v1/devices/:id/raw`        | Get raw integration expose data for a device.                                                                                                                                                                                                                                                              |

A device its integration no longer announces is kept, `offline`, while an equipment uses it: it then carries `missingSince` (ISO 8601). A data or an order the device has not announced for a day carries `missing: true` (spec 265).

## Equipments

| Method   | Path                                   | Description                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/equipments`                   | List all equipments with bindings, current data, and derived `status` (see [Equipment status](#equipment-status-spec-116)). Optional `?type=<EquipmentType>` narrows to one type, or to several separated by commas (`?type=main_energy_meter,home_battery`, spec 274). `energy_meter` alone returns every sub-metered load; in a list it is the type itself. Unknown values are ignored. |
| `GET`    | `/api/v1/equipments/:id`               | Get equipment with bindings, current data, and derived `status`.                                                                                                                                                                                                                                                                                                                          |
| `POST`   | `/api/v1/equipments`                   | Create equipment. Body: `{ name, type, zoneId, icon?, description?, deviceIds?, channels?, invertDirection? }`. With `deviceIds`, the devices are bound in the same transaction. See [Devices of an equipment](#equipment-devices).                                                                                                                                                       |
| `PUT`    | `/api/v1/equipments/:id`               | Update equipment. Body: `{ name?, type?, zoneId?, icon?, description?, enabled? }`.                                                                                                                                                                                                                                                                                                       |
| `PUT`    | `/api/v1/equipments/:id/devices`       | Give an equipment other devices (admin). Body: `{ deviceIds, channels?, invertDirection? }`. Returns the equipment. See [Devices of an equipment](#equipment-devices).                                                                                                                                                                                                                    |
| `DELETE` | `/api/v1/equipments/:id`               | Delete equipment. Returns 204.                                                                                                                                                                                                                                                                                                                                                            |
| `POST`   | `/api/v1/equipments/:id/orders/:alias` | Execute an equipment order. Body: `{ value }`. Unless the order is typed `json`, `value` is a string, number, boolean or empty, or, on an on/off (boolean or enum) order, the timed composite `{ <order key>: <value>, on_time?, off_wait_time? }` (seconds); anything else answers 400 and nothing is sent to the device.                                                                |
| `POST`   | `/api/v1/equipments/:id/intent`        | Say what you want, the core picks the orders. Body: `{ intent, value? }`. See [Intents](#intents-spec-239).                                                                                                                                                                                                                                                                               |

### Devices of an equipment (spec 267) { #equipment-devices }

`POST /api/v1/equipments` with `deviceIds` and `PUT /api/v1/equipments/:id/devices` bind an equipment as the creation form does, in one transaction: an error changes nothing. The answer lists the bindings made. Read the aliases there: a light has `state` whatever its module calls it.

`channels` gives the channel wanted of a device that has several: `{ "<deviceId>": "power2" }`. A channel the device does not have answers 400, and the error lists those it has. A type that takes no channel (a heater, a valve, a sensor) answers 400 too. Without a channel, Sowel takes the first one that is free, or the first one if none is:

- A channel is free while one of its commands is. On a two-channel dimmer, a light that only switches channel 1 leaves its brightness free, so a dimmable light created next gets channel 1 again. Name the channel, or read it in the answer.
- A pool heat pump listens to the relay of the filtration pump: the one a `pool_pump` switches, or the first one.

- **Settings are not bound** (`power_on_behavior`, `child_lock`). Add one with `POST /api/v1/equipments/:id/order-bindings` if you need it.
- **Without `channels`**, what the form does not know how to use is bound too, under its own key: a clamp beside a relay, a module without categories, the orders and the measures of the plug behind a heater or a valve. A gate on a cover's module gets its open and close order as `command`. Before 1.109 it could be the position: a number sent to `command` no longer sets it, send it to the order that carries the position (`position`, `shutter_position`). A module with two motors gives no `command`, since nothing says which one is the gate: use the order of the motor. With `channels`, even empty, you get exactly what the form gives.
- `POST` ignores an unknown device. `PUT` answers 404 for it, 400 when the devices give nothing this equipment can use, and 409 on an equipment of a Solite.
- `PUT` replaces every binding, so custom aliases and history choices are lost.

Before 1.109, `POST` bound every point of every device under the device's own key, the settings and all the channels included. Chargers, vehicles, machines, media players and pilot-wire heaters already had the names of their contract. Equipments created that way keep their bindings.

### Intents (spec 239)

An order needs the alias and the value of the device behind the equipment. An intent says what you want, and the core picks the orders and applies the safety rules. Same permissions as an order (standard users allowed), and the Activity feed shows it as one.

`GET /api/v1/equipments` and `GET /api/v1/equipments/:id` carry `intents`, what the equipment accepts now and the values each one takes:

```json
"intents": [
  { "intent": "turn_on" },
  { "intent": "turn_off" },
  { "intent": "toggle" },
  { "intent": "set_setpoint", "min": 16, "max": 30, "step": 0.5, "unit": "°C" },
  { "intent": "set_mode", "values": ["heat", "cool", "off"] }
]
```

```json
POST /api/v1/equipments/eq-living-room-ac/intent
{ "intent": "set_setpoint", "value": 21 }

200 OK
{ "result": "sent", "orders": [{ "alias": "setpoint", "value": 21 }] }
```

| Intent                          | `value`                                          | Equipment types                                                                                          |
| ------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `turn_on`, `turn_off`, `toggle` | none                                             | lights, `switch`, `water_heater`, `water_valve`, `pool_pump`, `ev_charger`, `media_player`, `thermostat` |
| `open`, `close`, `stop`         | none                                             | `shutter`, `awning`, `door`, `window`, `pool_cover`, `gate`                                              |
| `set_position`                  | 0 to 100 %, 100 is open (extended for an awning) | `shutter`, `awning`, `door`, `window`, `pool_cover`                                                      |
| `set_brightness`                | 0 to 100 %, whatever the lamp's own scale        | `light_dimmable`, `light_color`                                                                          |
| `set_setpoint`                  | a temperature, within `min` and `max`            | `thermostat`, `pool_heat_pump`                                                                           |
| `set_mode`                      | one of `values`                                  | `thermostat`, `heater` (`comfort`, `eco`…), `vmc` (`off`, `v1`, `v2`)                                    |

An equipment only announces what its orders can do. A number is rounded to the nearest `step`.

The answer is 200 whatever the outcome, and `result` says which:

| `result`  | Meaning                                                                      | Other fields       |
| --------- | ---------------------------------------------------------------------------- | ------------------ |
| `sent`    | The orders went out                                                          | `orders`           |
| `noop`    | The gate is already where you asked                                          |                    |
| `refused` | Sowel sent nothing                                                           | `reason`           |
| `failed`  | At least one of `orders` did not go through; the device may still have acted | `reason`, `orders` |

| `reason`                | With      | When                                                                                   |
| ----------------------- | --------- | -------------------------------------------------------------------------------------- |
| `unsupported`           | `refused` | The equipment does not have this intent                                                |
| `disabled`              | `refused` | The equipment is disabled                                                              |
| `invalid_value`         | `refused` | `value` is missing, not expected, of the wrong type or outside what `intents` declares |
| `confirmation_required` | `refused` | Opening this gate asks for a confirmation, which an intent cannot give                 |
| `state_unknown`         | `refused` | The gate is moving, or its sensors are offline, silent or disagree                     |
| `impulse_lock`          | `refused` | This gate got an impulse less than 60 s ago                                            |
| `unreachable`           | `failed`  | The integration or the device did not take the order                                   |
| `invalid_order`         | `failed`  | The core rejected the order: the equipment's bindings need a look                      |

An order that failed because its integration was down is sent again if the integration is back within 5 minutes, as for any order. A gate impulse never is, nor a media player's key or volume (spec 256).

400 on a malformed body (unknown intent, `value` neither a number nor a string), 404 on an unknown equipment.

**On and off** always send the explicit value, never `TOGGLE`: `toggle` sends the opposite of the known state, an unknown one counting as off. A light with several channels is switched as one light, on when one of them is; a channel whose device is offline does not count, unless all are (spec 266).

**Gates** driven by a single impulse get it only when the known state says it moves them the requested way, so they need a state sensor. After an impulse from any source (tile, recipe, order), another one through an intent waits 60 s. The lock starts with the order, holds if the send fails and survives a restart. A gate whose trigger has its own open and close values takes them directly.

A disabled equipment and one that belongs to an [annex](#annexes-spec-230) announce no intent.

### Timed actions (spec 174)

The engine itself handles "act now, revert after N minutes", without a recipe. The action is dispatched immediately through the ordinary order path, and the engine keeps the **revert** to send and the instant to send it. The revert survives a restart, and a deadline that passed while the engine was down is honoured once the integration of the equipment is connected again.

| Method   | Path                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/timed-action` | Act now, revert at the deadline. Body: `{ alias, value, revertValue, durationMs }`, or empty to arm what the equipment is configured for. Returns the armed action, which carries `stepIndex` and `nextDurationMs` (spec 178). **Spec 178**: with a `durationStepsMs` ladder configured, a further press climbs to the next step and a press past the last one answers `{ "disarmed": true }`: the deadline is dropped and nothing is dispatched. |
| `DELETE` | `/api/v1/equipments/:id/timed-action` | End the window early. `?revert=true` sends the revert now; without it the deadline is simply dropped. 404 when nothing is armed, 503 on `?revert=true` while the integration is not connected (nothing is sent, the deadline stays).                                                                                                                                                                                                              |

```json
POST /api/v1/equipments/eq-gate/timed-action
{ "alias": "command", "value": "OPEN", "revertValue": "CLOSE", "durationMs": 900000 }

200 OK
{
  "alias": "command",
  "value": "OPEN",
  "revertValue": "CLOSE",
  "expiresAt": "2026-09-01T14:32:00.000Z",
  "armedAt": "2026-09-01T14:17:00.000Z",
  "armedBy": "u-1"
}
```

The rules:

- **One per equipment.** Arming the _same_ action again moves the deadline and dispatches nothing: "open again", from somebody looking at an open gate, means "give me more time". A different alias or value replaces the window and is dispatched.
- **A hand-revert ends it.** The mirror binding reporting the revert value disarms the window and sends nothing at the deadline.
- **A revert that failed on its way alarms and stops.** It is never replayed: the engine cannot know whether sending it again would put the equipment back or act on it a second time.
- **An action that got no answer is still put back**, for it may have been carried out. The call answers `502` after 65 s (sooner for an annex) and says so. Arming again sends the action again, except on an equipment with `requireConfirmation`. An impulse is the exception: a second one could open a gate that never opened, so nothing is armed and an alarm asks to check it.
- **One order at a time.** Arming, or ending with `?revert=true`, while an action or its revert still waits for its answer returns `409` and sends nothing.
- **A revert whose integration is not connected waits.** Nothing was sent, so the deadline stays, across restarts too, and `timedAction` keeps its past `expiresAt`. The revert goes out once the integration connects. After a minute an alarm says so; it ends with the revert.
- **A late impulse needs the gate's word.** When the deadline was missed, a command that toggles goes out only once the contacts of the gate confirm it is still open: every contact has reported since the outage, then again a minute or more later (the first report may be a cached state). Closed, the window ends and nothing is sent. Without a contact, the engine alarms and stops. An impulse is never sent to a gate that reports closed, on time either.
- **An [annex](#annexes-spec-230)'s equipment is the exception.** Its orders never wait: a deadline missed while its link is down alarms and stops.
- `durationMs` is between 10 s and 24 h. An action and its revert **may carry the same value**: a sliding gate on a sequential impulse is opened and closed by one command.
- **Not every equipment can be armed.** It must carry the order and a state reading tied to it (the order's own alias, or a reading in `on_off_state`, `opening_state`, `lock_state`, `appliance_state`). Without one, a revert done by hand could never end the window, so the call is refused with `400 TimedCommandNotEligible`.
- **`value` and `revertValue` follow the order value rule** of `POST /equipments/:id/orders/:alias`, and both are checked when the action is armed: a revert the order would refuse answers 400 then, rather than failing at the deadline.
- **An empty body arms the equipment's own configuration** (`timedCommand`), so a surface does not have to restate three values it does not own: `POST /equipments/:id/timed-action` with `{}`. `409` when nothing is configured.
- `GET /equipments` and `GET /equipments/:id` carry `timedAction` while a window is running, with `expiresAt` as an ISO-8601 instant, and `timedCommand` when one is configured.

`PUT /api/v1/equipments/:id` accepts `localProduction` (spec 195, migration `041`): negative power on that power-only submeter is local production. Its integrated energy then keeps the positive part as `energy` (the by-usage slice) and writes the negative part as a separate `production` series, added to the house's solar in the self-consumption split. Refused with `400 LocalProductionNotApplicable` on a `main_energy_meter` / production type and together with `separateSupply`, checked on the resulting state, and with `400 LocalProductionNotPowerOnly` on a meter that reports its own energy counter.

**Home battery** (spec 258). `POST /api/v1/equipments` with `type: "home_battery"` and `deviceIds` binds one power: that of a meter among the devices (category `power`), else the battery's own (`battery_power`). It answers 400 when none gives a power, and 409 when the house already has an enabled battery or when another equipment reads the meter. A meter's power is bound as `battery_power`, with that category. `invertDirection`, there and in `PUT`, turns the sign of the power in everything the API returns; the device keeps its own. Binding the battery's meter to another equipment, or the reverse, answers 409 too. The meter's energy counter counts as the meter when the device has no other power; on a clamp with several powers, each is judged alone. A battery that takes a power setpoint also gets `battery_setpoint`, reading and order (spec 273). The order is Sowel's own: sending it answers 403.

`PUT /api/v1/equipments/:id` accepts `family` (spec 208, migration `045`): one of `lighting`, `openings`, `climate`, `water`, `energy`, `sensors`, or `null` to clear it. Only a `switch` carries one (a plug that drives a radiator is `climate`); a non-null family on any other resulting type is refused with `400 FamilyNotApplicable`, and a switch retyped to something else loses it. `GET` returns it only when set.

`PUT /api/v1/equipments/:id` accepts `cameraNotify` (spec 251, migration `056`): `{ kinds?, throttleMs? }` to tell every subscribed device of what a camera detects, or `null` to stop. `kinds` is taken from `person`, `animal`, `vehicle`, `movement`, `throttleMs` (0 to 24 h) applies to each kind apart; an absent field takes its default, every kind the camera reports and five minutes. Refused with `400` on another type, on a camera that reports no detection, or none of these kinds. `GET` returns it when set, and on a camera that can detect `cameraDetection`: its `kinds` and its `last` detection (`{ value, at }` or `null`).

`PUT /api/v1/equipments/:id` accepts `trackOrderOutcome` (`true` / `false`, or `null` for the type's default: on for `gate` and `door`, off for `shutter`, `awning` and `window`; spec 188 O10, migration `038`). It accepts `type`. The server checks that the type exists, and refuses what a creation refuses (spec 267): 409 for a second main or production meter, 400 or 409 for a home battery without a power or on a meter already used. The edit form offers a change only between `shutter`, `awning`, `door` and `window` (specs 190 and 257), whose bindings stay valid. Zone aggregated data carries `doorsOpen` / `doorsTotal` for `door` equipments (spec 190) and `windowsOpen` / `windowsTotal` for `window` equipments (spec 257).

`PUT /api/v1/equipments/:id` accepts `timedCommand` and validates it against the equipment's own bindings, so a configuration naming an order the equipment does not carry is refused when it is saved, before it can fire:

```json
PUT /api/v1/equipments/eq-gate
{ "timedCommand": { "alias": "command", "value": null, "revertValue": null, "durationMs": 900000 } }
```

`null` clears it. An absent key leaves it untouched.

### Bindings with nothing behind them (spec 265)

An entry of `dataBindings[]` or `orderBindings[]` carries `missing` when what it is bound to is no longer announced:

- `"device"`: the integration no longer announces the device. The device is `offline` and an order to it fails with `Device "…" is no longer announced by its integration`. It raises the alarm of an offline device, and is never sent again on its return.
- `"key"`: the device has not announced this value or this order for a day, and the value has not arrived since. The binding still works as before: a value that arrives is used, an order is sent.

The field is absent the rest of the time.

### A light on several modules (spec 266)

`POST /equipments/:id/orders/:alias` drives the one binding it names. To switch a light bound to several modules as a whole, send an intent (`turn_on`, `turn_off`, `toggle`) or a zone order, or one order per binding of category `toggle_power`, as the interface does.

An entry of a light's `orderBindings[]` carries `ofPlug: true` when it is the relay of a plug that meters the light: a device that measures and neither dims nor colours, beside one that dims or colours, or beside a relay that measures nothing. The interface and the recipe helpers do not count it as a module. When it is the light's first `toggle_power` order, they send that order alone, as for a light with one device. Zone orders and intents drive it in every case. The field is absent the rest of the time.

An entry of `dataBindings[]` of category `on_off_state` carries `ofMeter: true`, and comes after the others, when its device is in measures only (spec 263) and another device switches the equipment and says whether it is on: it is not the state of the equipment. The alias does not change. To read whether an equipment is on, take the first entry of that category, not the one named `state`. The field is absent the rest of the time.

`allLightsBrightness` takes its value on the scale of each light's first dimmer. The light's other dimmers get the same proportion of their own.

### Equipment status (spec 116)

`GET /equipments` and `GET /equipments/:id` include two derived fields:

- `status: "online" | "degraded" | "offline"`: computed in memory from the backing devices' `status` and the freshness of streaming bindings.
  - `offline`: every bound device is `offline`, OR the equipment has no device bindings.
  - `degraded`: at least one device is `offline`, OR at least one streaming binding (`power`, `temperature`, etc.) has not been refreshed within its category timeout. A device's own `battery` and internal `temperature_device` are not judged on freshness (#1242): they arrive with other events or on change only, so their age says nothing about the equipment. Neither is a `setpoint` (#1724): it is a stored choice and can stay the same for days.
  - `online`: everything healthy.
- `statusReason?: { offlineDevices: string[]; offlineDeviceIds?: string[]; staleBindings: string[]; offlineSince: string | null }`: present only when status ≠ `online`. Used by the UI tooltip.

Each entry of `dataBindings[]` also gains `stale: boolean`. Only streaming categories ever flip to `true`; event-based categories (motion, contact_door, action, on_off_state, shutter_position, etc.) are always `false`.

Bindings in the `power` category also carry `freshnessBudgetMs: number` (spec 175): how old that reading may be and still be drawn as a live measurement. It is `clamp(2.5 x cadence, 120 s, 30 min)`, where the cadence is the median interval between the source's recent arrivals, or failing that the polling interval its integration declares. The equipment's type plays no part. A meter streaming at 1 Hz therefore carries 120 000 and a cloud poller on a 300 s cycle carries 750 000. The field is absent when the engine could not resolve it (a source that has not reported since the last restart, on an integration that declares no interval); a client reading it must then fall back to 10 minutes, never treat the reading as unbounded. On an `energy_production_meter` reading exactly `0`, the age counts from the latest arrival among this reading and the `energy` increment of the same device, as long as that increment is under 1 Wh (#1736): panels at rest publish no new power, but their meter still counts. `status` and the `stale` flag of the binding follow the same rule.

### Data bindings

| Method   | Path                                              | Description                                                                                                                                                                           |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/data-bindings`            | Add a DataBinding. Body: `{ deviceDataId, alias }`.                                                                                                                                   |
| `PATCH`  | `/api/v1/equipments/:id/data-bindings/:bindingId` | Say what a temperature or a humidity measures (spec 245). Body: `{ category }`, a category of the same kind, or `null` for the default. Returns 204; 400 for another kind of reading. |
| `DELETE` | `/api/v1/equipments/:id/data-bindings/:bindingId` | Remove a DataBinding. Returns 204.                                                                                                                                                    |

### Order bindings

| Method   | Path                                               | Description                                                                                                |
| -------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/order-bindings`            | Add an OrderBinding. Body: `{ deviceOrderId, alias }`. 409 when the device is in measures only (spec 263). |
| `DELETE` | `/api/v1/equipments/:id/order-bindings/:bindingId` | Remove an OrderBinding. Returns 204.                                                                       |

### Camera media proxy (spec 133)

Introduced with the `camera` equipment type. A camera plugin resolves a
`camera_snapshot_url` / `camera_stream_url` device data value (which may be
a LAN-local address the plugin alone can reach); these routes fetch that
URL server-side and stream the bytes back to the authenticated client. The
browser never learns the camera's real address or the plugin's upstream
credentials. No plugin code runs on this path: it is a plain HTTP proxy over
whatever URL is currently bound.

The address itself never leaves the server, whatever the role: some vendors
serve the picture to anyone who has it. Wherever the API or the WebSocket
carries one of these two values, a client reads `"[private]"` instead. A value
that is not set stays `null`, so a client can still tell whether the camera has
a picture to offer.

| Method | Path                                                   | Description                                                                                                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/v1/equipments/:id/camera/snapshot`               | Current still frame. Binary passthrough of the upstream `Content-Type`. `width` (480 or 960) asks for a JPEG thumbnail; when none can be made, the full picture comes instead. `maxAge` (0 to 60 seconds, 0 by default) accepts a picture Sowel already has; `X-Picture-Age` gives its age in seconds (spec 253).        |
| `GET`  | `/api/v1/equipments/:id/camera/stream`                 | Live stream. HLS manifests are rewritten to route segments through the sub-resource proxy below; other content types are passed through as-is (e.g. MJPEG).                                                                                                                                                              |
| `GET`  | `/api/v1/equipments/:id/camera/stream/segment?u=<ref>` | Sub-resource proxy for HLS segments/child playlists referenced by a rewritten manifest. `u` is the opaque reference written in the manifest: 400 for anything else, or for a reference made before Sowel restarted. It must resolve to the same origin as the camera's current `camera_stream_url` value: 403 otherwise. |

**Access depends on the bindings, and the server enforces it:**

- `404` if the equipment doesn't exist, or if the requested category (`camera_snapshot_url` / `camera_stream_url`) isn't bound on it, even when the underlying device technically exposes it. Binding a category is how an admin opts a specific camera into a specific feature (see [Equipments guide](../user/equipments.md#cameras)).
- `400` if the equipment isn't of type `camera`.
- `409` if the category is bound but the equipment's derived `status` is `offline`, or the bound value is empty.
- `502` if the upstream fetch fails or returns a non-2xx status.

No separate auth scheme: these routes sit behind the same JWT/API-token middleware as every other `/api/v1/*` route.

### The submeter role (`?role=submeter`)

`GET /api/v1/equipments?role=submeter` returns the consumption submeters, ordered clamps first, then metering relays, then other metered loads, each group by name, so a fixed-capacity client truncating the list keeps the meters that matter. `?type=energy_meter` is honoured as the same role for the energy display's older firmware.

Each entry carries an extra field, which only this role and the [home battery](#the-home-battery-reading) have:

| Field                 | Meaning                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `powerReadingCurrent` | `true` when the `power` reading may be drawn as a live measurement, `false` when it may not (the reading is older than its freshness budget, or the equipment is offline), `null` when there is no numeric `power` reading to judge. |

A client must consult it before drawing a segment. A reading past its budget is no longer a live measurement, and nothing in the value shows it: a stale `0 W` looks exactly like an appliance that is off. The budget is the binding's own `freshnessBudgetMs`, derived from the cadence that source reports at (spec 175), so a meter is judged against its own behaviour rather than against a constant chosen for its equipment type (issues #744, #832 and #883).

Offline equipments stay in the list on purpose, so a client can render an "offline since" row, and they answer `false`: their last reading is not a live measurement however recent it is.

The verdict comes from `classifyPowerReading` in `src/shared/reading-freshness.ts`, and the web UI's Live breakdown calls the same function, so the two surfaces cannot answer differently about one appliance.

### The home battery reading

In `GET /api/v1/equipments`, with or without `?type=home_battery`, a `home_battery` equipment (spec 258) carries `powerReadingCurrent` too. No other equipment does, and `GET /api/v1/equipments/:id` does not have it. It judges the binding of category `battery_power`, whichever device the power comes from. Read at 09:20 UTC, the battery of this example has been silent for eight minutes:

| Value   | Meaning                                                                                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `true`  | The power may be drawn as a live measurement.                                                                                                                                            |
| `false` | It may not: older than the `freshnessBudgetMs` of its binding, never dated, dated in the future, read on an offline device, contradicted by the other meters, or beyond 100 kW, a fault. |
| `null`  | The battery has no numeric power reading, whatever its status.                                                                                                                           |

```json
{
  "id": "3f0c…",
  "type": "home_battery",
  "status": "online",
  "dataBindings": [
    {
      "alias": "battery_power",
      "category": "battery_power",
      "value": 1850,
      "lastUpdated": "2026-12-28T09:12:04Z",
      "freshnessBudgetMs": 120000
    }
  ],
  "powerReadingCurrent": false
}
```

A client that works out the house's consumption must leave the battery out when the value is not `true`, as the Live page does. A battery that repeats `0 W` at rest is current; one that stopped talking at `0 W` is not. When the power comes from a separate meter, that meter alone decides: offline, it makes the value `false` although the equipment is only `degraded`; while it reports, the value stays `true` even if the battery's own device is offline, and only the level is lost.

The bindings of a `home_battery` say why, on every equipment route, and only then:

| Field                 | Meaning                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deviceOffline: true` | The device this reading comes from is offline.                                                                                                                                                    |
| `contradicted: true`  | On the power: the other meters say that it is false (`HomeBatteryWatch`), whether the surplus arbiter is on or off. It counts for nothing.                                                        |
| `suspect: true`       | On the power: it has not moved for an hour while a production meter is silent or stuck, so nothing proves it false. Only the surplus arbiter does without it: `powerReadingCurrent` stays `true`. |

The WebSocket event `equipment.home_battery.changed` (`equipmentId`) says that one of the first two has changed: read the equipment again.

The rule is `readHomeBattery` in `src/shared/home-battery-contract.ts`, read by the Live page, the surplus arbiter and the stored energy too. The last two differ on one point: they keep the last power of an offline device for two minutes at most.

## Zones

| Method   | Path                                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/zones`                      | List all zones as a tree structure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET`    | `/api/v1/zones/:id`                  | Get zone with children.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `POST`   | `/api/v1/zones`                      | Create zone. Body: `{ name, parentId?, icon?, description?, displayOrder? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PUT`    | `/api/v1/zones/:id`                  | Update zone. Body: `{ name?, parentId?, icon?, description?, displayOrder? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `DELETE` | `/api/v1/zones/:id`                  | Delete zone. Returns 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PUT`    | `/api/v1/zones/reorder`              | Reorder sibling zones. Body: `{ parentId, orderedIds }`. Returns 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET`    | `/api/v1/zones/aggregation`          | Get aggregated data for all zones (temperature, motion, lightsOn, etc.).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST`   | `/api/v1/zones/:id/orders/:orderKey` | Execute zone-level order (e.g. `allLightsOff`, `allShuttersClose`, `allWindowsClose`, `allHeatersMode`). `allWindowsOpen` / `allWindowsStop` / `allWindowsClose` reach `window` equipments only, never shutters (spec 257). Body: `{ value? }`, which follows the order value rule of `POST /equipments/:id/orders/:alias`; a refused value counts as an error for that equipment. `allHeatersMode` takes a heater mode (`comfort`, `comfort_minus_1`, `comfort_minus_2`, `eco`, `frost_protection`, `off`); any other value answers 400 and nothing is sent. |

## Modes

| Method   | Path                                      | Description                                                                                           |
| -------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/modes`                           | List all modes with details.                                                                          |
| `GET`    | `/api/v1/modes/:id`                       | Get mode with impacts and state.                                                                      |
| `POST`   | `/api/v1/modes`                           | Create mode. Body: `{ name, icon?, description?, group? }`.                                           |
| `PUT`    | `/api/v1/modes/:id`                       | Update mode. Body: `{ name?, icon?, description?, group? }` (`group: null` or `""` leaves the group). |
| `DELETE` | `/api/v1/modes/:id`                       | Delete mode. Returns 204.                                                                             |
| `POST`   | `/api/v1/modes/:id/activate`              | Activate mode.                                                                                        |
| `POST`   | `/api/v1/modes/:id/deactivate`            | Deactivate mode.                                                                                      |
| `POST`   | `/api/v1/modes/:id/apply-to-zone/:zoneId` | Apply mode impacts to a specific zone.                                                                |

### Zone mode impacts

| Method   | Path                                 | Description                                                           |
| -------- | ------------------------------------ | --------------------------------------------------------------------- |
| `GET`    | `/api/v1/zones/:zoneId/mode-impacts` | Get mode impacts for a zone.                                          |
| `PUT`    | `/api/v1/modes/:id/impacts/:zoneId`  | Set zone impact actions. Body: `{ actions: ZoneModeImpactAction[] }`. |
| `DELETE` | `/api/v1/modes/:id/impacts/:zoneId`  | Remove zone impact. Returns 204.                                      |

### Mode triggers

| Method | Path                         | Description                                 |
| ------ | ---------------------------- | ------------------------------------------- |
| `GET`  | `/api/v1/modes/:id/triggers` | Get button bindings that trigger this mode. |

## Calendar

| Method   | Path                                  | Description                                            |
| -------- | ------------------------------------- | ------------------------------------------------------ |
| `GET`    | `/api/v1/calendar/profiles`           | List all calendar profiles.                            |
| `GET`    | `/api/v1/calendar/active`             | Get the active profile with its slots.                 |
| `PUT`    | `/api/v1/calendar/active`             | Set the active profile. Body: `{ profileId }`.         |
| `GET`    | `/api/v1/calendar/profiles/:id/slots` | List slots for a profile.                              |
| `POST`   | `/api/v1/calendar/profiles/:id/slots` | Add a slot. Body: `{ days, time, modeActions }`.       |
| `PUT`    | `/api/v1/calendar/slots/:slotId`      | Update a slot. Body: `{ days?, time?, modeActions? }`. |
| `DELETE` | `/api/v1/calendar/slots/:slotId`      | Delete a slot. Returns 204.                            |

## Recipes

### Recipe definitions

| Method | Path                        | Description                                    |
| ------ | --------------------------- | ---------------------------------------------- |
| `GET`  | `/api/v1/recipes`           | List available recipe definitions (templates). |
| `GET`  | `/api/v1/recipes/:recipeId` | Get recipe definition with slots and i18n.     |

A definition carries `icon` (a Lucide name) when its package manifest declares one (spec 198); the key is absent otherwise.

### Recipe instances

| Method   | Path                                   | Description                                                                                                                                                 |
| -------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/recipe-instances`             | List all active recipe instances.                                                                                                                           |
| `POST`   | `/api/v1/recipe-instances`             | Create instance. Body: `{ recipeId, params }`.                                                                                                              |
| `PUT`    | `/api/v1/recipe-instances/:id`         | Update instance params. Body: `{ params }`.                                                                                                                 |
| `DELETE` | `/api/v1/recipe-instances/:id`         | Stop and delete instance. Returns 204.                                                                                                                      |
| `POST`   | `/api/v1/recipe-instances/:id/enable`  | Enable a disabled instance.                                                                                                                                 |
| `POST`   | `/api/v1/recipe-instances/:id/disable` | Disable (pause) a running instance.                                                                                                                         |
| `POST`   | `/api/v1/recipe-instances/:id/actions` | Send an action to a running recipe. Body: `{ action, payload? }`. Open to `standard` users (allowlisted, #1211); the other instance routes stay admin-only. |
| `GET`    | `/api/v1/recipe-instances/:id/log`     | Get execution log. Query: `?limit=50`.                                                                                                                      |

## Dashboard

| Method   | Path                              | Description                                                                             |
| -------- | --------------------------------- | --------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/dashboard/widgets`       | List all dashboard widgets ordered by display order.                                    |
| `POST`   | `/api/v1/dashboard/widgets`       | Create widget (admin). Body: `{ type, equipmentId?, zoneId?, family?, label?, icon? }`. |
| `PATCH`  | `/api/v1/dashboard/widgets/:id`   | Update widget label, icon, or config (admin). Body: `{ label?, icon?, config? }`.       |
| `DELETE` | `/api/v1/dashboard/widgets/:id`   | Delete widget (admin). Returns 204.                                                     |
| `PUT`    | `/api/v1/dashboard/widgets/order` | Reorder widgets (admin). Body: `{ order: string[] }`.                                   |

Widget bodies are schema-validated (issue #597). `type` is `"equipment"` or `"zone"`, and it decides what else is required: `equipmentId` for the first, `zoneId` plus `family` (one of `lights`, `shutters`, `awnings`, `windows`, `heating`, `sensors`) for the second. A malformed body answers `400 { "error": "..." }`.

Some behaviours are not obvious:

- A referenced equipment or zone that does not exist answers **400**, not 404. This route has always returned that status.
- Unknown fields in the body are ignored rather than rejected.
- `label` and `icon` accept a string or `null`; `config` is any object, and `null` clears it. A `PATCH` with no body at all is a no-op that returns the widget unchanged.

Two inputs that used to be accepted now answer 400. Both used to fail silently: a non-string `label` was stored verbatim, and `PUT /order` accepted any array, so `{ "order": [1, 2] }` matched no row and answered `{ "ok": true }` having reordered nothing.

## Charts

| Method   | Path                 | Description                               |
| -------- | -------------------- | ----------------------------------------- |
| `GET`    | `/api/v1/charts`     | List saved chart configurations.          |
| `GET`    | `/api/v1/charts/:id` | Get a chart configuration.                |
| `POST`   | `/api/v1/charts`     | Create chart. Body: `{ name, config }`.   |
| `PUT`    | `/api/v1/charts/:id` | Update chart. Body: `{ name?, config? }`. |
| `DELETE` | `/api/v1/charts/:id` | Delete chart. Returns 204.                |

## Energy

| Method   | Path                                                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/energy/status`                                | Energy module status (available, sources, `tariffConfigured`). Spec 123: `tariffConfigured` is `true` iff at least one of `prices.hp` / `prices.hc` is > 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`    | `/api/v1/energy/installation`                          | What an energy display scales itself on (spec 274), for any signed-in caller, without a price: `{ subscribedKva, solarPeakWc, solarMaxW }`. `solarPeakWc` is the declared peak power of all the enabled production meters, `solarMaxW` the most those panels really give in a year, from their orientation and the house's location, rounded to 100 W. Each is `null` when unknown; both solar values are `null` as long as one production meter has no solar profile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`    | `/api/v1/energy/history`                               | Query energy history. Query: `?period=day&date=2026-01-15`. Periods: `day` (24 hourly buckets, 23 or 25 the day the clock changes), `week` (7 daily buckets Mon-Sun), `month` (28-31 daily buckets), `year` (12 monthly buckets). Always returns N points; empty buckets are zero-filled (`hp = hc = prod = autoconso = injection = 0`). Bucket boundaries align with the server's local TZ (`TZ` env, defaults to `Europe/Paris`). HP / HC are summed per bucket from InfluxDB's pre-split `energy_hp` / `energy_hc` series. **Spec 123**: each point and the totals also carry `cost_hp` / `cost_hc` / `cost_total` (€, 4 decimals), computed at read time from the current `TariffPrices`. Per-point cost is raw consumption × price; totals cost is grid-side (autoconso-subtracted) × price. When no tariff is configured every cost field is 0. **Spec 195**: `prod` also sums the `production` series of every submeter (written only while flagged `localProduction`, kept after unflagging; already inside `autoconso` / `injection`). **Spec 258**: a bucket measured with a home battery also carries `battery_to_house` (Wh the battery gave the house), `battery_charged` (Wh that charged it, sun and grid), `battery_from_grid` (the part bought), `grid_hp` / `grid_hc` (the measured import) and `cost_grid_hp` / `cost_grid_hc` (its €), the two shares by tariff (`battery_to_house_hp` / `_hc`, `battery_from_grid_hp` / `_hc`: the fields above are their sums) and their price, `cost_battery_to_house` and `cost_battery_from_grid` (€); the totals carry `total_battery_to_house`, `total_battery_from_grid` and its share of `total_hp` and `total_hc`, `total_battery_from_grid_hp` / `_hc`. `total_hp` / `total_hc` and the totals' cost are then the measured import, so consumption minus `autoconso` is no longer what was bought. The fields are absent, not 0, from a bucket or a period without a battery.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`    | `/api/v1/energy/by-usage`                              | Per-submeter consumption time series for the same period buckets as `/energy/history` (same N-points-per-period and zero-fill semantics). Query: `?period=day&date=2026-01-15`. Returns one series per submeter `energy_meter` plus an `other` residual (`max(0, total - Σ submeters)`) and per-equipment totals. **Spec 123**: each `SubmeterSeries` carries a `cost` (€) and `totals` adds `costByEquipment` / `otherCost` / `totalCost` (€). **Spec 202**: costs are priced point by point, each bucket at the main meter's blended €/kWh of that bucket (`cost_total / ((hp + hc) / 1000)` of the matching `/energy/history` point), so a meter that only runs off-peak costs the off-peak price; `totalCost` is the sum of the main meter's point costs. Before spec 202 one period-blended rate was applied to every series. When there is no main meter or no consumption, every cost field is 0. **Spec 179**: an equipment flagged `separateSupply` (via `PUT /api/v1/equipments/:id`) leaves `submeters`, Σ, `other` and every cost field, and comes back in an optional `separateSupply: SubmeterSeries[]`: raw series, `cost` fixed at 0, key omitted when no equipment carries the flag. **Spec 196**: every series also carries `colorIndex` (integer), its place in the eight-colour series palette (`colorIndex % 8`): sorted by id across `submeters`, then continuing across `separateSupply`. `color` is unchanged: the same hex as before spec 196, from the same index (`#60A5FA`, `#34D399`, `#F87171`, `#A78BFA`, `#22D3EE`, `#FB7185`, `#FBBF24`, `#818CF8`); the Sowel UI paints from `colorIndex` instead, so the colour follows the theme.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET`    | `/api/v1/energy/bilan`                                 | **Spec 200**: the Energy Bilan (Costs page) in one read. Query: `?period=day\|month\|year&date=2026-11-10` (400 on another period, 404 without a main meter, 503 without InfluxDB). Returns `bill` (`total`, `hp`, `hc`: the grid-side € of `/energy/history` totals), `avoided` (€ that self-consumed solar would have cost, each point's self-consumed Wh at that point's blended price) and `selfConsumedWh`; `points[]` with `paidHp`, `paidHc`, `avoided` per bucket (year view: `previousYearBill`, null when that month is not covered); `comparison` (`days`: average bill of the 7 previous days with data; `month`: `projectedBill` from day 3 of the current month and `previousYearBill`; `year`: the fully elapsed months with data on all days but two in both years, `months` as `YYYY-MM`, `bill`, `previousYearBill`), or null; `usage[]` (`id`, null for other, `name`, `colorIndex`, `wh`, `paid`, `avoided`, sorted by `paid`; each meter split per point); `arbiter` (`enabled`, `since`, `measured`: `none`/`partial`/`full`, `solarWh`, `avoided`, `loads[]`); `tariffConfigured`, `prices` (**spec 202**: those in force on the last day of the period, today for a period still running), `hasProduction`. **Spec 202**: `arbiter.avoided` is priced at read time from the Wh the meter booked in peak and off-peak, with the prices in force on each row's day; what was booked in euros before migration 044 is added as booked. **Spec 205**: `fee` (`total` € unrounded, `days` counted from the period start to the earlier of its end and today, `daysWithoutFee`, `kva` of the last day counted), each day at its version's `fixedFeeYear` over the length of its year; null on the day view, for a period still to come, and when no counted day has a fee. `priceSpans[]` (`from`, `to` as `YYYY-MM-DD`, `hp`, `hc`, `fixedFeeYear`, `kva`): the versions in force over the period, oldest first, clamped to it. **Spec 207**: `energy` (`gridHpWh`, `gridHcWh`: the Wh bought from the grid, the `total_hp` / `total_hc` of `/energy/history`; `solarWh`: the self-consumed solar, each point clamped to its consumption; `consumedWh`: grid plus `solarWh`), and each `comparison` carries the grid Wh of its € figures: `days` `averageGridWh` (same days as `averageBill`), `month` `projectedGridWh` (same pace, null with `projectedBill`) and `previousYearGridWh` (null with `previousYearBill`) and `comparable` (both months have data on all days but two, the year view's rule), `year` `gridWh` and `previousYearGridWh` (same months). **Spec 258**: with a home battery, `batteryAvoided` (€ it saved, net of what was paid to charge it from the grid, so it can be negative), `points[].batteryAvoided`, `energy.batteryWh` and `energy.batteryFromGridWh` (the part of the grid Wh that charged it, left out of `consumedWh`), split by tariff in `energy.batteryFromGridHpWh` / `batteryFromGridHcWh`: `gridHpWh` less the first is what the house took from the grid at peak. `bill.total + avoided + batteryAvoided` is the value of what the house used. In `usage[]`, `avoided` covers the sun and the battery, and the charge bought from the grid belongs to no row. Absent without a battery. |
| `GET`    | `/api/v1/settings/energy/tariff`                       | Get the tariff configuration: `schedules` (HP/HC slots) and `prices`. **Spec 202**: `prices` are those of the tariff version in force today. **Spec 204**: `summer` (`{ from, to, schedules }`) when a seasonal schedule is stored; `schedules` is then the winter one. Admin only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PUT`    | `/api/v1/settings/energy/tariff`                       | Update the HP/HC schedule. Body: `{ schedules, summer?, prices? }`. **Spec 204**: the body is the whole schedule, so a body without `summer` stores a single schedule for the whole year. `summer.schedules` is required, `summer.from` and `summer.to` (first and last day of summer, `MM-DD`, inclusive) default to `04-01` and `10-31`; `from` after `to` answers `400`. **Spec 202**: `prices` is optional; when sent, it edits in place the version in force today (or creates the first one), as this route always repriced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET`    | `/api/v1/settings/energy/tariff/versions`              | **Spec 202**: the dated price versions, oldest first: `id`, `startDate` (local `YYYY-MM-DD`, `null` for the first version, open backwards), `prices` (`hp`, `hc`, €/kWh incl. tax), `fixedFeeYear` (€/year, nullable), `kva` (nullable), `origin` (`migration`, `manual`), `createdAt`, `updatedAt`. Admin only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST`   | `/api/v1/settings/energy/tariff/versions`              | **Spec 202**: add a version. Body: `{ startDate, prices: { hp, hc }, fixedFeeYear?, kva? }`. The first version ever created is stored without a start date. `201` with the version; `400` for a date that is not a real `YYYY-MM-DD` day, a price outside 0 to 5 €/kWh, a negative fee or a power not above 0; `409` when a version already starts on that date.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `PUT`    | `/api/v1/settings/energy/tariff/versions/:id`          | **Spec 202**: edit a version (same body). A `startDate`, `fixedFeeYear` or `kva` left out keeps its stored value; `null` clears the fee or the power. The version without a start date keeps none. `404`, `400`, `409` as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `DELETE` | `/api/v1/settings/energy/tariff/versions/:id`          | **Spec 202**: delete a dated version. **Spec 203**: a version that came from the price file (`origin` `file:…`) has its date set aside, so the next read does not propose it again. `409` for the version without a start date, `404` when unknown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET`    | `/api/v1/settings/energy/contract`                     | **Spec 202**: the current contract: `supplier` (`edf-tarif-bleu`, `other`), `contractType` (`hphc`, `base`), `kva` (nullable), `autoUpdate` (**spec 203**: follow the price file; always `false` for `other`). Before one is saved: `other`, `hphc` when the schedule has an off-peak slot (`base` otherwise), the power of the latest version. Admin only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `PUT`    | `/api/v1/settings/energy/contract`                     | **Spec 202**: save the contract (`supplier`, `contractType` and `kva` required, `kva` above 0 or `null`; `autoUpdate` optional, `true` by default for a supplier of the price file). Returns it. **Spec 203**: a read of the price file is started in the background. The contract itself prices nothing: it is what a price source will match on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET`    | `/api/v1/settings/energy/price-file`                   | **Spec 203**, where the daily read of the electricity price file stands: `following` (the contract's supplier is in the file, `autoUpdate` is on, a power is set), `lastCheckAt`, `lastSuccessAt`, `error` (why the last read failed, or `null`), `latestStartDate` (latest price the file holds for the contract), `noPriceForContract`, `pending[]` (prices waiting for confirmation, newest first: `contractType`, `kva`, `startDate`, `hp`, `hc`, `fixedFeeYear`), `dismissedCount`. Admin only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST`   | `/api/v1/settings/energy/price-file/check`             | **Spec 203**: read the price file now. A period published since the last read, that follows the existing versions and moves the peak price by less than 30 %, is added by itself (`origin: "file:<supplier>"`); every other new price is held in `pending`. Returns the status. A failed read changes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST`   | `/api/v1/settings/energy/price-file/apply`             | **Spec 203**: add held prices. Body: `{ startDates: string[] }`. Returns `{ created: TariffVersion[], status }`. `400` when a date is not pending; nothing is created then.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST`   | `/api/v1/settings/energy/price-file/dismiss`           | **Spec 203**: set held prices aside for this contract. Body: `{ startDates: string[] }`. Returns the status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST`   | `/api/v1/settings/energy/price-file/restore-dismissed` | **Spec 203**: propose again the prices set aside for the contract in force. Returns the status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET`    | `/api/v1/energy/arbiter`                               | Capacity arbiter read model. `loads[]` is the one state model since spec 165: one entry per flexible load with `state` (`granted` / `granted-idle` / `pending` / `unmanaged` / `suspended` / `idle`), `watts`, `needW` and `shortfallW`, plus `engageAtIso` on a covered pending claim serving its engage hold (#1262) (a modulating claim, spec 185, adds `modulation` `{minW, maxW, stepW}` and, while granted, `budgetW`). Alongside it: `enabled`, `state` (`degraded` when the grid meter, or the home battery when there is one, is silent), `availableSurplusW` (**spec 258**: battery power minus grid power, equal to the export without a battery), `battery` (**spec 258**: `null` without a home battery, else `{ equipmentId, name, rank, powerW, level, fresh, contradicted }`; `rank` is its line among the flexible loads, from 1, `powerW` is positive while charging, `powerW` and `level` are `null` when unknown, `contradicted` is true when the other meters contradict its power, which then counts for nothing (`fresh` is false); the battery is never in `loads`), `productionDetected`, `dormant`, `engageMarginW`, `engageHoldS`, `journal`, `surplusSeries`. `grants`, `pending`, `suspensions` and `idle` are **deprecated**, superseded by `loads`. The journal is a bounded ring (200 entries), persisted since spec 147, and carries no prices. Any authenticated user.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET`    | `/api/v1/energy/battery-control`                       | Spec 273: how Sowel runs the home battery. `enabled`, `available` and `missing` (`battery`, `order`, `level`, `meter`, `reversed`, or `null`), `reason` (`following`, `peak-only`, `min-level`, `nearly-empty` (its cells are low, it gives less), `low-voltage` (they are empty), `self-charge` (it charges by itself), `full-charge` (from the grid, to 100 %), or why it is at rest: `meter-silent`, `battery-silent`, `level-silent`, `contradicted`, `other-controller`, `refused`; `null` while off), `setpointW` (positive to charge), `limits` `{minW, maxW}`, `batteryId`, `settings`, `cells` `{minV, maxV}` (its lowest and highest cell, `null` when it gives none), `accepts` `{dischargeW, chargeW}` (both positive), `fullCharge` `{lastAt, dueAt, missed}` (ISO dates; `dueAt` is `null` when it is due at once or never, `missed` when the last one was given up before 100 %) and `offPeakHours`. The settings are written with `PUT /api/v1/settings`, under `energy.batteryControl.`: `enabled`, `maxDischargeW`, `maxChargeW`, `minLevel`, `minCellVoltage` (2.90 to 3.30 V), `discharge` (`always` or `peak`), `fullChargeDays` (`7`, `14`, `30` or `never`); a value outside the limits answers 400. The WebSocket event `energy.battery_control.changed` `{reason}` tells when to read again. Any authenticated user.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST`   | `/api/v1/energy/arbiter/resume/:equipmentId`           | Spec 140: lift a manual-override suspension immediately ("resume control now", FR-6). Admin only. 404 when the equipment has no active suspension.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET`    | `/api/v1/energy/arbiter/metrics`                       | Spec 158: daily arbiter metrics over `?from=YYYY-MM-DD&to=YYYY-MM-DD` (inclusive, defaults to the last 30 days, span clamped to the 400-day retention rather than rejected). Returns `{ from, to, home[], loads[], estimates[] }`. Per load and per local day: `grants`, `revokes`, `shortCycles` (grants revoked inside `minOnS + releaseHoldS`), `grantedS`, `pendingS`, `unmanagedS`, `suspendedS`. Per day at home level: `exportWh`, `importWh`, `waitingExportWh` (export while a load was claiming it: the arbiter's own miss), `idleClaimableExportWh` (export while a _deferrable_ load was idle: a scheduling opportunity, not a failure), `samples` (coverage: a day well below 288 is a day the instance was down). **Spec 258**: with a home battery, `exportWh` and `importWh` are the two halves of the balance (battery power minus grid power), so a charge counts as export and a discharge as import, and what the battery was charging is left out of `waitingExportWh` and `idleClaimableExportWh` for a load ranked below it. `estimates` names the fields that are derived rather than measured. Empty payload with a 200 when the arbiter never ran. Any authenticated user.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

`PUT /api/v1/settings/energy/tariff` is schema-validated (issue #597). `schedules[].days` are integers 0 to 6, `schedules[].slots[]` need a non-empty `start` and `end` plus a `tariff` of `hp` or `hc`, and `prices`, when present (spec 202 made it optional), carries numeric `hp` and `hc` from 0 to 5. `summer` (spec 204) takes the same `schedules` shape, and `from`/`to` must match `MM-DD` and name a day that exists (`04-31` is refused, `02-29` accepted). With `summer`, `schedules` (the winter) must not be empty. A malformed body answers `400 { "error": "..." }`; unknown fields are ignored. Two inputs that used to be accepted are now refused, because neither made sense and nothing said so: a fractional weekday, which `getDay()` can never equal, and a non-string slot bound such as `5` or `true`.

The `PUT` needs no admin check of its own because it is absent from the standard write allowlist, so the global fail-closed role gate refuses a non-admin first. The `GET` beside it carries one, because that gate covers only mutating methods.

## EV charge sessions

Spec 191. One session per plug-in on an `ev_charger`, with its energy split into grid peak, grid off-peak and solar (the car served last by the sun), its cost frozen at the prices of each 5-minute window, and the vehicle it belongs to. Every authenticated role may read, and may set the attribution.

| Method | Path                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/ev-sessions`                 | Sessions of one month, newest first. Query: exactly one of `chargerId` (every session of that charger) or `vehicleId` (the sessions attributed to that vehicle), and `month=YYYY-MM` (local, default this month). Returns `{ sessions: EvChargeSession[] }`: energy, `gridHpWh` / `gridHcWh` / `solarWh`, **spec 258** `batteryWh` (from the home battery, priced 0, absent when it gave nothing; not the car's own `batteryStart` / `batteryEnd`), `costHpEur` / `costHcEur` / `costEur` (`null` without a tariff; **spec 202**: computed at read time from the session's grid Wh, at the prices in force on the day it started), `attribution` (`pending`, `vehicle`, `unattributed`, `other`), `attributionSource` (`auto`, `manual`), `attributionReason`, and `candidates` (every vehicle known when the session opened, with whether it was seen charging and its battery from the level just before the start to the highest one). |
| `GET`  | `/api/v1/ev-sessions/summary`         | A vehicle's month: `vehicleId` (required), `month`. Totals and split (`batteryWh` as above), `homePriceEurPerKwh`, `kWhPer100km` (measured), `eurPer100km`, or `eurPer100kmUnavailable` (`plug-in-hybrid`, `no-home-session`, `not-learned`, `too-few-km`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`  | `/api/v1/ev-sessions/current`         | Spec 192: a vehicle's sessions in progress: `vehicleId` (required). The open sessions, and the closed ones still in their grace period, that would go to this vehicle: attributed to it by hand while open, or given to it by the automatic attribution run now on their evidence. Returns `{ sessions: EvChargeSession[] }`, newest first. Empty when no car or several cars match.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT`  | `/api/v1/ev-sessions/:id/attribution` | Body `{ "target": "vehicle", "vehicleId": "…" }`, `{ "target": "other" }` (a guest) or `{ "target": "unattributed" }`. Final: automatic attribution never changes it again. Open to `standard` users (allowlisted). 400 for a vehicle that is not an `electric_vehicle`, 404 for an unknown session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

A vehicle is marked plug-in hybrid (no cost per 100 km) with `PUT /api/v1/equipments/:id` and `{ "plugInHybrid": true }` (admin). Spec 193: a charger names its usual vehicle with `{ "usualVehicleId": "<electric_vehicle id>" }`, or `null` to clear it (admin; 400 on another type or an id that is not a vehicle). It breaks a tie between several matching cars, `attributionReason` `usual-vehicle`, after the measured signals of spec 194: `power-match` (the car's own `charge_power` agrees with the charger's power) and `energy-match` (its battery rise × learned energy per point fits the session's energy).

Live updates on the `energy` WebSocket topic: `energy.ev_session.updated` (`{ session }`, at most once per 5-minute window per open session, and at close and attribution) and `energy.ev_session.deleted` (`{ sessionId, chargerId }`, a session under 0.1 kWh dropped at close).

## History

| Method | Path                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/history/status`                           | History module status (connected, historized bindings count, stats).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET`  | `/api/v1/history/retention`                        | Retention and downsampling status for all InfluxDB buckets/tasks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET`  | `/api/v1/history/bindings/:equipmentId`            | List historize settings for an equipment's data bindings, with `enumValues` on an enum. Data a recipe publishes (spec 214) is listed with `virtual: true`, always historized.                                                                                                                                                                                                                                                                                                                                                          |
| `PUT`  | `/api/v1/history/bindings/:equipmentId/:bindingId` | Set historize flag. Body: `{ historize }` (null, 0, or 1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET`  | `/api/v1/history/zone/:zoneId`                     | Room history (specs 231, 235): every historized series of the equipments of the zone and of its sub-zones, each with its `zoneId` (power only from submeters; a thermostat gives its run state, `on_off_state`, and its mode, always as `operation_mode`), over `from`/`to` (default the last 24 h, at most 7 days, not before the raw retention; 400 otherwise), with `nights` and `offline`. Raw up to 26 h, hourly means beyond (states always raw; one with nothing recorded there gives its current value since its last change). |
| `GET`  | `/api/v1/history/sparkline/zone/:zoneId/:category` | Zone-level 24h sparkline data (e.g. temperature trend).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET`  | `/api/v1/history/sparkline/:equipmentId/:alias`    | Equipment-level 24h sparkline data.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET`  | `/api/v1/history/:equipmentId`                     | List historized aliases for an equipment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET`  | `/api/v1/history/:equipmentId/:alias`              | Query time-series data. Query: `?from=-24h&to=&aggregation=auto`. Aggregations: `raw`, `1h`, `1d`, `auto`. At `1h` and `1d`, `rain` (mm) and `energy` (Wh) are sums per hour or local day, stamped at its start, of the hours that start in the range (a range that starts within a day can begin with part of it); other numbers are means, stamped at the end of the hour or UTC day.                                                                                                                                                |

## Integrations (admin)

Admin-only routes for managing device integration plugins.

| Method   | Path                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/integrations`             | List all integrations with status, settings, and device counts. `statusDetail`, when present, is the plugin's reason for not being connected. **Spec 243**: `connection` (how it is presented: name, group, `kind`, texts and limits of its settings), `lastSeen` (the last time one of its devices answered), `latestVersion` when a newer one is published, `sources` (where it takes each requirement from), `missing` (required ones it has not, unless its devices answer) and `serviceIssues` (every managed service at fault, the first to fix first). |
| `POST`   | `/api/v1/integrations/:id/start`   | Start an integration (it is stopped first, so a running one is restarted rather than duplicated).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `POST`   | `/api/v1/integrations/:id/stop`    | Stop an integration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST`   | `/api/v1/integrations/:id/restart` | Restart an integration (stop + start).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`   | `/api/v1/integrations/:id/refresh` | Force a data refresh (integrations with `supportsRefresh`). 500 with the reason when it fails.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET`    | `/api/v1/integrations/:id/pairing` | Whether new devices are let in: `{ open, secondsLeft, joining, networks? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST`   | `/api/v1/integrations/:id/pairing` | Lets new devices in. Body `{ seconds?, network? }`: 254 s by default and at most, the first network by default. Answers with the state.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DELETE` | `/api/v1/integrations/:id/pairing` | Stops letting new devices in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

The pairing routes are for admins, and for an integration with `supportsPairing`. Refusals carry a `code`: `pairing_unsupported` (400), `not_connected` (409), `pairing_failed` (502, with the reason).

## Plugins (admin)

Admin-only routes for third-party plugin management.

| Method | Path                             | Description                                                                                                                                                                                                                                                 |
| ------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/plugins`                | List installed plugins.                                                                                                                                                                                                                                     |
| `GET`  | `/api/v1/plugins/store`          | List available plugins (registry entries + personal sources, each with a `tier`). **Spec 243**: an integration carries `settings`, `requires` and `connection`.                                                                                             |
| `POST` | `/api/v1/plugins/store/refresh`  | Read the registry and the releases of the personal sources from GitHub now. `?auto=true` skips it when GitHub answered less than 10 minutes ago (spec 249). Returns `{ count, source, checkedAt, skipped }`; `source: "local"` means GitHub did not answer. |
| `GET`  | `/api/v1/plugins/sources`        | List personal plugin sources (spec 136), see below.                                                                                                                                                                                                         |
| `POST` | `/api/v1/plugins/sources`        | Add a personal source. Body: `{ repo }` (public GitHub `owner/repo`).                                                                                                                                                                                       |
| `POST` | `/api/v1/plugins/sources/remove` | Remove a personal source. Body: `{ repo }`. Installed plugins are kept.                                                                                                                                                                                     |
| `POST` | `/api/v1/plugins/install`        | Install from GitHub. Body: `{ repo, confirmed?, expectedSha256? }`.                                                                                                                                                                                         |
| `POST` | `/api/v1/plugins/:id/update`     | Update a plugin. Body: `{ confirmed?, expectedSha256? }` (personal packages only).                                                                                                                                                                          |
| `POST` | `/api/v1/plugins/:id/uninstall`  | Uninstall a plugin.                                                                                                                                                                                                                                         |
| `POST` | `/api/v1/plugins/:id/enable`     | Enable a plugin (loads and starts it).                                                                                                                                                                                                                      |
| `POST` | `/api/v1/plugins/:id/disable`    | Disable a plugin (stops and unloads it).                                                                                                                                                                                                                    |

A personal source is `{ repo, addedAt, releaseStatus, latestVersion? }`, in the list and in the answer to an addition. `releaseStatus` is what GitHub last said: `available`, `none` (404, no release yet), `no_package` (a release without a `sowel-*.tar.gz` asset), `unavailable` (refusal, server or network error) or `not_checked` (not asked yet, just after a start). `latestVersion` is the latest known version: it stays present with `unavailable` when an earlier lookup found one. Reading the list asks GitHub again after 1 hour, or 10 minutes after a failed lookup; `store/refresh` without `auto` asks at once (issue #1686).

The plugin bodies are schema-validated (issue #597). `repo` must carry the `owner/repo` shape when **adding a personal source** and when **installing**: it is interpolated into a `api.github.com/repos/<repo>` URL and joined onto the plugin directory, so its shape is a security boundary. Removal only needs a non-empty key, since it is a lookup against what is already stored. On the two `sources` routes `repo` is trimmed before it is checked, so a paste with a trailing newline still works, and a non-string `repo` there now answers 400 where it used to crash the handler with a 500 (install already answered 400).

`confirmed` and `expectedSha256`, on install and update, accept their own type or `null`, `null` meaning absent as it always did. A value of the wrong type is now refused: `"confirmed": "true"` used to install as though confirmed, because the flag was only read for truthiness, which silently defeated the confirmation step. A body that is not an object is refused on update, where it used to be destructured into nothing and update anyway.

Every write here is admin-only, enforced before validation so a non-admin sending a malformed body still learns it is not allowed. `GET /api/v1/plugins/:id/oauth/callback` is the exception and carries no session at all: the OAuth provider redirects to it. It is bound to the admin's click instead: `GET /plugins/:id/oauth/url` sets a random single-use `state` (10 minutes, replacing any `state` the plugin put in its URL) and the callback refuses anything else with `?oauth_error=state`, before the plugin is called.

!!! note "Confirmation handshakes (409)"

    `install` and `update` answer `409` when an explicit confirmation is required:

    - `CommunityPluginConfirmationRequired` (spec 089): registry plugin from a non-official owner. Retry with `confirmed: true`.
    - `PersonalPluginConfirmationRequired` (spec 136): plugin from a personal source. The response carries `{ repo, owner, version, sha256 }` computed from the actual tarball. Retry with `confirmed: true` and `expectedSha256` set to the approved hash: the re-downloaded tarball must match it, and the hash is then pinned for future integrity checks.

## Settings (admin)

Admin-only key-value settings store (used for integration config, home settings, etc.).

| Method | Path               | Description                                                                                                                                                                                                                                                                            |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/settings` | Get all settings.                                                                                                                                                                                                                                                                      |
| `PUT`  | `/api/v1/settings` | Update settings. Body: key-value object `{ "key": "value", ... }`. **Spec 243**: `400` with `code: "invalid_setting"` and `settings: [{ key, reason, limit? }]` (`number`, `min`, `max`, `pattern`) when a new value is outside the limits its integration declares; nothing is saved. |

## Shared access (spec 181)

Let someone who is not a Sowel user open a gate for a while. Off by default: while the
`sharedAccess.enabled` setting is not `"true"`, **every route below answers exactly what an unknown
route answers**, public ones included, so the feature cannot be probed from outside: the owner's
routes and the page (`/access/*`) answer `404`; the public API (`/api/v1/shared-access/public/*`)
answers an anonymous caller `401`, as any unknown `/api` route does, and a caller sending a `Bearer`
header gets the auth middleware's own answer, the same as on any unknown `/api` route. User guide:
[Shared Access](../user/shared-access.md).

Settings (through `PUT /api/v1/settings`): `sharedAccess.enabled`, `sharedAccess.publicBaseUrl`
(the host the invitations point to), `sharedAccess.publicPath` (default `/access/`). The per-house
secret the link tokens are derived from, `sharedAccess.linkSecret`, is never returned by
`GET /api/v1/settings` and cannot be written through `PUT /api/v1/settings`.

### Owner routes (admin only, reads included)

| Method   | Path                                                         | Description                                                                                                                                                                                           |
| -------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/shared-access/state`                                | `SharedAccessState`: accesses (codes in clear, invitation links), gates with their armed switch, profiles, plugins a profile can be granted to.                                                       |
| `GET`    | `/api/v1/shared-access/journal?accessId=&limit=`             | Openings, refusals and changes, newest first. Kept a year, at most 50 000 lines.                                                                                                                      |
| `POST`   | `/api/v1/shared-access/accesses`                             | `{ label, gates: [{ equipmentId, value? }], withCode?, validFrom?, validUntil?, timeWindows? }`; a window is `{ from, to, days? }`, `days` ISO weekdays 1–7, none = every day. `201` with the access. |
| `PATCH`  | `/api/v1/shared-access/accesses/:id`                         | Same fields. On an access made by a plugin: `label`, `gates`, `timeWindows`, and `earlyOpenAt` / `extendedUntil`, which may only widen its dates.                                                     |
| `POST`   | `/api/v1/shared-access/accesses/:id/{suspend,resume,revoke}` | Hold, resume, revoke.                                                                                                                                                                                 |
| `POST`   | `/api/v1/shared-access/accesses/:id/code`                    | `{ cutPhones }`: a new code (when it has one) and a new link; the phones kept or cut off.                                                                                                             |
| `GET`    | `/api/v1/shared-access/accesses/:id/phones`                  | `{ phones: [{ id, platform, tag, firstSeenAt, lastSeenAt }] }`: `platform` is `iphone`, `ipad`, `android`, `mac`, `windows` or `other`.                                                               |
| `DELETE` | `/api/v1/shared-access/accesses/:id/phones/:phoneId`         | `204`: cuts that phone only. `404 unknown_phone`.                                                                                                                                                     |
| `DELETE` | `/api/v1/shared-access/accesses/:id`                         | `204`. `422 still_live` unless revoked or ended.                                                                                                                                                      |
| `GET`    | `/api/v1/shared-access/equipment/:id`                        | `{ armed, people }` for a gate's panel.                                                                                                                                                               |
| `PUT`    | `/api/v1/shared-access/equipment/:id`                        | `{ armed }`: the gate's armed switch.                                                                                                                                                                 |
| `GET`    | `/api/v1/shared-access/profiles`                             | `{ profiles }`.                                                                                                                                                                                       |
| `POST`   | `/api/v1/shared-access/profiles`                             | `{ name, gates?, validFrom?, validUntil?, timeWindows?, withCode?, pluginId? }`.                                                                                                                      |
| `PATCH`  | `/api/v1/shared-access/profiles/:id`                         | Same fields.                                                                                                                                                                                          |
| `DELETE` | `/api/v1/shared-access/profiles/:id`                         | `204`. `422 default_profile` for the default one. The accesses made from it keep their gates.                                                                                                         |
| `GET`    | `/api/v1/shared-access/app`                                  | `{ name, customIcon, version }`: the visitor's page on a home screen.                                                                                                                                 |
| `PUT`    | `/api/v1/shared-access/app`                                  | `{ name?, icons?: { "180", "192", "512": base64 PNG } \| null }`: `400 invalid_app` unless each is a PNG of its size, 256 KiB at most.                                                                |

Dates are ISO 8601, or `YYYY-MM-DDTHH:MM` read on the house's clock; `null` clears. Time windows are
`[{ "from": "08:00", "to": "20:00" }]`, not crossing midnight, not overlapping on a day they share. A
window may add `"days": [5]` (ISO weekdays, 1 = Monday … 7 = Sunday); without it, it is every day.

Errors are `{ "error": "<code>", "message": "..." }`: `no_gate`, `unknown_gate` (404),
`unsupported_equipment` (422, not a `gate`), `no_command`, `invalid_value`, `label_required`,
`end_before_start`, `window_crosses_midnight`, `windows_overlap`, `invalid_days`, `shorten_refused`, `still_live`,
`revoked` (409), `default_profile`, `not_found` (404).

### Public routes (the visitor's phone)

Outside authentication, **with no per-IP rate limit**: behind a reverse proxy it would be one limit
for the whole internet. Served twice, under `/api/v1/shared-access/public/*` and under the page as
`/access/api/*`, so an alias host rewriting everything to `/access/` needs no second rule. The
phone's token is sent as `Authorization: Bearer <token>`.

| Method | Path       | Description                                                                                                                                                                                                                                                           |
| ------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/enrol`   | `{ code }` or `{ link }` → `{ token, session }`. `401 unknown_code`, `410 ended`, `429 too_many`, `409 too_many_phones` (50 phones already set up on the access).                                                                                                     |
| `GET`  | `/session` | `{ label, status, gates, activeAt, nextOpeningAt, validUntil, travelS, presses }`, never the gate's state, except the `expected` / `outcome` of this phone's own tracked press (spec 188, amends spec 181 R4.16); `presses` are this phone's own. `401` when unknown. |
| `POST` | `/open`    | `{ gate }` → `{ ok: true, outcome?, expected?, windowS? }`, or `409 { ok: false, reason, activeAt?, nextOpeningAt? }`.                                                                                                                                                |
| `GET`  | `/share`   | `{ url, qr }`: the invitation link and its QR code as a `data:image/svg+xml` URI. `409 ended`, `409 no_public_url`, `401` when unknown.                                                                                                                               |

**Outcome (spec 188).** When the gate's state is known at the press, `open` returns
`outcome: "pending"`, `expected: "open" | "close"` and `windowS` (how long the core waits for the
proof: 15 from closed, 60 from open), and that press in `session.presses` then carries `outcome`:
`pending`, `confirmed` or `unconfirmed`, and `expected`. The page reads the session every 2 s for
at most 70 s until it is `confirmed`, and keeps the disc locked over the longer of `travelS` and
`windowS`, and while the outcome is pending. A late report still confirms a press up to 5 min
after its window. The owner's journal entries carry the same `outcome` and `outcomeExpected`
(`null` when the press was not tracked, or was replaced by a newer tracked order on the gate).

A refusal `reason` is one of `revoked`, `suspended`, `not_yet`, `expired`, `outside_hours`,
`no_gate`, `not_this_gate`, `refused_by_house` (the gate is disarmed), `too_many_opens` (12 per hour
per access, 30 per hour per gate), `busy` (5 presses already wait on that gate), `gate_error` (the
gate's order failed, or did not answer within 15 s).

**Wrong codes.** Only failures are counted, globally, and a correct code is never slowed. The first
ten failures in ten minutes are answered at once, then 1 s, 2, 4, 8, up to 10 s; at most 32 answers
are held at once, past which a failure is answered `429 too_many` at once. Past 25 failures in the
window a `system.alarm.raised` is emitted under source `shared-access`.

### The page

`GET /access/` (and `app.js`, `style.css`, `manifest.webmanifest`, `icon.svg`): HTML, CSS and
JavaScript of its own, with `Content-Security-Policy: default-src 'none'; script-src 'self'; ...`,
`X-Robots-Tag: noindex`, `Cache-Control: no-store`, and no cookie. The invitation link carries its
token in the fragment, `/access/#i=<token>`, which no server or log sees.

## Annexes (spec 230)

An annex is a [Solite](../user/annexes.md) box attached to this Sowel (the UI calls it
**Solite**; the API keeps `annex`). Reads for any session,
writes for the administrators. The token the box gives Sowel is never in an answer, an event or a
log line.

| Method   | Path                              | Description                                                                                                  |
| -------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/annexes`                 | List the annexes, each with its link `status` and `statusDetail`.                                            |
| `GET`    | `/api/v1/annexes/:id`             | One annex.                                                                                                   |
| `GET`    | `/api/v1/annexes/:id/automations` | What runs on the box: its recipe instances and modes, read-only. See below.                                  |
| `GET`    | `/api/v1/annexes/discovered`      | Admin. The Solite boxes heard on the network in the last minute. See below.                                  |
| `POST`   | `/api/v1/annexes`                 | Attach a box. Body: `{ address, code, name, parentZoneId }`. 201 for a new annex, 200 for a box already one. |
| `PUT`    | `/api/v1/annexes/:id`             | Change it. Body: `{ address?, name?, parentZoneId? }`. A new address is tried at once.                       |
| `DELETE` | `/api/v1/annexes/:id`             | Remove it. The box is asked to revoke the token, best effort. Returns 204.                                   |

The `Annex` shape: `{ id, name, boxName, address, version, parentZoneId, zoneId, status, statusDetail,
boxMode, attachedAt, retypedMeters, updates }`. `boxMode` is `safe` when the box's health said, at the last
connection, that its engine is stopped (safe mode), `normal` otherwise, also for a box that sends
no `mode`; it is kept in memory, read again at each connection, and a change emits
`annex.updated`. `retypedMeters` names the box's main or production meters, mirrored as
plain `energy_meter` (Sowel keeps one of each for the house), from the last reading of the box. `status` is `connecting`, `connected`, `unreachable` or `detached`; `boxName` is the
box's own network name (`solite-<6 hex>`), its identity: the same box attached again keeps its
annex. `zoneId` is the grafted zone, `null` until the box's rooms are first mirrored.
`updates` (#1377) is `{ software: { latest, releaseUrl } | null, recipes: [{ id, name, version,
latestVersion }] }`: what Solite has to update, read from its `GET /system/version` and
`GET /plugins` when the link opens, every hour, 5 s after a recipe instance starts, stops, is created
or removed (an updated recipe restarts its instances), 30 s after a failed read, and from its
`system.update.available` at once.
`software` is set only while `latest` is newer than `version`. A change emits `annex.updated`.
Nothing is installed from Sowel.

`address` is `http://`, then a private IPv4 address (`10/8`, `172.16/12`, `192.168/16`, `127/8`),
`localhost` or the box's name (`solite-<6 hex>`, alone or with `.local`, `.lan`, `.home`,
`.home.arpa`), then an optional port. A bare host is taken as `http://<host>`. Anything else is
400 `Invalid address`, and the box is not called. `code` is the box's 6 digits.

### Boxes on the network

`GET /api/v1/annexes/discovered` (admin only, 403 for a standard user) answers the Solite boxes
Sowel heard on the network in the last minute, for the attach form:

```ts
interface DiscoveredBox {
  boxName: string; // the box's TXT `name`, else its mDNS instance name
  address: string; // http://<private IPv4>[:port], as POST /annexes takes it
  version: string | null; // the box's TXT `version`
  attached: boolean; // an annex of this Sowel has this boxName
  boxAttached: boolean | null; // the box's TXT `attached`: attached to a Sowel, this one or another
}
```

Sowel browses mDNS `_solite._tcp`: it asks when it starts and, at most every 10 s, when this route
is read; a box's goodbye drops it at once. A box with only IPv6 or only a public IPv4 address is
left out, as the address rule would refuse it. The list is empty when Sowel's process gets no
multicast (the shipped compose file's bridge network), in shadow mode, and when the mDNS socket
could not open (logged once at warn).

The box's refusals of the pairing are translated, never into a 401 (which would end the caller's
session):

| The box answers                                            | Sowel answers                                                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 401 `Invalid pairing code`                                 | 400 `Invalid pairing code`                                                                      |
| 403 `Setup required`                                       | 409 `The box has no account yet`                                                                |
| 409 `Already attached to Sowel`                            | 409 `The box is already attached to a Sowel`                                                    |
| 429                                                        | 429 `Too many attempts, retry in 1 minute`                                                      |
| 403 for the `Host` it was called with                      | 502 `The box refuses this address: use its IP address`                                          |
| 400 `Invalid name or url`                                  | 502 `The box refused Sowel's name or address`                                                   |
| 411, 413, 415                                              | 502 `The box refused the pairing request (HTTP <n>)`                                            |
| 503 `Safe mode: the engine is stopped` (an older box only) | 503 `The box is in safe mode and refuses the pairing: update it, or restart it, then attach it` |
| No answer in 5 s, connection refused                       | 502 `No answer from <address>`                                                                  |
| The box's name gives no IPv4 address in 5 s                | 502 `The name <host> was not found: try the box's IP address`                                   |
| Anything else                                              | 502 `No Solite box answers at <address>`                                                        |

A ninth annex is 409 `Annex limit reached (8)`. Events, on the `system` topic: `annex.created`,
`annex.updated` (`{ annex }`), `annex.removed` (`{ annexId }`), `annex.status.changed`
(`{ annexId, status, statusDetail }`), `annex.automations.changed` (`{ annexId }`).

`PUT` with a new `name` renames the grafted zone, with a new `parentZoneId` moves it (`zone.updated`).
The parent cannot be one of an annex's zones (400). `DELETE` also deletes the annex's mirror: its
equipments, zones and devices (`equipment.removed`, `zone.removed`, `device.removed`).

### The mirror

The box's rooms, equipments and devices are Sowel rows, read again from the box at each
connection and after each change of its structure. They carry their annex:

- `Zone.annexId` and `Equipment.annexId` on the zones (the grafted zone and its rooms) and
  equipments an annex brought; absent on every other row.
- `Device.annexId` on an annex's devices, whose `integrationId` and `source` are `solite` and whose
  `sourceDeviceId` is `<annexId>/<the box's device id>`.

Every change of such a row is refused with **409** `Managed by the annex "<name>": change it on the
box`: `PUT` and `DELETE` on `/zones/:id`, `/equipments/:id` and `/devices/:id`; `POST /zones` and
`POST /equipments` inside an annex's zone (or with an annex's device in `deviceIds`); `PUT /zones/:id`
and `PUT /equipments/:id` that move a row into one; `PUT /zones/reorder` among an annex's rooms;
`POST` and `DELETE` on `/equipments/:id/data-bindings` and `/order-bindings`, and binding an annex's
device data or order to another equipment; `PUT /history/bindings/:equipmentId/:bindingId` on an
annex's equipment. Reading them, putting them on the dashboard, in a recipe's parameters or a
mode's impact is allowed. `GET /integrations` lists a core `solite` line (`core: true`, no
settings) while an annex is attached.

### Orders on an annex's equipment

`POST /api/v1/equipments/:id/orders/:alias` on an equipment with an `annexId` (and every other
caller: zone orders, recipes, modes, timed actions) is sent to the box's own order route with the
alias and the value as received. Sowel applies none of its own checks; the box does.

| The box                                                             | Sowel answers                                                      | Event                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------- |
| 200                                                                 | 200 `{ success: true }`                                            | `equipment.order.executed` |
| 400, 404, 502, 503 `Safe mode: ...`                                 | 502 `{ error: <the box's text> }`                                  | `equipment.order.failed`   |
| 503 `Busy`                                                          | sent again once after 500 ms                                       |                            |
| The order's turn has not come in 10 s                               | 502 `Annex busy: the order was not sent`                           | `equipment.order.failed`   |
| Sent, no answer in 15 s (link kept)                                 | 502 `No answer from the annex: the order may still be carried out` | `equipment.order.failed`   |
| Link down, no connection, lost before the order left, token revoked | 503 `Annex unreachable`, at once                                   | `equipment.order.failed`   |

A failed order is never sent later, and `POST /api/v1/zones/:id/orders/:orderKey` counts it in
`errors`. The new value comes back through the box's stream as `equipment.data.changed`.

### What runs on the box

`GET /api/v1/annexes/:id/automations` (any session; 404 `Annex not found`) answers what Sowel last
read of the box's recipe instances and modes. Sowel reads the box's `/recipes`,
`/recipe-instances` and `/modes` after each reconcile of the mirror, and again 2 s after the last
of `recipe.instance.created`, `.removed`, `.started`, `.stopped`, `.error` or any `mode.*` event of
the box (`recipe.instance.state.changed` reads the instances only for an instance in error: it does not run, so its state change is a person's enable or disable on the box). A route the box answers 404 is taken as empty and not asked again until the next trigger; another failure keeps the last known and is tried again after 30 s. It keeps them in memory, per annex; while
the annex is not connected the answer is the last known (empty lists before the first read).
Nothing is written to Sowel's database, and nothing here changes the box.

```ts
interface AnnexAutomations {
  recipeInstances: {
    id: string; // the box's
    recipeId: string;
    recipeName: string; // the box recipe's name, in the language asked when it has it
    icon?: string; // the box recipe's icon
    zoneId: string | null; // the mirrored zone of its first zone parameter; the box's root is the grafted zone
    enabled: boolean;
    error: string | null; // the box's last `recipe.instance.error`, until it starts or stops again
  }[];
  modes: { id: string; name: string; active: boolean }[];
}
```

`?lang=fr` picks the language of `recipeName` (two letters); without it, the user's preferred
language. `error` comes from the box's stream only: after a restart of Sowel it is `null` until
the box reports an error again. The event `annex.automations.changed` (`{ annexId }`, `system`
topic) says when the answer changed. The box's modes are not Sowel's: `GET /api/v1/modes` does
not list them.

## Managed services (spec 238)

Programs Sowel installs and runs beside itself. **Administrators only, reads included**: they carry logs, addresses and, on request, passwords.

| Method   | Path                                            | Description                                                                                                       |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/services/availability`                 | Whether Sowel can install services here, and why not: `{ available, reason, architecture, hostNetwork }`.         |
| `GET`    | `/api/v1/services/catalog`                      | The catalog, each entry with `compatible`. `?refresh=true` reads the published one first.                         |
| `GET`    | `/api/v1/services/host/serial-devices`          | USB serial devices of the host, with the adapter type when known.                                                 |
| `GET`    | `/api/v1/services/instances`                    | The installed services.                                                                                           |
| `GET`    | `/api/v1/services/instances/:id`                | One of them.                                                                                                      |
| `POST`   | `/api/v1/services/instances`                    | Install. Body: `{ serviceId, name, inputs?, requires?, start?, keptData?, plugins? }`. 202, then progress events. |
| `PUT`    | `/api/v1/services/instances/:id`                | Change its name, inputs or sources; the container is made again, the data kept. 202.                              |
| `DELETE` | `/api/v1/services/instances/:id`                | Uninstall. Body: `{ deleteData?, confirmName? }`. The data is kept by default. 202.                               |
| `POST`   | `/api/v1/services/instances/:id/start`          | Also `/stop` and `/restart`.                                                                                      |
| `POST`   | `/api/v1/services/instances/:id/recreate`       | Make a missing container again. Body: `{ newData? }`. 202.                                                        |
| `POST`   | `/api/v1/services/instances/:id/update`         | Move to the catalog's version, with a way back. 202.                                                              |
| `GET`    | `/api/v1/services/instances/:id/log-entries`    | The log made readable: `{ entries, routine }`. `?since=<time of an entry>` gives what came after.                 |
| `GET`    | `/api/v1/services/instances/:id/logs`           | The last lines of the log, as text. `?all=true` downloads it whole.                                               |
| `POST`   | `/api/v1/services/instances/:id/secrets/reveal` | The passwords Sowel made, in clear. Written to the audit log.                                                     |
| `POST`   | `/api/v1/services/instances/:id/ui-session`     | Open a session for the service's web interface, served under `/services/:id/ui/`.                                 |
| `POST`   | `/api/v1/services/:id/manual`                   | The files of an install by hand. Body: `{ inputs?, external? }`.                                                  |
| `GET`    | `/api/v1/plugins/:id/requirements`              | What a plugin needs, and the services linked to it.                                                               |
| `PUT`    | `/api/v1/plugins/:id/requirements/:capability`  | Link services to a need. Body: `{ instanceIds }`; an empty list detaches.                                         |

A 202 means the operation started: follow it with the events. One operation runs at a time, another request is 409 `busy`. Errors are `{ error, code }`, where `code` is stable (`port_taken`, `device_missing`, `download_failed`, `kept_data`, `name_taken`...). `kept_data` lists each set of data with its `name`, `containerName` and `createdAt`.

An instance has a `state`: `installing`, `starting`, `running`, `unhealthy`, `stopped`, `updating`, `error`, `needs_attention` or `missing`, with a `stateReason`. `updateVersion` is set when the catalog has a newer version. `undone` (`{ code, message, at }`) tells that its last change did not work and that it runs as before, until the next operation or a restart of Sowel.

Events, on the `system` topic, delivered to administrators only: `service.status.changed` (`instanceId`, `state`, `reason`), `service.removed` (`instanceId`) and `service.operation.progress` (`instanceId`, `operation`, `step`, `status`, `percent?`, `message?`). **Spec 243**: `service.setup.changed` (`job`, or `null` once a failed one is dismissed).

#### An integration and its services in one go (spec 243)

| Method   | Endpoint                         | Description                                                                                                                                                                                    |
| -------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/integrations/:id/setup` | Download an integration, install the services it needs, link them, save its settings, start it. Body below. 202 with the job; everything is checked first, and a refusal starts nothing.       |
| `GET`    | `/api/v1/integrations/setup`     | `{ job }`: the one in progress or the last that failed, else `null`. The job carries its `request`, without any secret.                                                                        |
| `DELETE` | `/api/v1/integrations/setup`     | Dismiss a failed job. 409 while one runs.                                                                                                                                                      |
| `GET`    | `/api/v1/services/capabilities`  | Per capability: its label, the fields of an external one, how to try it, what a device signs in with.                                                                                          |
| `GET`    | `/api/v1/services/external`      | The services that run elsewhere, read from the settings in use: `key`, `capability`, `values` (no secret), `integrations`, `instances`.                                                        |
| `PUT`    | `/api/v1/services/external/:key` | New values, for all its users. Body: `{ values }`; a secret left empty is kept. 202 with a job.                                                                                                |
| `POST`   | `/api/v1/services/probe`         | Try an address once. Body: `{ capability, values }` or `{ key, values? }`. Answers `{ result }`: `ok`, `unreachable`, `refused`, `malformed` (not an address, nothing was tried) or `unknown`. |

Body of a setup: `{ settings?, sources?, alsoFor?, confirmed? }`. An integration of the registry that is not installed yet is downloaded first, so the caller can leave at once (one from a personal source is installed beforehand, by fingerprint). `confirmed` accepts a community plugin. `sources` gives each capability one of:

- `{ kind: "instance", instanceIds, inputs? }`: installed services, whose inputs may change on the way;
- `{ kind: "new", serviceId, name?, inputs?, keptData? }`: install one. What it requires must be in `sources` too;
- `{ kind: "external", key }` or `{ kind: "external", values }`: on another machine;
- `{ kind: "none" }`: do without, for an optional requirement.

`alsoFor` (`{ capability: [integrationId] }`) gives the same source to other integrations. A managed service that runs for one of them and takes the capability moves with it. Refusals carry a `code`: `setup_running` (409, one at a time), `unknown_plugin` (404), `sowel_too_old` (409), `community_confirmation` (409, with `owner`: ask, then send again with `confirmed`), `kept_data` (409, with `kept` per service), `invalid_setting`, `requirement_unmet`, `invalid_requirement`. A job that ends with `integration_not_loaded` has set everything up, but Sowel could not load the integration: its logs say why. After a failure, the same request goes on: what was installed is taken as it is. A chosen service that is stopped is started, one that is broken is made again. The job is in memory: after a restart of Sowel, the integration shows what is `missing`, and the services already installed are chosen as `instance`. A failed job carries `error: { code, message, port? }`, `port` being the one already taken.

## MQTT brokers

External MQTT brokers for outbound publishing.

| Method   | Path                       | Description                                                   |
| -------- | -------------------------- | ------------------------------------------------------------- |
| `GET`    | `/api/v1/mqtt-brokers`     | List all MQTT brokers.                                        |
| `POST`   | `/api/v1/mqtt-brokers`     | Create broker. Body: `{ name, url, username?, password? }`.   |
| `PUT`    | `/api/v1/mqtt-brokers/:id` | Update broker. Body: `{ name?, url?, username?, password? }`. |
| `DELETE` | `/api/v1/mqtt-brokers/:id` | Delete broker. Returns 204.                                   |

## MQTT publishers

Outbound MQTT publishers that push Sowel data to external brokers. Each publisher targets a single MQTT topic and can have multiple data mappings (equipment, zone, or recipe sources). When `onChangeOnly` is enabled, the publisher only publishes when a value changes, which avoids flooding external displays with periodic heartbeats.

Each mapping carries its own `enabled` flag (default `true`). Disabled mappings are skipped in live publishing, the initial snapshot, and the manual "Test" button, so a seasonal source can be silenced without losing its source/key wiring. The publisher-level `enabled` flag still wins: if the publisher is off, all its mappings are off regardless of their per-mapping flag.

| Method   | Path                                              | Description                                                                                                                                                         |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/mqtt-publishers`                         | List all publishers with mappings.                                                                                                                                  |
| `GET`    | `/api/v1/mqtt-publishers/:id`                     | Get publisher with mappings.                                                                                                                                        |
| `POST`   | `/api/v1/mqtt-publishers`                         | Create publisher. Body: `{ name, brokerId, topic, enabled?, onChangeOnly? }`.                                                                                       |
| `PUT`    | `/api/v1/mqtt-publishers/:id`                     | Update publisher. Body: `{ name?, brokerId?, topic?, enabled?, onChangeOnly? }`.                                                                                    |
| `DELETE` | `/api/v1/mqtt-publishers/:id`                     | Delete publisher. Returns 204.                                                                                                                                      |
| `POST`   | `/api/v1/mqtt-publishers/:id/test`                | Test publish a snapshot.                                                                                                                                            |
| `POST`   | `/api/v1/mqtt-publishers/:id/mappings`            | Add data mapping. Body: `{ publishKey, sourceType, sourceId, sourceKey, enabled? }`. `enabled` defaults to `true` when omitted.                                     |
| `PUT`    | `/api/v1/mqtt-publishers/:id/mappings/:mappingId` | Update mapping. Accepts `{ publishKey?, sourceType?, sourceId?, sourceKey?, enabled? }`. The `enabled` flag toggles publishing on/off without deleting the mapping. |
| `DELETE` | `/api/v1/mqtt-publishers/:id/mappings/:mappingId` | Delete mapping. Returns 204.                                                                                                                                        |

## Notification publishers

Notifications triggered by data changes. The `channelType` is `telegram` or `web-push`. For `telegram`, `channelConfig` is `{ botToken, chatId }`. For `web-push`, `channelConfig` is `{}` (empty): the channel broadcasts to every browser subscription registered via the Web Push routes below.

| Method   | Path                                                      | Description                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/notification-publishers`                         | List all notification publishers with mappings.                                                                                                                                                                                                                                                                                                                                                          |
| `GET`    | `/api/v1/notification-publishers/:id`                     | Get publisher with mappings.                                                                                                                                                                                                                                                                                                                                                                             |
| `POST`   | `/api/v1/notification-publishers`                         | Create publisher. Body: `{ name, channelType, channelConfig, enabled? }`.                                                                                                                                                                                                                                                                                                                                |
| `PUT`    | `/api/v1/notification-publishers/:id`                     | Update publisher.                                                                                                                                                                                                                                                                                                                                                                                        |
| `DELETE` | `/api/v1/notification-publishers/:id`                     | Delete publisher. Returns 204.                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`   | `/api/v1/notification-publishers/:id/test-channel`        | Test the notification channel (sends a test message).                                                                                                                                                                                                                                                                                                                                                    |
| `POST`   | `/api/v1/notification-publishers/:id/test`                | Test the full publisher (trigger mappings).                                                                                                                                                                                                                                                                                                                                                              |
| `POST`   | `/api/v1/notification-publishers/:id/mappings`            | Add trigger mapping. Body: `{ message, sourceType, sourceId, sourceKey, throttleMs?, repeatMs?, repeatMax? }`. `repeatMs` re-notifies every N ms while the value stays active (null = off); `repeatMax` caps the number of reminders (null = unlimited, spec 128). On a `camera_detection` data, every detection notifies, `throttleMs` applies to each kind apart and `repeatMs` is ignored (spec 250). |
| `PUT`    | `/api/v1/notification-publishers/:id/mappings/:mappingId` | Update mapping. Same fields as POST (all optional; `repeatMs`/`repeatMax` may be `null` to clear).                                                                                                                                                                                                                                                                                                       |
| `DELETE` | `/api/v1/notification-publishers/:id/mappings/:mappingId` | Delete mapping. Returns 204.                                                                                                                                                                                                                                                                                                                                                                             |

### Web Push

Per-user browser subscriptions for the `web-push` channel. Requires a secure context (HTTPS) on the client. The server holds a single VAPID key pair, generated on first boot; the private key is never exposed.

| Method   | Path                             | Description                                                                                                                                            |
| -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/push/vapid-public-key`  | The VAPID public key the browser subscribes with. Returns `{ publicKey }`.                                                                             |
| `GET`    | `/api/v1/push/subscriptions`     | List the authenticated user's device subscriptions, with `label?`, `lastSentAt?`, `lastSuccessAt?`, `lastError?` and `consecutiveFailures` (spec 199). |
| `POST`   | `/api/v1/push/subscriptions`     | Register/upsert this device. Body: `{ endpoint, keys: { p256dh, auth }, userAgent? }`. Upserts by endpoint.                                            |
| `DELETE` | `/api/v1/push/subscriptions`     | Remove this device. Body: `{ endpoint }`. Returns 204.                                                                                                 |
| `PATCH`  | `/api/v1/push/subscriptions/:id` | Name one of the caller's devices. Body: `{ label: string \| null }` (60 chars max; `null` or blank clears it). 404 when the id is not the caller's.    |
| `DELETE` | `/api/v1/push/subscriptions/:id` | Remove one of the caller's devices by id. Returns 204; 404 when the id is not the caller's.                                                            |

Each send records its outcome on the subscription (spec 199): `lastSuccessAt` is the last time the push service **accepted** a push (2xx), which does not prove the device displayed it; `lastError` and `consecutiveFailures` describe the failures since. A 404/410 deletes the subscription at once, and so does a fifth refusal in a row (a 4xx other than 429). A network error, a 5xx or a 429 is recorded in `lastError` without counting toward it.

## Button actions

Map physical button presses (Zigbee buttons, etc.) to actions (mode activation, equipment orders, recipe toggles).

| Method   | Path                                                | Description                                                                                                                                    |
| -------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/equipments/:id/action-bindings`            | List action bindings for a button equipment.                                                                                                   |
| `POST`   | `/api/v1/equipments/:id/action-bindings`            | Create binding. Body: `{ actionValue, effectType, config }`. Effect types: `mode_activate`, `mode_toggle`, `equipment_order`, `recipe_toggle`. |
| `PUT`    | `/api/v1/equipments/:id/action-bindings/:bindingId` | Update binding.                                                                                                                                |
| `DELETE` | `/api/v1/equipments/:id/action-bindings/:bindingId` | Delete binding. Returns 204.                                                                                                                   |

## Activity

Recent engine events for the zone-view activity panel. 7-day retention, capped at 2000 entries, persisted in SQLite and reloaded on boot. See [Zones: Activity feed](../user/zones.md#activity-feed) for the user-facing description.

| Method | Path               | Description                                                                                                                  |
| ------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/activity` | List activity items. Query: `?zoneId=<uuid>&includeDescendants=true&limit=100`. `limit` is clamped to [1, 200], default 100. |

Filtering: items whose `zoneId` matches the query parameter are returned, plus items whose `zoneId` is `null` (global events: mode changes, sunrise/sunset, system alarms). When `includeDescendants=true` (default), items from child zones are also returned.

Response shape:

```json
{
  "items": [
    {
      "id": "uuid",
      "timestamp": 1715864400000,
      "category": "order",
      "zoneId": "uuid-of-living-room",
      "message": {
        "template": "order.executed",
        "params": { "equipmentName": "Lumière", "alias": "state", "value": "ON" }
      },
      "source": { "kind": "recipe", "instanceId": "...", "recipeName": "Motion Light" }
    }
  ]
}
```

Item categories: `order`, `motion`, `recipe`, `mode`, `sunlight`, `alarm`.

Source kinds: `recipe`, `mode`, `manual`, `button`, `external`. The `source` field is only present on `category=order` items.

## Logs (admin)

Admin-only log access from the in-memory ring buffer.

| Method | Path                 | Description                                                                                                                                     |
| ------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/logs`       | Query logs. Query: `?limit=100&level=error&module=mqtt&search=text&since=ISO`. Returns entries, capacity, current level, and available modules. |
| `GET`  | `/api/v1/logs/level` | Get current runtime log level.                                                                                                                  |
| `PUT`  | `/api/v1/logs/level` | Change runtime log level. Body: `{ level }`. Valid: `debug`, `info`, `warn`, `error`, `fatal`, `silent`.                                        |

## Backup (admin)

Admin-only full configuration backup and restore.

| Method | Path                           | Description                                                                                                                                                                     |
| ------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/backup`               | Export full configuration. Returns ZIP (SQLite JSON + InfluxDB CSVs) or JSON if no InfluxDB data.                                                                               |
| `POST` | `/api/v1/backup`               | Check a backup ZIP (multipart field `file`) and restore it at the next start. See below.                                                                                        |
| `GET`  | `/api/v1/backup/local`         | The backups kept on the server, and `restore`: the one that waits for a restart (`pending`) and how the last one ended (`last`: `status` is `restored`, `partial` or `failed`). |
| `POST` | `/api/v1/backup/restore-local` | The same restore, from a backup kept on the server. Body: `{ filename }`.                                                                                                       |

A restore answers `{ success, restartRequired: true, restarting, columnsSkipped, filesSkipped }` before anything is restored: the data is there once Sowel has restarted. It restarts by itself when `restarting` is true, otherwise it has to be restarted. An archive that cannot be restored answers 400 and changes nothing. During another restore, an update or a service operation, the answer is 409. See [What happens during a restore](deployment.md#restore-restart).

## Health

No authentication required, but the payload depends on it.

| Method | Path             | Description                                                                       |
| ------ | ---------------- | --------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/health` | System health check. Always answers `200`, never `401`. See the two shapes below. |

**Anonymous**: liveness only, which is what a readiness probe or an uptime monitor needs:

```json
{ "status": "ok", "uptime": { "ms": 10212688, "human": "2h 50m" } }
```

**Authenticated**: send a JWT or an API token in the `Authorization` header to also get the
integration statuses, the device counts and the engine version:

```json
{
  "status": "ok",
  "uptime": { "ms": 10212688, "human": "2h 50m" },
  "integrations": { "zigbee2mqtt": { "status": "connected" } },
  "alarms": [
    {
      "alarmId": "order-fail:eq1",
      "level": "error",
      "source": "order-confirmation",
      "message": "..."
    }
  ],
  "devices": { "total": 110, "online": 100, "offline": 4, "unknown": 6 },
  "version": "1.69.0"
}
```

`alarms` lists the alarms raised and not yet resolved (`system.alarm.raised` minus `system.alarm.resolved`, in memory, at most 200). The UI rebuilds its banner from it after a reconnect, so an alarm resolved while the socket was down does not stay. Every role gets it, as every role receives the alarm events.

The engine version and the installed plugin list would help an attacker, so they are not
served anonymously (issue #926). With a token that is absent, malformed, expired or scoped, the
answer is the anonymous shape and not an error, so a stale credential never breaks a monitor.

## WebSocket

**Endpoint**: `ws://<host>:3000/ws?token=<jwt_or_api_token>`

Authentication is passed via the `token` query parameter. Both JWT access tokens and API tokens (`swl_` prefix, or `swa_` for a scoped token) are accepted. A token deleted with `DELETE /me/tokens/:id` closes the sockets opened with it (code 1008).

### Connection

On connection, the server sends a welcome message:

```json
{ "type": "connected", "message": "Connected to Sowel engine", "version": "0.1.0" }
```

Clients are automatically subscribed to the `system` topic.

### Subscribing to topics

Send a JSON message to subscribe to additional topics:

```json
{ "type": "subscribe", "topics": ["devices", "equipments", "zones", "modes", "recipes"] }
```

**Available topics**: `devices`, `equipments`, `zones`, `modes`, `recipes`, `calendar`, `mqtt-publishers`, `system`, `logs`, `activity`, `energy`.

The `system` topic is always included regardless of subscription.

### Liveness probe

A client coming back from the background may hold a socket that still reads open but is dead (a half-open connection after the phone slept). It sends `{ "type": "ping" }`; the server answers `{ "type": "pong" }` to that client only. The UI drops and replaces a socket that stays silent for 5 seconds, and refetches every store when the app was hidden for 30 seconds or more.

### Event delivery

Events are batched every 200ms and sent as a JSON array. High-frequency data events are deduplicated per batch: only the latest value per device/equipment/zone key is sent.

```json
[
  { "type": "device.data.updated", "deviceId": "...", "key": "temperature", "value": 22.5 },
  { "type": "equipment.data.changed", "equipmentId": "...", "alias": "state", "value": "ON" },
  {
    "type": "equipment.status.changed",
    "equipmentId": "...",
    "equipmentName": "Compteur Shelly",
    "oldStatus": "online",
    "newStatus": "offline"
  },
  { "type": "zone.data.changed", "zoneId": "...", "key": "temperature", "value": 21.8 }
]
```

The `equipment.status.changed` event (spec 116) is emitted by the EquipmentStatusTracker on every transition between `online` / `degraded` / `offline`. Deduplicated per equipment ID per batch.

### Assistant-scoped clients (spec 241)

A client connected with an `assistant` token receives only `equipment.*` events, whatever its owner's role: no `system` event reaches it (no publisher configuration, shared access, service or update event), and no other topic. It never gets admin-level redaction exemptions either. The welcome message is not an event and is still sent.

### Role filtering (security audit S01)

Two rules depend on a client's role. They are enforced at delivery, and not only at subscription time.

**Admin-only streams.** The `mqtt-publishers` and `logs` topics are silently dropped from a non-admin's subscription request, and `notification-publisher.*` events are never delivered to a non-admin even though they route to the shared `system` topic, because they carry the publisher's channel configuration (a Telegram bot token, for instance).

**Free-form strings.** `system.error`, `system.update.error` and `system.update.progress` carry free text written for the operator, which no schema constrains. Their message field is replaced with `"[redacted]"` for non-admin clients. The event itself is still delivered, and its structured fields (`step`, for instance) survive, so a non-admin client watching an update in progress still sees the overlay and only loses a string the UI never rendered. No secret flows there today; the redaction protects against a future change that would put one there (issue #651).

**What is deliberately not redacted.** `system.alarm.raised` and `.resolved` carry free-form text too, the most exposed of all: `equipment-manager.ts` interpolates a raw driver error into it, and any third-party plugin may emit the type. But the UI displays that string: it is the fallback text for alarms the UI has no i18n key for, so redacting it would blank the header issue banner for every non-admin client. It would not hide the text either, because `activity-buffer.ts` copies it into `activity.added`, on a topic every role may subscribe to. Treat alarm text as visible to every authenticated client. The lasting fix is the migration to `messageKey` / `messageParams`, which takes the driver error out of the payload.

### Activity stream

When subscribed to the `activity` topic, the server pushes new items as they are produced. Each push is a single event (not batched), shape identical to the items returned by `GET /api/v1/activity`:

```json
{
  "type": "activity.added",
  "item": {
    "id": "uuid",
    "timestamp": 1715864400000,
    "category": "motion",
    "zoneId": "uuid-of-zone",
    "message": { "template": "motion.detected", "params": { "equipmentName": "PIR Living Room" } }
  }
}
```

Clients must filter the live stream by their current zone scope (the server broadcasts all items to subscribers without per-client zone filtering).

### Log streaming

When subscribed to the `logs` topic, log entries are streamed individually (not batched):

```json
{
  "type": "log.entry",
  "level": "info",
  "module": "devices",
  "msg": "Device discovered",
  "time": 1700000000
}
```
