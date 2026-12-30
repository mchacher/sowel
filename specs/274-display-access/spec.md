# Spec 274: Read access for a wall display

Extends spec 241 (scoped tokens). Used by `sowel-energy-display` (iterations 044 and 045), and by any client that shows the house without acting on it.

## Context

A wall display only reads. Today it does so badly, for three reasons found on a real house on 2026-12-30:

1. **Its token can do everything.** An API token takes its owner's full role, and the only restricted one (`assistant`) cannot read the energy history. The token kept in a device on a wall is therefore an administrator's.
2. **It repeats settings Sowel has.** The subscribed power and the solar peak are typed by hand on the display. They had drifted: 3 kWc on the display, 4 kWc in Sowel since panels were added in August. The contract route is for administrators, and nothing gives the solar peak of the whole house.
3. **It downloads the whole house.** The live screen needs the grid meter, the solar meter and the battery, about 12 KB. `?type=` takes one type, so it asks for all the equipments: 257 KB, as often as once a second.

## Goals

1. A token that reads what a display shows, and nothing else.
2. One place that gives the figures an energy display scales itself on.
3. The equipments of several types in one request.

## Non-Goals

- **The battery's limits.** Spec 273 gives them (`GET /api/v1/energy/battery-control`). The `display` token reads it since both specs are merged.
- Pushing settings to a display. It reads them, at its own pace.
- Live updates over the WebSocket for this token. The display polls.
- The supplier, the contract type and the price list: a display does not need them, their routes stay closed to it. The history it reads does carry the cost of each period, as it does for any `standard` user.

## Functional Requirements

### FR1: The `display` token

- `POST /api/v1/me/tokens` accepts `scope: "display"`, as it does `"assistant"`. The token starts with `swa_`.
- It may call only:

| Route                                | For                                       |
| ------------------------------------ | ----------------------------------------- |
| `GET /api/v1/equipments`             | live power, breakdown, climate            |
| `GET /api/v1/energy/history`         | day, week, month and year screens         |
| `GET /api/v1/energy/installation`    | scales (FR3)                              |
| `GET /api/v1/energy/battery-control` | the battery's limits and state (spec 273) |
| `GET /api/v1/system/sunlight`        | local time, day and night                 |

- Any other route answers 403 `{ code: "token_scope" }`, the token routes included. Rules of spec 241 kept: match on the route pattern, refusal by default, a scope this version does not know refuses everything, a disabled owner disables the token.
- `/ws` refuses it, code 4003. A connection open to a scope that has no topic would only be a way in.
- The 403 message no longer says "equipment intents" for every scope. The `code` is unchanged.
- It cannot write anything: the list holds only `GET` routes, and a test says so.

### FR2: Creating it

Settings, API tokens: next to the name, a choice of access.

| Choice                | Token                           |
| --------------------- | ------------------------------- |
| Full access (default) | as today, with the owner's role |
| Display, read only    | `scope: "display"`              |

- The list says "Read only" or "Voice assistant" beside a restricted token. Today nothing tells them apart.
- `assistant` is not offered: its tokens are made by the managed service.
- Captures of the real screen are approved by the maintainer before the merge (full autonomy given on 2026-12-30, instead of a mockup first).

### FR3: `GET /api/v1/energy/installation`

```json
{ "subscribedKva": 9, "solarPeakWc": 4000, "solarMaxW": 3800 }
```

- Any signed-in caller may read it. It holds no price.
- `subscribedKva`: the contract's power (spec 202), `null` when none is set.
- `solarPeakWc`: the sum of the declared planes (spec 160) of every enabled `energy_production_meter`. `null` when there is no such meter, or when one of them has no active profile: a partial sum would be a scale that is too small, which is the fault this replaces.
- `solarMaxW`: the most those panels really give in a year. The rated power is a laboratory figure and is not reached (maintainer, 2026-12-30). It is the best clear-sky irradiance the planes receive together over the year, from their tilt, their orientation and the house's location, times 0.95 for heat, wiring and inverter, rounded to 100 W. Without a location, 0.95 of the rated power. `null` with `solarPeakWc`.
  - Checked on the maintainer's house: 3.78 kW computed for 4 kWc, 3.73 to 3.81 kW measured on clear days since August; 2.84 for the 3 kWc of before, 2.80 to 2.87 measured.
  - An east and west roof at 35 degrees gets 73 % of its rated power: its two sides never face the sun together.
- Computed at each call from the settings and the equipments. Nothing new is stored.
- A client treats an unknown field as absent, so the route can grow.

### FR4: Several types in one request

`GET /api/v1/equipments?type=main_energy_meter,energy_production_meter,home_battery`

- Returns the equipments whose type is in the list, in the usual order and with the usual fields, `powerReadingCurrent` of the battery included.
- One type answers as today. `type=energy_meter` alone keeps its special meaning (the submeter feed); inside a list it is the plain type.
- Empty items and unknown types are ignored. A list with no known type returns `[]`, as an unknown type does today.

## Acceptance Criteria

- [x] AC1. A `display` token gets 200 on the four routes and 403 `token_scope` on every other route the server registers, checked over the routes read from the server's own files.
- [x] AC2. `/ws` refuses it.
- [x] AC3. A full token and an `assistant` token behave as before, their existing tests unchanged.
- [x] AC4. `installation` gives 9, 4000 and 3800 on a house set like the maintainer's, and `null` in each case of FR3. A `standard` user can read it.
- [x] AC5. The list of three types returns those equipments only, and `type=energy_meter` returns the same feed as before.
- [ ] AC6. The settings screen creates a `display` token and shows it as read only in the list, in English and French, after the mockup is approved.
- [ ] AC7. On production, a display with this token shows its four screens, and the administrator token is revoked.

## Edge Cases

- **Rollback.** Sowel 1.101.0 and later refuses a scope it does not know, everywhere: the display shows "offline", never too much. Older versions answer 401.
- **Backup restored on an older version**: same.
- **An older Sowel with a newer display**: `installation` answers 404 and a list of types answers `[]`. The display handles both (its iteration 045).
- **The owner of the token loses the admin role**: nothing changes, the four routes are open to `standard`.

## Docs Delta

| Page (EN and FR)                          | Change                                                               |
| ----------------------------------------- | -------------------------------------------------------------------- |
| `docs/technical/api-reference.md`         | `scope: "display"`, `energy/installation`, several types in `?type=` |
| `docs/technical/architecture/security.md` | the scopes and what each may call                                    |
| `docs/user/getting-started.md`            | which access to choose when creating a token                         |

Screenshots to retake: the API tokens section, if a page shows it.
