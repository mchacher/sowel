# Testing strategy { #testing-strategy }

Which level of test catches what, and where to add yours.
{ .sowel-lead }

| Level                                 | Question it answers                                           | Where                                                 | When it runs                                       |
| ------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| [Unit](#unit)                         | Does this function or service do its job?                     | `*.test.ts` beside the code                           | Every pull request                                 |
| [Safety net](#safety-net)             | What does Sowel do with each equipment type, on each surface? | `src/test-helpers/safety-net/`, `ui/src/safety-net/`  | Every pull request                                 |
| [Frozen contracts](#frozen-contracts) | Is a name that others rely on still there?                    | `equipment-contracts.test.ts`, `former-names.test.ts` | Every pull request                                 |
| [Upgrade trial](#upgrade-trial)       | Does an existing house live the same after the update?        | `scripts/upgrade-trial/`                              | Pull requests that change the engine, each release |
| [Interface](#interface)               | Does the screen show and send the right thing?                | `*.test.tsx` in `ui/src/`                             | Every pull request                                 |
| [Real InfluxDB](#real-influxdb)       | Is the energy counted right, down to the curves?              | `e2e/`                                                | By hand, needs Docker                              |

`npm run validate` runs the levels of every pull request, with the type checks and the lint.

## Unit { #unit }

The service under test is the real one, on an in-memory SQLite database that went through every migration, with fake timers. What is outside Sowel is faked: a plugin, a broker, a cloud. A bug fix starts with the test that shows the bug.

A route is tested with its real validation and its real manager. A mocked manager accepts what the real one refuses.

## Safety net { #safety-net }

Tables written by hand say, for each equipment type and the devices that exist for it, what the form binds, what each screen shows and what each command sends to the plugin. The backend and the interface read the same tables.

A refactoring changes no line. A change that is meant to be seen changes its lines, and the diff of the tables shows a reviewer what moves. What Sowel does wrong today is listed apart, in `known-defects.ts`, with its issue.

## Frozen contracts { #frozen-contracts }

Plugins, recipes, charts, buttons and Solite boxes live outside this repository and use names defined in it.

- The **roles** of the 34 equipment types are listed as they were released: one may be added, none renamed or removed.
- The **categories** may change, if the former name is still understood. `former-names.ts` translates it, and its test lists every former name.
- `plugin-declarations.json` records what the published plugins declare. The safety net and the upgrade trial both read it.

## Upgrade trial { #upgrade-trial }

The levels above test the new code alone. This one starts the last release for real, builds a house on it, then lives the same day on both versions and compares: what the API answers, and what each command, zone order, mode, button and recipe sends. It then goes back to the last release.

```bash
npm run test:upgrade
npm run test:upgrade -- --db /path/to/copy.db
```

A difference fails, unless `expected.json` announces it with its reason. That file is therefore the list of what an update changes for an existing house. The [README](https://github.com/mchacher/sowel/blob/main/scripts/upgrade-trial/README.md) gives the options and what the trial does not see.

On a pull request, the job is not one of the required checks and does not block a merge. Read it before merging: a red one means that an installation will notice. **On a release it stops everything**: no image is built. Run it on `main` before tagging.

## Interface { #interface }

Components are mounted in jsdom with the real stores and translations, and the requests are intercepted. They check what is displayed and what is sent, not how it looks: look at a visual change on a running Sowel, in light and dark, on a phone width.

A few tests read the source rather than a screen: contrast of the colours, missing translations, buttons and shapes that leave the [design system](https://github.com/mchacher/sowel/tree/main/design-system).

## Real InfluxDB { #real-influxdb }

`npm run test:e2e` starts a built Sowel and InfluxDB in Docker and checks the energy of a home with panels and a battery, clock changes included. Run it when `src/energy/`, `src/history/` or a downsampling task changes.

## Which level for my change? { #which-level }

- **A new function or a fix**: a unit test.
- **A new equipment type, or a device that binds in another way**: a line in the safety net.
- **A renamed or removed name**: refuse it for a role. For a category, translate the former name, then announce it in the upgrade trial.
- **A migration, or a change in what is stored**: run the upgrade trial.
- **A new screen or control**: an interface test, and a look at the real thing.
