# Plan: Spec 274

One pull request for the spec and slices A to C, one commit each.

- [x] A. The scope: allowlist table, token creation, WebSocket refusal, API reference and security page.
- [x] B. `energy/installation` and several types in `?type=`, API reference. The route joins the `display` list.
- [x] C. Settings screen. Shown to the maintainer as captures of the real page, approval before the merge.
- [ ] D. On production, with the maintainer: display firmware first (iteration 044 accepts `swa_`, the current one refuses it), new token, administrator token revoked (AC7).

A and B are needed by the display's iteration 045. Until C, a token can be made through the API.

## Test Plan

### Modules to test

`auth-middleware`, `websocket`, `me` route, `installation`, `energy` route, `equipments` route.

### Scenarios

| Module            | Scenario                                                   | Expected                                     |
| ----------------- | ---------------------------------------------------------- | -------------------------------------------- |
| `auth-middleware` | `display` token on each allowed route                      | 200                                          |
| `auth-middleware` | `display` token on every other registered route and method | 403 `token_scope`                            |
| `auth-middleware` | Every entry of the `display` list                          | Starts with `GET`, exists in the route table |
| `auth-middleware` | Unknown scope in the row                                   | 403 everywhere                               |
| `auth-middleware` | `assistant` token, full token                              | Unchanged                                    |
| `auth-middleware` | Encoded path (`/%61pi/...`)                                | 403                                          |
| `me` route        | Creation with `display`, then with an unknown scope        | 201 and `swa_`, then 400                     |
| `me` route        | Token list                                                 | `scope: "display"`                           |
| `websocket`       | Handshake with `display`, `assistant`, full                | Refused, accepted, accepted                  |
| `installation`    | 9 kVA, one meter of 4000 Wc                                | `9`, `4000`                                  |
| `installation`    | Two planes on one meter, two meters                        | The sum                                      |
| `installation`    | No contract power                                          | `subscribedKva: null`                        |
| `installation`    | No meter, meter without a profile, one of two without      | `solarPeakWc: null`                          |
| `installation`    | South plane, 3 and 4 kWc                                   | Within the measured range                    |
| `installation`    | East and west planes, no location, equator, near the pole  | Below the sum, 0.95, never above the rated   |
| `installation`    | Disabled meter                                             | Ignored                                      |
| `energy` route    | `standard` user, no token                                  | 200, 401                                     |
| `equipments`      | Three types                                                | Those only, battery with its verdict         |
| `equipments`      | `energy_meter` alone, then in a list                       | The submeter feed, then the plain type       |
| `equipments`      | Empty items, unknown types only                            | Ignored, `[]`                                |

The core scenario (a `display` token refused everywhere else) is seen failing once, with a route added to the list on purpose.
