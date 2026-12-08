# Spec 234 — Plan

## Order

1. [x] Mockup of the Configuration row, validated by the user.
2. [x] Core: categories in `src/shared/types.ts` and `ui/src/types.ts`.
3. [x] Core: binding lists in `bindingUtils.ts`; tests.
4. [x] Core: `ui/src/lib/motion-sensitivity.ts` helper and tests; `MotionSensitivityPanel`; mount; i18n EN/FR.
5. [x] Core: docs (user equipments EN/FR, data-model equipments, plugin-development EN/FR).
6. [x] Core: validate, review, PR (branch `feat/234-pir-sensitivity`, worktree `../sowel-234`).
7. [x] Plugin: `src/sleepy-orders.ts` and tests; parser wiring; `executeOrder` routing; categories; README; manifest 2.11.0, `sowelVersion`.
8. [x] Plugin: PR on `sowel-plugin-zigbee2mqtt`.
9. [ ] Merge both with the user's go; core release; plugin release; registry bump PR.
10. [ ] Production: plugin update, bindings added on the PIR equipments, sensitivity `low` sent, deliveries checked over a day (AC1, AC4, AC7).

## Test Plan

### Modules to test

- Core `bindingUtils` (auto-binding and missing bindings for `sensor`).
- Core `zone-aggregator` (the new category is not aggregated).
- Core `ui/src/lib/motion-sensitivity.ts` (row state).
- Plugin `sleepy-orders.ts`.
- Plugin `z2m-parser` (categories) and `index` (`executeOrder` goes through the parser).

### Scenarios

| Module             | Scenario                                                                                              | Expected                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| bindingUtils       | Plan for a new `sensor` on a device with `motion_sensitivity` data and `set_motion_sensitivity` order | Both planned under alias `sensitivity`, data not historized |
| bindingUtils       | Existing `sensor` with motion bound, device now carries the categories                                | `computeMissingBindings` returns the two                    |
| bindingUtils       | Order `sensitivity` with no category (old plugin)                                                     | Not planned (unchanged behaviour)                           |
| zone-aggregator    | Zone with a sensor carrying `motion_sensitivity`                                                      | No aggregated field for it, motion unchanged                |
| motion-sensitivity | No request, reported `medium`                                                                         | Selected `medium`, not waiting, summary = value             |
| motion-sensitivity | No request, reported `null`                                                                           | Nothing selected, summary « unknown »                       |
| motion-sensitivity | Requested `low`, reported `medium`                                                                    | Selected `low`, waiting                                     |
| motion-sensitivity | Requested `low`, reported `low`                                                                       | Not waiting                                                 |
| sleepy-orders      | Keep on battery device, state carries pending value                                                   | Dropped, no resend, `info` log                              |
| sleepy-orders      | State carries old value, last send > 30 s                                                             | Republished, sends + 1                                      |
| sleepy-orders      | State with old value inside 30 s of the last send                                                     | No resend                                                   |
| sleepy-orders      | New value for the same key                                                                            | Replaces the pending one                                    |
| sleepy-orders      | 10 sends without confirmation                                                                         | Dropped, `warn`                                             |
| sleepy-orders      | 7 days since first send                                                                               | Dropped, `warn`                                             |
| sleepy-orders      | Mains device                                                                                          | `keep` ignored, nothing pending                             |
| sleepy-orders      | Device gone from `bridge/devices`                                                                     | Pending dropped                                             |
| sleepy-orders      | Publish fails (MQTT down) on resend                                                                   | Entry kept, sends unchanged                                 |
| z2m-parser         | Device with `occupancy` and enum `sensitivity`                                                        | Data `motion_sensitivity`, order `set_motion_sensitivity`   |
| z2m-parser         | `sensitivity` on a device without `occupancy`                                                         | Unchanged (`generic` / no category)                         |
| index              | `executeOrder` on a battery device, scalar                                                            | Published once now and kept                                 |
| index              | `executeOrder` with a composite object                                                                | Published, not kept                                         |

The core scenario of `sleepy-orders` (resend on wake, drop on echo) is checked failing once with the resend removed.
