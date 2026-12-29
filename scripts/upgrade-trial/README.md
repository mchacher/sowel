# Upgrade trial

Does a house that runs on the last release live the same after the update? This runs both versions for real and compares them.

```bash
npm run test:upgrade                                  # last release -> this folder
npm run test:upgrade -- --new ../other-checkout       # -> another folder, with its node_modules
npm run test:upgrade -- --old v1.108.0 --new v1.109.0 # tags are built in node_modules/.cache
npm run test:upgrade -- --db /path/to/copy.db         # start from a copy of a real database
```

About one to two minutes once the versions are built. It exits with 1 when something differs and nobody announced it. Other options: `--expected <file>`, `--report <file>`, `--keep` (leaves the houses in the temporary folder).

## What it does

1. Starts the old version on an empty folder and builds a house through the public API: the devices of the safety net and of every published plugin (`plugin-declarations.json`), equipments of every type, modes, buttons, charts, MQTT and notification publishers, instances of the published recipes, a Solite box.
2. Copies that house. One copy updates to the new version, the other stays. Both live the same day, at the same hour.
3. Compares what the API answers, and what each command, intent, zone order, mode, button and event sends to the devices, the broker, the phone, the box and InfluxDB.
4. Starts the old version again on both copies and compares again: going back must work.

Nothing leaves the machine but the download of the published recipes, checked against the registry. `guard.mjs` refuses every other connection. The plugins are stand-ins (`plugin/index.js`) that declare what the published ones declare, with the names of their time: their own code needs a cloud or a radio.

## When it fails

A difference is either a defect or a change made on purpose. In the second case, announce it in `expected.json`:

- `renames`: a category that has a new name. It must then change everywhere it applies, or the trial fails.
- `allowed`: any other difference, as a regular expression on its path, with the reason. `types` limits it to equipment types, `when` to what the equipment says at that moment, `before` and `after` to one value (`null`: absent), `back` to the return to the old version. Name roles and types, never an equipment: a real house has its own names.

`since` is the release the table was written against. From any other release the table is ignored, so nothing has to be cleaned after a release: the next change starts a new table.

`NOT TESTED`, at the end of the output and as a warning in CI, lists what the house gave no occasion to try: a rename nothing carries, or a published recipe that has no instance in `house.ts`. It fails nothing: add the missing case.

## A real database

`--db` copies the file, with its `-wal` if there is one, and never opens it. The equipments, modes and recipes are the real ones; the devices report their last known values, then nothing new. Settings hold secrets and the report holds the names of the house: keep both on your machine, and remove the houses if you used `--keep`. They are deleted at the end otherwise, and when you stop the trial with Ctrl-C.

The table names some equipments and counts of the trial's own house. For another house, give a table of its own with `--expected`, and keep it out of the repository.

A recipe that is not in the registry of the old version is not installed: its instances stay stopped on both sides.

## What it does not see

- The interface. See `ui/src/safety-net/`.
- The code of the integration plugins, only their declarations.
- A chart drawn from InfluxDB: it checks what is written. `npm run test:e2e` runs a real one.
- What waits for more than five seconds: the clock moves with the trial, not with the timers. Recipes are started, their delays do not elapse.
- Versions older than the last release, unless asked with `--old` and a table of their own.
