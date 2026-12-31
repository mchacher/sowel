# Plan: Spec 276

Two pull requests.

## A. The preference

- [x] A1. Type, device copy, splash gate
- [x] A2. Switch in My account
- [x] A3. User page and API reference, EN and FR

## B. A faster start

- [x] B1. Compressed answers
- [x] B2. Session restored in one call
- [x] B3. Shared reads, order of the first load
- [x] B4. Local font, content security policy
- [x] B5. Measures before and after

## Measures

Two real Sowel servers, `v1.113.0` and this branch, with the same made-up house of the weight of the production one (116 devices, 104 equipments, `GET /equipments` 260 KB, `GET /devices` 344 KB). In front of them, a relay gives the link its delay and its rate. A phone-sized Chromium, processor slowed four times, service worker active. Medians of 5 launches, in milliseconds.

| Link                   | Version              | Equipments drawn | Page usable | API calls | Data sent |
| ---------------------- | -------------------- | ---------------- | ----------- | --------- | --------- |
| Away, 90 ms, 10 Mbit/s | Before               | 1546             | 1710        | 38        | 1462 KB   |
|                        | After, animation on  | 520              | 1710        | 29        | 162 KB    |
|                        | After, animation off | 498              | **498**     | 29        | 162 KB    |
| Away, 90 ms, 5 Mbit/s  | Before               | 2694             | 2694        | 38        | 1462 KB   |
|                        | After, animation on  | 526              | 1710        | 29        | 162 KB    |
|                        | After, animation off | 509              | **509**     | 29        | 162 KB    |
| At home, 3 ms          | Before               | 428              | 1711        | 36        | 1462 KB   |
|                        | After, animation on  | 404              | 1710        | 28        | 120 KB    |
|                        | After, animation off | 377              | **377**     | 28        | 120 KB    |

"Page usable" is when the equipments are drawn and the splash is gone. The 10 Mbit/s row is the closest to what was measured on the production house (equipments at 0.9 to 1.8 s, splash gone at 1.7 s). The made-up house has no recipe and no camera, and its text compresses a little better than a real one. To be measured again on the production house once it is updated.

## Test Plan

### Modules to test

`splash.js`, `startup-animation`, `useAuth`, `SettingsPage`, `server` (compression, headers), `api/client`, `first-load`, `useWebSocket`.

### Scenarios

| Module              | Scenario                                                      | Expected                              |
| ------------------- | ------------------------------------------------------------- | ------------------------------------- |
| `splash.js`         | Choice off, installed app launched; first visit in a tab      | No splash                             |
| `splash.js`         | No choice stored                                              | Rules of #976 and #1340               |
| `startup-animation` | `false`, `true`, absent, storage that throws                  | `off`, cleared, cleared, no exception |
| `useAuth`           | Session restored with the choice off, then on                 | Device copy follows                   |
| `useAuth`           | Sign-out                                                      | Device copy kept                      |
| `SettingsPage`      | Switch moved                                                  | Preference sent with the others kept  |
| `useAuth`           | Refresh token stored                                          | One call, `/auth/status` not read     |
| `useAuth`           | Refresh refused; no answer from the server                    | Signed out; tokens kept               |
| `server`            | A type off the list, a live stream, part of a file, a request | Left alone                            |
| `DeviceDetailPage`  | Opened directly, list not read yet                            | Waits, no « not found »               |
| `server`            | JSON above and below 1 KB, client without gzip, JPEG          | Compressed; not; not; not             |
| `api/client`        | Same read twice in one task; again after an answer            | One request; a new one                |
| `api/client`        | Read, write, read                                             | Two reads                             |
| `useWebSocket`      | First opening during the first load; later opening            | Full read after it; at once           |
| `useWebSocket`      | Socket closed before the first load ends                      | No full read from it                  |
| `server` headers    | Content security policy                                       | No Google host                        |
