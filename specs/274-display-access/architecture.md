# Architecture: Spec 274

## Flow

```
display ── Bearer swa_… ──► auth-middleware
                              scope "display" → SCOPE_ALLOWLISTS.display ── no ──► 403 token_scope
                                   │ yes
                                   ▼
      GET /equipments?type=a,b,c   /energy/history   /energy/installation   /system/sunlight
                                                          │
                                          contract setting (spec 202) + solar profiles (spec 160)
```

## Data model

No migration. `api_tokens.scope` (migration 054) is free text and already nullable.

```ts
export type ApiTokenScope = "assistant" | "display";

/** What an energy display scales itself on. Never a price. */
export interface EnergyInstallation {
  subscribedKva: number | null;
  solarPeakWc: number | null;
  solarMaxW: number | null;
}
```

## File changes

| File                                                       | Change                                                                                                                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/auth/auth-service.ts`                                 | `ApiTokenScope` gains `display`                                                                                                                                        |
| `src/auth/auth-middleware.ts`                              | `ASSISTANT_ALLOWLIST` becomes one entry of `SCOPE_ALLOWLISTS: Record<ApiTokenScope, ReadonlySet<string>>`; `isScopeAllowed(scope, method, pattern)`; a neutral message |
| `src/api/routes/me.ts`                                     | the body schema takes both scopes                                                                                                                                      |
| `src/api/websocket.ts`                                     | the handshake accepts a full token or `assistant`, and refuses any other scope                                                                                         |
| `src/energy/installation.ts` (new)                         | pure: contract and equipments in, `EnergyInstallation` out                                                                                                             |
| `src/energy/pv/clear-sky-peak.ts` (new)                    | pure: the highest clear-sky power of a set of planes in a year, on the geometry of spec 160                                                                            |
| `src/api/routes/energy.ts`                                 | the route; `readContract` is already there                                                                                                                             |
| `src/api/routes/equipments.ts`                             | `type` split on commas, the `energy_meter` feed kept when it is alone                                                                                                  |
| `src/shared/types.ts`                                      | `EnergyInstallation`                                                                                                                                                   |
| `ui/src/pages/SettingsPage.tsx`, `api/auth.ts`, `types.ts` | the choice of access, the label in the list                                                                                                                            |
| `ui/src/i18n/locales/{en,fr}.json`                         | the words                                                                                                                                                              |

## Choices

- **One table for the scopes.** The middleware tests `scope !== "assistant"` today. A second `if` would work; a `Record` over the type makes the compiler ask for a list when a third scope comes.
- **The WebSocket is closed to it, by name.** `resolveSubscribedTopics` and `canReceiveEvent` were written for one scope. With `display` they would subscribe to every topic and then deliver equipments only, which nobody decided.
- **A route rather than opening the contract.** `GET /settings/energy/contract` says who the supplier is and is an administrator's setting. A display needs one number of it.
- **A route rather than the profile read from the meters.** `solarProfile` is already in `GET /equipments`, but summing planes, enabled meters and missing profiles would then be written once per client.
- **A computed maximum, not a measured one.** The best power seen so far depends on when the history starts and on the season: panels added in December would have a scale of 1.5 kW until spring.
- **Not a "read only" token over every `GET`.** Reading includes logs, users, cameras and settings.

## Work in progress elsewhere

Spec 273 is being coded on another branch and touches `src/shared/types.ts` and the energy routes. Slices are kept small and rebased on it. Neither waits for the other.
