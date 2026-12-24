# Architecture: spec 249

No table, no event. One route gains a parameter and two fields.

## Server

`POST /api/v1/plugins/store/refresh?auto=true` → `{ count, source, checkedAt, skipped }`

`PackageManager.refreshRegistryNow({ auto })`:

- keeps `lastCheckAt`, the time of the last answer of GitHub to a check;
- skips an automatic check less than 10 minutes after it;
- shares the check under way between those who ask.

`fetchRemoteRegistry` reads the file shipped with Sowel only when nothing else is known (FR8). The hourly passive read is unchanged.

## UI

| File                          | Role                                                                        |
| ----------------------------- | --------------------------------------------------------------------------- |
| `store/useUpdateCheck.ts`     | The check and its state, shared by the pages; services catalogue and counts |
| `plugins/UpdateCheckLine.tsx` | The line under the title; checks when it shows and when the tab comes back  |
| `plugins/UpdateAllBanner.tsx` | From one update on, red title; `bannerDoesIt` tells the rows                |
| `connections/HouseRows.tsx`   | `updateAbove` leaves the row without its button                             |
| `connections/StatusRow.tsx`   | « Version X available » in red                                              |
| `layout/usePluginUpdates.ts`  | `useUpdateWatch`, mounted once in `AppLayout`                               |
| `i18n/updates.ts`             | The texts, out of the first load                                            |
