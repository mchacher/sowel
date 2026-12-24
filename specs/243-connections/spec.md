# Spec 243: Connections page

## Context

What links Sowel to the house is spread over three pages. Integrations shows states and settings, Plugins installs and updates, Services runs Mosquitto and Zigbee2MQTT (spec 238). Adding Zigbee means visiting all three in the right order, and nothing says which one to open when something breaks.

The maintainer validated the direction on a working demo on 2026-12-23, after several rejected proposals. An independent test of that demo found 19 defects; the ones that belong to the design are settled here and named in the plan's test table.

This spec merges the three pages into one, "Connections", and keeps two notions:

- **Integration**: what an admin adds, sets up and removes. It lives in Sowel and brings devices (Zigbee, Tasmota, Netatmo).
- **Service**: a program Sowel runs beside itself because an integration needs it (Mosquitto, Zigbee2MQTT).

"Plugin" is how an integration is delivered. The word leaves these pages.

## Goals

1. One page answers "what is connected, what is broken, how do I add something".
2. Adding an integration offers the services it needs, in the same form. No second page to visit.
3. A fault is shown where it can be fixed, with the action that fixes it.
4. Each integration chooses its own source for a service, and can change it later.
5. Everything is derived from declarations: no screen knows an integration, a service or a capability by name.

## Non-goals

- A new way to run services: spec 238 stays as it is, and so do its manual install, its install without starting and its migration path.
- The broker list of the MQTT publications page. It is a second list of addresses and should use the same source: its own issue.
- The Recipes page (spec 242), the Devices page and the Solite page.
- A list of devices on these pages. Administration > Devices has it.
- Removing a service in use, or moving the data of one service to another machine.

## Functional requirements

### FR1: Menu, routes, words

- One "Connections" entry in the Administration menu, in the group and place of Integrations. It replaces Integrations, Plugins and Services. Admin only.
- Routes: `/connections`, `/connections/add`, `/connections/add/:id`, `/connections/:id`, `/connections/services/:instanceId`, `/connections/services/external/:key`.
- Former addresses keep their target: `/services/:id` opens that service, `/integrations?open=<id>` that integration, `/integrations`, `/plugins` and `/services` the list.
- The menu badge counts the integrations and the services to update, in light blue: an update is no fault. The top bar names the page, on a phone too.
- An integration carries the name of what it brings: "Zigbee" for the `zigbee2mqtt` package, which relies on the service "Zigbee2MQTT". The same name is used on every page that shows it, the Devices tabs and the updates panel included. Ids do not change.

### FR2: The list

- Integrations first, services below. The Services section is hidden when there is none.
- An integration row: icon, name, then its state in words behind a dot ("Connected", or the fault of FR8) and its number of devices. A colour only when something is wrong: orange asks for something, red does not work, grey waits or is paused. A third line only when there is something to add: the reason the integration gives, a new version, a failed update. The whole row opens its page.
- The button that settles the fault is on the row: "Reconnect", "Retry", "Resume", "Start", "Finish". One that waits for a shared service has none, the cause is said once above.
- "⋯" at the end of a row opens its other actions, in words: refresh (when the integration polls), restart, pause; for a service its interface (when it has one), its log, restart, stop or start. On a phone, a sheet. There is none while the row is being installed or updated.
- Stopping a service that integrations use asks first, and names those it cuts off. The same on its page.
- Order: those to fix, then silent, waiting for a service, fine, paused; then by number of devices.
- A service row: name, state, and who uses it: "For Zigbee", "For 7 integrations", "For Zigbee2MQTT" when only another service does, "Not used". A service on another machine is listed with "On another machine".
- An update shows on its row, "Version 2.13.0 available" with "Update", then under way, then, if it failed, which version is still in place. A banner above the list updates them all, integrations and services together. Amended by spec 249: the banner shows from the first update, and its title and the version on the row are red.
- The attached Solite box keeps its row, which opens the Solite page.
- Empty house: "Where to start?", with the integrations the catalogue marks as featured, and a link to the whole catalogue.

### FR3: An integration's page

- Name, state, number of devices (a link to the Devices page filtered on it), and "Add a device" when the integration has a way to add one (FR9).
- The fault, if any, with its action (FR8). A newer version, with "Update" and a link to what it brings; if it failed, why.
- **Settings**: every setting of the integration, credentials included, plus the inputs of the services it is the only one able to use (the Zigbee dongle and channel). One form for both. Settings filled by a service are not shown. A stored password reads "Hidden" and is kept when its field is left empty. Technical settings are folded.
- When the integration uses several instances of one service (two Zigbee dongles), their inputs are grouped under each instance's name, and "Add another one" installs one more.
- "Stop using" sets one of them aside, after a confirmation. Its devices stay in Sowel with their equipments, offline, and are the same ones when it is used again.
- **Services used**: each one with its state and a link, and "Change" (FR6).
- "Pause" and "Remove". Pausing is today's disabling.
- An integration missing from the catalogue (personal source) has the same page, from its own manifest.
- A refused save, pause, update or removal is said in place, and what was typed is kept.

### FR4: Catalogue

