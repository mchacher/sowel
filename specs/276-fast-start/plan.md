# Plan: Spec 276

Two pull requests.

## A. The preference

- [x] A1. Type, device copy, splash gate
- [x] A2. Switch in My account
- [x] A3. User page and API reference, EN and FR

## B. A faster start

- [ ] B1. Compressed answers
- [ ] B2. Session restored in one call
- [ ] B3. Shared reads, order of the first load
- [ ] B4. Local font, content security policy
- [ ] B5. Measures before and after

## Test Plan

### Modules to test

`splash.js`, `startup-animation`, `useAuth`, `SettingsPage`, `server` (compression, headers), `api/client`, `first-load`, `useWebSocket`.

### Scenarios

| Module              | Scenario                                                 | Expected                              |
| ------------------- | -------------------------------------------------------- | ------------------------------------- |
| `splash.js`         | Choice off, installed app launched; first visit in a tab | No splash                             |
| `splash.js`         | No choice stored                                         | Rules of #976 and #1340               |
| `startup-animation` | `false`, `true`, absent, storage that throws             | `off`, cleared, cleared, no exception |
| `useAuth`           | Session restored with the choice off, then on            | Device copy follows                   |
| `useAuth`           | Sign-out                                                 | Device copy kept                      |
| `SettingsPage`      | Switch moved                                             | Preference sent with the others kept  |
| `useAuth`           | Refresh token stored                                     | One call, `/auth/status` not read     |
| `useAuth`           | Refresh refused; no answer from the server               | Signed out; tokens kept               |
| `server`            | JSON above and below 1 KB, client without gzip, JPEG     | Compressed; not; not; not             |
| `api/client`        | Same read twice in one task; again after an answer       | One request; a new one                |
| `api/client`        | Read, write, read                                        | Two reads                             |
| `useWebSocket`      | First opening during the first load; later opening       | Full read after it; at once           |
| `useWebSocket`      | Socket closed before the first load ends                 | No full read from it                  |
| `server` headers    | Content security policy                                  | No Google host                        |
