# Implementation plan: Spec 243

Four pull requests, each one releasable. A and B change nothing visible. C replaces the three pages at once: they are never half there.

## Slices

### Slice A: declarations

- [x] A.1 Types: `ConnectionInfo`, `SettingInfo`, and the reader that leaves out what is malformed
- [x] A.2 `backfill-registry-sha256.mjs` copies `settings` and `requires`; `check-registry-bump.sh` compares them
- [x] A.3 Registry: `connection` for every integration, EN and FR. Each "what one must have" and each guide checked against the plugin's code, and its README when it has one, not taken from the demo
- [x] A.4 `GET /integrations` and the store serve them; bounds enforced by `PUT /settings`

### Slice B: server

- [x] B.1 Order and checks of the services to install, in `setup-runner.ts`; what the form offers (`needs.ts`) comes with the pages
- [x] B.2 `services/capabilities.json` and its loader; `sources.ts`: externals, change, probe
- [x] B.3 `setup-runner.ts`, routes, event; kept data asked before the start
- [x] B.4 `missing`, `sources`, `serviceIssues` in `GET /integrations`

### Slice C: pages

- [x] C.1 List, integration page, faults, updates, pause, settings
- [x] C.2 Catalogue, personal sources, services on their own
- [x] C.3 Add form, progress, "Change"
- [x] C.4 Service and external service pages, removal
- [x] C.5 Menu, redirects, names everywhere; former pages removed; `Dialog` focus
- [x] C.6 EN and FR texts, docs delta, screenshots

### Slice D: adding a device

- [x] D.1 Panel for `push` and `account`, local address, equipment placement
- [x] D.2 `pairing` in the plugin contract and its routes
- [ ] D.3 `sowel-plugin-zigbee2mqtt`: pairing, minor release, registry bump
- [x] D.4 Docs

## Test plan

"Found n" is the finding of the test of 2026-12-23 the scenario comes from.

| Module              | Scenario                                                                 | Expected                                                             |
| ------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| needs               | service needed directly and by another; cycle; optional chain            | once, in install order; ends; nothing until chosen                   |
| needs               | one service meets two needs (found 17)                                   | installed once                                                       |
| needs               | requester replaced by one elsewhere, both declaration orders (17)        | what it brought is forgotten                                         |
| needs               | chosen service installed meanwhile (1); Docker absent (15)               | the instance is taken; address asked, no install                     |
| needs               | two sources in use; one elsewhere and one here (7)                       | the most used; never the wrong one silently                          |
| sources `externals` | same address, two integrations; same address, two users; secrets         | one entry; two; none in the answer nor in the key                    |
| sources `change`    | external to instance and back; `alsoFor`; refused in the middle          | settings and links right; all moved; said, the moved ones listed     |
| sources `change`    | integration whose service uses the same capability (AC7)                 | service reconfigured first, then the plugin; topics keep their order |
| sources `probe`     | open, closed port, wrong password, silent host (13)                      | `ok`, `unreachable`, `refused`, `unreachable` within 5 s             |
| setup-runner        | two services then the plugin                                             | order, links, settings, start; an event at each step                 |
| setup-runner        | second service fails, then a second start (1, 2)                         | first kept, job failed; no duplicate                                 |
| setup-runner        | start while another runs (4)                                             | 409 with the other integration                                       |
| setup-runner        | kept data on the second service (5)                                      | 409 before anything starts, every choice listed                      |
| setup-runner        | need met by an installed instance (18)                                   | the link is written                                                  |
| setup-runner        | plugin uninstalled during the job                                        | stops, says it, services stay                                        |
| routes              | setup, probe, external, pairing without the admin role                   | 403                                                                  |
| settings route      | below `min`, pattern not matched, bad pattern in a manifest (12)         | 400; 400; ignored                                                    |
| integrations route  | need not met (3); outside the registry (16); two causes at once          | `missing`; manifest used; both in `serviceIssues`                    |
| registry data       | every integration: both languages, known group, keys that exist          | no entry incomplete; no shipped default refused by our limits        |
| capabilities data   | every capability of the service catalogue; secret and port that exist    | an entry each; nothing dangling                                      |
| registry scripts    | `settings` or `requires` that differ from the tarball                    | check fails                                                          |
| faults (UI)         | each line of FR8, and two at once                                        | text, order, action                                                  |
| ConnectionsPage     | order, users of a service, one update, several (6), empty house          | as FR2                                                               |
| ConnectionsList     | menu of each kind of row, on a phone too; interface only when it has one | actions in words, called once, the list stays open                   |
| ConnectionsList     | stop a shared service, one that nothing uses                             | asks and names those running; stops at once                          |
| ConnectionsList     | button of each fault; waiting for a shared service                       | settles it from the row, a refusal is said there; no button          |
| ConnectionsList     | update of an integration, of a service, that fails                       | under way, then the version still in place, the reason on the page   |
| ConnectionPage      | credentials kept when empty (9); save, removal refused (11)              | not sent; said, form kept                                            |
| ConnectionPage      | two instances of one service                                             | inputs grouped by name                                               |
| ConnectionSetupPage | reload during a job; from one integration to another (4); already added  | progress found; its own form; its page                               |
| AddConnectionPage   | unknown group; installed service searched                                | "Others"; found                                                      |
| AddDevicePanel      | public name in the address bar (14); external broker and local one (7)   | local address asked; the values of the one in use                    |
| redirects           | the five former addresses                                                | their target                                                         |
| Dialog              | open, Tab at the end, close                                              | focus in, kept, given back                                           |
| no-specifics        | ids of both registries in the code of these pages (8)                    | none                                                                 |
| made-up pair        | integration and service that exist only in the test (AC12)               | installs, fails, changes source, uninstalls                          |

To see failing on broken code first: AC4 (retry without a duplicate) and AC7 (the service moves with the integration).

## Validation

- `npm run validate`, the docs and specs scripts, the bundle budget (checked in CI only)
- Playwright at 1440, 390 and 360 px, light and dark, EN and FR
- On a machine with Docker and a dongle, from an empty database: AC2, AC3, AC6, AC10. The demo simulated all of it, so nothing here is proven yet
- On a copy of a real installation: every integration keeps its state, its source and its devices