- Search on names, brands, keywords and services. Groups come from the catalogue; an unknown group is listed under "Others".
- A row says what one must own, when the catalogue says so ("Legrand account", "Zigbee USB dongle").
- What is already added opens its page. So does its `/connections/add/:id` address, unless something is left to finish. An unknown id says so, with a link to the catalogue.
- Services are listed last, for those who want one on its own. The panel of spec 238 installs it, unchanged.
- Community confirmation, personal sources and their fingerprint are unchanged (specs 089, 136). Personal sources are managed at the bottom, as on the Recipes page.

### FR5: Adding an integration

One form: the settings it requires, then the services it needs.

- Each need is asked once, whoever asks for it, a service before the one it relies on:
  - already installed: no question, "Already installed". Several instances: one is chosen;
  - otherwise "Install it on this machine" (selected), with the inputs that have no good default, the others folded; or "I already have one elsewhere", with its address;
  - optional: "Do without" is added, and selected.
- A new integration takes the source the others already use, managed or not. When there are several, it takes the one most integrations use and says which.
- Sowel cannot run services on this machine: only the address is asked, and nothing is installed.
- A service that runs elsewhere has its own source: the form asks for that same one, and does not offer a new install that would be of no use.
- One service that answers two needs is installed once.
- Devices that reach the service from the local network (`kind: push`): the service is opened to them as part of the install.
- Data kept from an earlier install (`kept_data`): the form asks to take it back or to start afresh **before** anything starts, for all the services at once.
- An account asks for its fields, and says where to create them. When the plugin signs in by OAuth (SmartThings), the page ends with "Authorise", and the return from the maker's site lands on the integration.
- An address typed by the user is tried before saving when the service says how (FR7).

### FR6: One source per integration, that can be changed

- The choice belongs to the integration, as `managed_service_links` and the plugin's own settings already have it. Two integrations may use two brokers.
- "Change", on the integration's page, offers what FR5 offers: an installed instance, a new one, an address elsewhere.
- When other integrations use the source being left, a box names them: "Change it for Shelly and LoRa too". It is ticked by default.
- A service that runs for this integration and takes the same capability moves with it. Changing the broker of Zigbee changes the one of its Zigbee2MQTT, otherwise nothing would pass between them. The form says it.
- If that service runs elsewhere, Sowel cannot move it: the form says to change it there too.
- When the devices send to the service themselves, after the change, the page says that the devices still send to the former address, and shows the values to copy onto each of them.
- The source left behind is not removed. It shows as "Not used".

### FR7: Services on another machine

- Sowel keeps no list of them. They are read from what integrations and services use: same capability and same address make one entry. An address typed before this version shows up by itself, without migration.
- Its page: address, who uses it, "Edit", which applies to all of them. No state is claimed.
- A capability may declare how to try it (`mqtt`, `http` or `tcp`). "Install", "Save" and "Change" then try the address first and tell unreachable from refused credentials. "Save anyway" stays possible: the machine may be off.

### FR8: Faults

One fault per integration, the first that applies. It gives the text of the row and the notice of the page.

| Fault                                  | Row                                 | Action on the page                            |
| -------------------------------------- | ----------------------------------- | --------------------------------------------- |
| Being installed                        | "Installing"                        | See the progress                              |
| Paused                                 | "Paused"                            | Resume                                        |
| A required service is missing          | "Zigbee2MQTT is missing"            | Finish the installation                       |
| Its own service is down                | The reason ("USB dongle unplugged") | The one of spec 238 (choose, start, recreate) |
| A shared service is down               | "Waiting for Mosquitto"             | See Mosquitto                                 |
| Never configured                       | "To finish"                         | Resume                                        |
| Signed out of the maker's site         | "Must sign in again"                | Sign in                                       |
| No connection                          | "No connection"                     | Try again; the integration's own message      |
| Every device offline for over two days | "Offline for 30 days"               | Try again                                     |

- Missing means `requires` not met in the sense of spec 238 (`PluginRequirementView.met`), never "Connected" beside it.
- A service is an integration's own when no other integration of the catalogue can use it. Its fault is then the integration's.
- The fault of a shared service is said once, on top of the list, with the button that fixes it and the integrations it stops, the paused ones left out. If several services of a chain are down, each says its own fault: a USB dongle unplugged while the broker is stopped is not hidden by it.
- A service meant to run that stays down for two minutes raises an alarm, as one that keeps restarting does. One the admin stopped does not.
- "No connection" shows `statusDetail` when the integration gives one, and links to the logs filtered on it. Refused credentials read this way: no plugin tells them apart from another failure.
- The maker's site sends back to the integration's page, which says whether the account is linked.

### FR9: Adding a device

"Add a device" opens the same panel everywhere. What it asks depends on the declared way (`kind`):

- `pairing`: opens the search from Sowel, with the time left, the gesture to make and what to try when nothing comes. An integration that cannot do it yet shows the gesture and the link to the service's interface.
- `push`: where to go on the device, then the values to copy, each with its copy button, then "Waiting for the first message".
- `account`: add it in the maker's application, then "Read the list again".
- `local`, `none`: no button.

