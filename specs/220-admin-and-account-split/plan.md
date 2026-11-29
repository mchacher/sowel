# Implementation Plan — Spec 220

One pull request. The two lots first planned (administration pages, then My account) share `SettingsPage.tsx`, its tests and the same i18n keys: split, the first would have shipped a Settings page with one tab left.

## Tasks

- [x] Administration pages
  - [x] 1 — Move `HomeSettingsSection`, `UserManagementSection`, `VersionBadge` to their own files
  - [x] 2 — Five pages and routes; `admin-nav-items` groups; sidebar and drawer captions and dots
  - [x] 3 — Legacy `?tab=` redirect; internal links; restart pill; page titles
  - [x] 4 — i18n EN/FR; tests; docs for the moved admin settings
- [x] My account
  - [x] 5 — Rename, three tabs, `?tab=notifications` instead of the `#notifications` anchor
  - [x] 6 — i18n EN/FR; tests; docs for the account places; release notes line at release time (sowel-release)

## Test Plan

### Modules to test

- `ui/src/components/layout/admin-nav-items.ts`
- `ui/src/lib/settings-tab.ts`
- `ui/src/pages/SettingsPage.tsx`
- `ui/src/components/layout/sidebar-section.ts`
- the links whose target moved (existing tests updated)

### Scenarios

| Module                      | Scenario                                         | Expected                                                     |
| --------------------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| admin-nav-items             | routes in order                                  | the 14 routes, grouped property, energy, connections, system |
| admin-nav-items             | `groupAdminNavItems(true)`                       | four groups in order, every item once                        |
| admin-nav-items             | non-admin                                        | only `/equipments`, `/zones`                                 |
| settings-tab                | `legacySettingsTarget` admin, each old tab       | `/house`, `/contract`, `/solar`, `/users`                    |
| settings-tab                | `legacySettingsTarget` standard user             | `null`                                                       |
| settings-tab                | `legacySettingsTarget("account")`, unknown, null | `null`                                                       |
| settings-tab                | `initialAccountTab` each tab, unknown, null      | that tab / `profile`                                         |
| settings-tab                | `initialAccountTab("account", "#notifications")` | `notifications`                                              |
| SettingsPage                | tabs for an admin and a standard user            | Profile, Notifications, Security for both                    |
| SettingsPage                | `?tab=energy` as admin                           | navigates to `/contract`                                     |
| sidebar-section             | `/house`, `/users`, `/version`                   | `admin`                                                      |
| Production, PvForecastPanel | hint link                                        | `/solar`                                                     |
