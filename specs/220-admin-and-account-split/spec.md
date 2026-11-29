# Spec 220 — Administration holds the home, My account holds the person

**Status**: Implemented 2026-11-29. Issue #1345. Amends specs 163 and 206.

## Context

The Settings page has five tabs that speak of two things. **Account** concerns the person logged
in; **General** (home name, location, shared access), **Energy** (tariff) and **Solar**
(installation, arbiter) describe the home, like the devices or the topology; **Administration**
(users) carries the same name as the sidebar's Administration block, which does not hold the
users. A standard user sees one tab, an administrator five.

The proposal was validated with the maintainer on 2026-11-29 (mockups to scale, four decisions,
all on the recommended option).

## Goals

1. The sidebar's **Administration** block describes and wires the home. It gains the property
   (name, location), the contract (tariff), the solar installation, the users and the version.
2. **Settings** becomes **My account** and keeps only what concerns the person: profile and
   preferences, push notifications, security.
3. No name appears twice in the navigation.
4. Every old link and bookmark (`/settings?tab=…`) still lands on the right content.

## Non-Goals

- Any backend change: the pages call the same endpoints.
- Changing what a card does: cards move, they are not redesigned.
- Folding the property into the Topology page (considered, rejected for now: Topology is dense).
- Issue #1344 (« Up to date » after a check): separate.

## Behaviour

### Administration block (admin only, sidebar and mobile drawer)

Four groups, each with a small caption, in this order:

| Group (FR / EN)          | Items (route)                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Logement / Property      | Logement / Property (`/house`), Topologie (`/zones`), Équipements, Appareils, Calendrier |
| Énergie / Energy         | Contrat / Contract (`/contract`), Installation solaire / Solar installation (`/solar`)   |
| Connexions / Connections | Intégrations, Plugins, Publications MQTT, Notifications                                  |
| Système / System         | Utilisateurs / Users (`/users`), Version (`/version`), Sauvegarde, Logs                  |

- « Logement », not « Maison »: « Maison » is already the first section of the navigation.
- A standard user's drawer keeps listing only Équipements and Topologie, without captions.

### New admin pages (`AdminRoute`, top-level H1 like the other admin pages)

| Page        | Content (moved as is)                                                    |
| ----------- | ------------------------------------------------------------------------ |
| `/house`    | Home name, location, sunrise and sunset offsets, timezone, restart toast |
| `/contract` | Tariff card                                                              |
| `/solar`    | Solar installation, then surplus arbiter                                 |
| `/users`    | User management, then shared access switch (anchor `#shared-access`)     |
| `/version`  | Sowel version, check now, update                                         |

### Update dot

- The red dot leaves Settings. It shows on the **Version** item when a Sowel update is available,
  and on the **Administration** header (expanded or collapsed) when a Sowel or plugin update is
  available. A standard user never sees it (they cannot act on it).
- The « Restart required » header pill links to `/house`, where the location that requires it is
  set.

### My account (`/settings`, every role)

- Sidebar and drawer entry « Mon compte » / « My account », user icon, at the bottom as today.
- Three tabs: **Profil** (profile, preferences), **Notifications** (push devices), **Sécurité**
  (password, two-factor, API tokens). `?tab=profile|notifications|security` opens one; default
  `profile`. The bar fits a 375 px phone.

### Old links

`/settings?tab=` keeps working:

| Old                                    | Admin goes to                   | Standard user goes to |
| -------------------------------------- | ------------------------------- | --------------------- |
| `?tab=general`                         | `/house`                        | Profile tab           |
| `?tab=energy`                          | `/contract`                     | Profile tab           |
| `?tab=solar`                           | `/solar`                        | Profile tab           |
| `?tab=admin`                           | `/users`                        | Profile tab           |
| `?tab=account` (with `#notifications`) | Profile tab (Notifications tab) | same                  |

Internal links point to the new routes directly.

## Acceptance Criteria

- [x] AC1 — The Administration block shows the four groups in the order above, in the sidebar
      and the drawer; `ADMIN_NAV_ITEMS` stays the single source.
- [x] AC2 — `/house`, `/contract`, `/solar`, `/users`, `/version` render the moved cards and are
      admin-only; a standard user is sent to the dashboard as for other admin pages.
- [x] AC3 — The Administration header and the Version item carry the update dot as above; My
      account carries none.
- [x] AC4 — My account shows the three tabs to every role; `?tab=` opens one.
- [x] AC5 — Every old `?tab=` link lands as in the table; internal links use the new routes.
- [x] AC6 — The page title in the top bar names each new page.
- [x] AC7 — Docs EN and FR name the new places, eight screenshots retaken; the release notes say where each setting went (at release).

## Edge cases

- A standard user opening an old admin `?tab=` link (bookmark): Profile tab, not the dashboard.
- Collapsed sidebar: the Administration icon carries the dot; captions are not shown.
- Shared access off: the Users page still shows the switch to turn it on (as General did).

## Docs delta

| Page (EN and FR together)                                     | Change                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `docs/user/energy`                                            | Settings > Energy → Administration > Contract; Settings > Solar → Administration > Solar installation |
| `docs/user/getting-started`                                   | Settings → Account → My account > Security; offsets → Administration > Property                       |
| `docs/user/shared-access`                                     | switch in Administration > Users; the gear note                                                       |
| `docs/user/remote-access`                                     | Settings → Account → Notifications → My account > Notifications                                       |
| `docs/user/dashboard`                                         | Settings → Theme → My account > Profile                                                               |
| `docs/deep-dives/surplus-arbiter`, `pv-health`, `energy-tour` | Settings › Solar → Administration › Solar installation                                                |
| `docs/technical/architecture`                                 | Settings → Home / Account → new places                                                                |
| `docs/technical/recipe-development`                           | tariff path                                                                                           |
| `docs/release-notes` (next entry)                             | one line per moved setting                                                                            |