A device that arrives is named, put in a room and becomes an equipment in the panel, or is left for later. The panel proposes the equipment type by the rules of the Devices page.

The server name to copy is this machine's address **on the local network**, never the name in the browser's address bar when it is public: it is the one in the settings, else the browser's when it is a private IPv4 address, else the panel asks for it once and keeps it.

### FR10: Installation carried by the server

- The server does the whole sequence: the integration itself, its services in order, links, settings, start. An integration from a personal source is the exception: its fingerprint is confirmed and it is installed first, from the page. Leaving, reloading or closing the page changes nothing. The page finds the progress again.
- One at a time. Another integration's page says that one is running, for which one, and does not start a second.
- A failure stops the sequence, keeps what is done and says why. "Try again" goes on from there: what was installed is taken as it is.
- If Sowel itself restarts midway, the integration shows as missing a service (FR8), and "Finish the installation" goes on.

### FR11: Removing

- The confirmation counts the devices that stop giving news. They stay in Sowel, as today, and a new install finds them again with their equipments.
- It offers to remove the services nothing will use any more, those that depend on others first. Data is kept, and the text says a new install will ask to take it back.
- A service still used cannot be removed. Its page names who uses it, integrations and services.

### FR12: A service's page

- The page of spec 238 (state, log, start, stop, restart, update, interface, uninstall), reached from Connections, with "Used by" and "Relies on".
- The inputs that belong to an integration are a link to its settings instead of a second form.
- When it opens a port to the devices of the house: the values to copy, as in FR9.

### FR13: Declarations only

Names, groups, ways to add a device, needs, probes, labels of capabilities and advice come from the registry, the manifests and the service catalogue. Shared texts must be true for any service: "the Zigbee network" leaves the uninstall texts. A test scans the code of these pages for the ids of the registry and of the service catalogue, and fails on any.

## Acceptance criteria

- [x] AC1: an admin finds everything the three former pages offered under Connections, personal sources, updates, manual install and install without starting included. Former addresses open the right page.
- [ ] AC2: on an empty Sowel with a Zigbee dongle, Zigbee works after one form and one button, without opening another page.
- [x] AC3: closing the browser during that install does not stop it.
- [x] AC4: a failure in the middle, then "Try again", ends with a working integration and no duplicate service.
- [x] AC5: the second integration that needs a broker is added without a question about it.
- [x] AC6: Tasmota can go from an external broker to Mosquitto, alone or with the others, without being removed.
- [x] AC7: changing the broker of Zigbee moves its Zigbee2MQTT too, and devices keep their names and equipments.
- [x] AC8: each fault of FR8 shows the right text and an action that works.
- [x] AC9: an integration whose required service is missing is never shown as connected.
- [ ] AC10: Zigbee removed with its data kept, then added again on the same dongle, finds its devices without pairing.
- [x] AC11: from a public address, the values to copy show the local address of the machine.
- [x] AC12: a made-up integration and a made-up service, present only as data in the tests, install, fail, change source and uninstall like the real ones.
- [x] AC13: no refused call is silent.
- [x] AC14: no horizontal scroll at 360 px; dark theme, French and English, keyboard: a dialog takes the focus, keeps it and gives it back.
- [x] AC15: from the list, without opening a page: the state of everything, restart, pause, stop, update and the action of each fault.

AC2 and AC10 passed on a real Docker with a stand-in for Zigbee2MQTT. They stay open until tried with a real dongle.

## Edge cases

- Two sources with the same address and different users: two entries.
- Address of a managed Mosquitto typed by hand: it shows as a service elsewhere until "Change" links it. Nothing is guessed.
- Optional need declined, then wanted: "Services used" lists it with "Add".
- Requirement dropped by an update of the integration: its link is ignored, as today.
- The catalogue cannot be read: the bundled copy is used, and installed integrations keep their pages.
- Shadow mode: everything is shown, nothing is installed (spec 238).
- Uninstall refused or failed after the integration is gone: the service stays in the list as "Not used".

## Docs delta

| Page (EN and FR)                                         | Change                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `docs/user/connections.md` + `.fr.md` (new)              | The list, adding an integration and its services, changing a source, adding a device, faults, removing |
| `docs/user/services.md` + `.fr.md`                       | Upkeep, moving an existing install, manual install, backups; the rest goes to the new page             |
| `docs/user/plugins.md` + `.fr.md`                        | Becomes trust levels and personal sources; links to the new page                                       |
| `docs/user/getting-started.md` + `.fr.md`                | First integration through Connections                                                                  |
| `docs/user/annexes`, `dashboard`, `host-setup`, `energy` | Names of the former pages                                                                              |
| `docs/technical/api-reference.md` + `.fr.md`             | Setup, sources, probe, pairing routes; new fields                                                      |
| `docs/technical/plugin-development.md` + `.fr.md`        | `connection` block, setting bounds, `pairing`                                                          |
| `docs/technical/architecture.md` + `.fr.md`              | The setup sequence                                                                                     |
| `mkdocs.yml`, `docs/specs-index.md` + `.fr.md`           | Navigation; row 243                                                                                    |

Screenshots: list, integration page, add form, catalogue; English and French.
