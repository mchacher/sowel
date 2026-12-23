# Architecture: Spec 244

## Flow

```
Miele cloud
  ├─ GET /v1/devices                 at start and at each reconnection
  ├─ GET /v1/devices/all/events      live stream (SSE)
  └─ GET /v1/devices/{id}/fillingLevels   start, every 30 min, end of cycle
        │
        ▼
sowel-plugin-miele: mapping (pure functions) → upsertFromDiscovery / updateDeviceData
        │
        ▼
Device → `appliance` equipment → zone row, panel, dashboard tile
```

No new table, migration, event, route, equipment type or data category.

## Plugin repository: `luca95b/sowel-plugin-miele`

| File                  | Role                                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| `manifest.json`       | id `miele`, icon `WashingMachine` (already in the UI's icon set)        |
| `src/index.ts`        | `createPlugin`: settings, OAuth, lifecycle, status detail, level timer  |
| `src/miele-client.ts` | Token refresh (one at a time), requests, event stream with reconnection |
| `src/mapping.ts`      | Pure functions: status, phase, times, progress, energy difference       |

No runtime dependency: Node's `fetch` reads the event stream.

API base: `https://api.mcs3.miele.com/v1`. Login server: `auth.domestic.miele-iot.com`.

## Files changed in Sowel

| Domain   | File                                                                          | Change                                                      |
| -------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| UI       | `ui/src/components/equipments/bindingUtils.ts`                                | `appliance` also accepts `appliance_state`                  |
| UI       | `ui/src/lib/appliance.ts`                                                     | Labels for `failure`, `interrupted`, and the phases         |
| UI       | `ui/src/components/equipments/AppliancePanel.tsx`                             | Labels from the locale files; new rows, some shown when off |
| UI       | `ui/src/components/dashboard/WidgetIcons.tsx`                                 | `WashingMachineIcon` drawing                                |
| UI       | `ui/src/components/dashboard/widget-icons.ts`                                 | `washing_machine` entry                                     |
| UI       | `ui/src/components/dashboard/EquipmentWidget.tsx`                             | The appliance tile uses the chosen icon                     |
| UI       | `ui/src/components/dashboard/MobileWidgetCard.tsx`                            | Same on mobile                                              |
| UI       | `ui/src/components/dashboard/WidgetDetailSheet.tsx`, `mobile-click-action.ts` | The tile opens the panel's content in a sheet               |
| UI       | `ui/src/i18n/locales/{en,fr}.json`                                            | New labels                                                  |
| Docs     | `docs/user/{equipments,dashboard}.md` + `.fr.md`                              | See the docs delta                                          |
| Registry | `plugins/registry.json`                                                       | `miele` entry with `owner` and `sha256`, in its own PR      |

The backend is unchanged.
