# Architecture — Spec 220

UI only. No type, migration, event, API or WebSocket change.

## Files

| File                                                        | Change                                                                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui/src/components/layout/admin-nav-items.ts`               | `group` on each item, `ADMIN_NAV_GROUPS` (order and label keys), `groupAdminNavItems()`; five new items                                                                       |
| `ui/src/components/layout/Sidebar.tsx`                      | group captions; dot on the Administration header and the Version item; « My account » entry                                                                                   |
| `ui/src/components/layout/AppLayout.tsx`                    | drawer captions and Version dot; « My account »; page titles of the new routes; restart pill → `/house`                                                                       |
| `ui/src/App.tsx`                                            | five `AdminRoute` routes                                                                                                                                                      |
| `ui/src/pages/{House,Contract,Solar,Users,Version}Page.tsx` | new pages; each is an H1 and the moved cards                                                                                                                                  |
| `ui/src/components/settings/HomeSettingsSection.tsx`        | moved out of `SettingsPage.tsx`                                                                                                                                               |
| `ui/src/components/settings/UserManagementSection.tsx`      | moved out of `SettingsPage.tsx`                                                                                                                                               |
| `ui/src/components/settings/VersionCard.tsx`                | `VersionBadge` moved out and set in a card                                                                                                                                    |
| `ui/src/components/settings/SharedAccessSettings.tsx`       | `id="shared-access"` on its card                                                                                                                                              |
| `ui/src/pages/SettingsPage.tsx`                             | My account: three tabs, legacy redirect                                                                                                                                       |
| `ui/src/lib/settings-tab.ts`                                | `AccountTab`, `initialAccountTab()`, `legacySettingsTarget()`                                                                                                                 |
| links                                                       | Bilan, Production, PvForecastPanel → `/contract`, `/solar`; Invitation, SharedAccessPage → `/users#shared-access`; NotificationPublishersPage → `/settings?tab=notifications` |
| `ui/src/i18n/locales/{en,fr}.json`                          | nav, group captions, page titles, account tabs                                                                                                                                |

## Legacy redirect

`legacySettingsTarget(tab, isAdmin)` returns the route an old `?tab=` must open, or `null` to stay
on My account. `SettingsPage` renders `<Navigate replace>` to it before anything else.

## Update dot

`Sidebar` already has `useUpdateAvailable()` and `usePluginUpdates()`. The header dot is
`isAdmin && (updateAvailable || pluginUpdateCount > 0)`; the Version item's is `updateAvailable`.
