# Plugins and packages { #plugin-architecture-v2-current }

How an integration or a recipe is found, checked, installed, started and updated.
{ .sowel-lead }

Every integration and every recipe is a package distributed from GitHub (spec 053). A new Sowel has none: it downloads what the owner picks from a registry. To write one, see [Plugin development](../plugin-development.md) and [Recipe development](../recipe-development.md).

## Lifecycle of an integration { #integration-lifecycle }

```mermaid
flowchart TB
  accTitle: Lifecycle of an integration plugin
  accDescr: A package is chosen in the registry or in a personal source, downloaded, checked against its SHA-256 and extracted. It is then loaded and, once its settings are filled in, started. The registry samples its status and announces each change between connected and disconnected. An update unloads the plugin, replaces its files and loads it again. An uninstall unloads it and removes its files.
  source["Registry or personal source"]:::outside
  check["Download<br/>SHA-256, version, archive checks"]
  load["Load<br/>createPlugin, registration"]
  start["Start<br/>connects, declares its devices"]
  up["Connected"]:::key
  down["Disconnected"]:::quiet
  unload["Unload<br/>everything closed"]
  gone["Files removed"]:::quiet
  source --> check --> load --> start --> up
  up -- "link lost" --> down
  down -- "link back" --> up
  up -- "stop" --> unload
  unload -- update --> check
  unload -- uninstall --> gone
```

1. **Load.** At boot, `PluginLoader.loadAll()` goes through the `plugins` table, imports the entry file of each enabled package, calls `createPlugin(deps)` and registers the result in `IntegrationRegistry`. A package whose files are missing, after a restore for example, is downloaded first.
2. **Start.** `IntegrationRegistry.startAll()` starts the configured plugins one after the other and waits for each `start()`. Plugins that poll receive a `pollOffset`, 10 s more for each one, so that they do not all call their cloud at once. The offset shifts their polls and delays no start.
3. **Connected.** `start()` returning does not mean that the plugin is reachable: MQTT connections and cloud logins finish later. The registry samples `getStatus()` and emits `system.integration.connected` or `system.integration.disconnected` at each change, whatever the plugin itself emits.
4. **Run.** The plugin pushes values with `deviceManager.updateDeviceData()`. Orders reach it through `plugin.executeOrder()`.
5. **Update.** The plugin is unloaded, `PackageManager.updateFiles()` replaces its files, and it is loaded again. When the download fails, the previous version is started again.
6. **Uninstall.** The plugin is unloaded, then `PackageManager.removeFiles()` deletes its files.

`stop()` cancels the timers and closes the connections. The settings of an integration are rows of the `settings` table, named `integration.<id>.<key>`, and are edited in the interface.

## The four services { #core-services }

| Service                 | File                                       | Role                                                                                                                             |
| ----------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| **PackageManager**      | `src/packages/package-manager.ts`          | Downloads, installs, updates and removes the packages, integrations and recipes alike. Keeps their state in the `plugins` table. |
| **PluginLoader**        | `src/plugins/plugin-loader.ts`             | Loads the integrations: imports `dist/index.js`, calls `createPlugin`, registers. Downloads missing files at boot.               |
| **RecipeLoader**        | `src/recipes/recipe-loader.ts`             | Does the same for the recipes.                                                                                                   |
| **IntegrationRegistry** | `src/integrations/integration-registry.ts` | Holds the running integrations, starts and stops them, samples their status.                                                     |

## Distribution { #distribution-model }

Each package has its own GitHub repository, such as `mchacher/sowel-plugin-zigbee2mqtt`, and each release carries a prebuilt archive. The **registry** is the list of available packages. Sowel reads it from two places:

- `plugins/registry.json` on the `main` branch of Sowel's repository, kept in cache for an hour. Opening Connections or Recipes reads it at once through the GitHub API, at most every 10 minutes, and so does "Refresh" (spec 249).
- the copy of that file shipped in the Docker image, when GitHub does not answer.

Installing a package from **Administration > Connections**, or from **Recipes**, goes like this:

1. `PackageManager` asks GitHub for the release of the version named by the registry, even when the repository has a newer one.
2. It downloads the archive and checks its SHA-256 against the registry.
3. It extracts it to `plugins/<id>/`, on the `sowel-plugins` volume.
4. It adds a row to the `plugins` table.
5. The loader imports the package and registers it.

## Trust tiers { #trust-tiers-specs-089-136 }

Where a package comes from decides what proves its integrity (specs 089 and 136).

| Tier          | Source                                | Proof of integrity                                     | At install                               |
| ------------- | ------------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| **Official**  | Central registry, whitelisted owner   | SHA-256 in the registry, maintainer review             | Nothing to confirm                       |
| **Community** | Central registry, third-party owner   | SHA-256 in the registry, review of the registry change | A confirmation, once                     |
| **Personal**  | A GitHub repository added by an admin | SHA-256 pinned at the first install                    | A confirmation, then one at every update |

A **personal source** (spec 136) is a public GitHub repository that an admin adds, outside the central registry. `PersonalSourceManager` (`src/packages/personal-sources.ts`) keeps the `plugin_sources` table and a cached view of each repository's latest release.

- **The first install is trusted.** Sowel downloads the archive, shows its SHA-256 in a confirmation, then pins it in `plugins.pinned_sha256`. An update whose archive differs asks for a new confirmation. A restore downloads the release of the installed version and checks it against the pinned hash. If that release is missing, holds no package or is not the pinned archive, the latest one is tried under the same hash.
- **The checks of spec 089 apply unchanged**: hash, extraction flags, refusal of symbolic links that leave the folder.
- **Three more checks** apply to these packages only: the manifest's `repo` must match the source, the id must not be one of the registry's, and `sowelVersion` must accept this Sowel.
- An installed package carries `plugins.source`, `registry` or `personal`. The versions of a personal package are read in its own releases, never in the registry.

## Manifest { #plugin-manifest-format }

Each package has a `manifest.json` with its `id`, `type` (`integration` or `recipe`), `name`, `description`, `icon` (a Lucide name), `author`, `repo`, `version` and `tags`. The [manifest schema](../plugin-development.md#manifest-schema) describes every field.

## Order delivery when an integration is unreachable { #order-delivery-when-an-integration-is-unreachable }

An order sent to a disconnected integration never leaves Sowel. The order confirmation tracker (spec 141) keeps it, and sends it again **once** if the integration connects within a short window. A scheduled command replayed long after its time would do more harm than a lost one. The caller gets its error in both cases.

Some orders are never sent again: the impulse of a gate (spec 188), the keys of a remote (`media_key`), a volume (`set_volume`, spec 256), a camera's steps (`move_camera`) and the orders on its saved positions (spec 261).

Recipe instances start last at boot, because an instance evaluates and sends its orders as soon as it starts. Sowel first waits for the integrations to report connected, for a limited time, so that one unreachable cloud service cannot hold every automation. An order that still leaves too early is caught by the rule above. The API and the list of recipes do not wait.

### A failed or unanswered order { #a-failed-or-unanswered-order }

`EquipmentManager` tries an order that failed once more, 2 s later, except a gate impulse, a remote key, a camera's step or saved position: a plugin that reports an error may still have sent the first one. What may be sent again, here and when a device comes back, is decided in one place, `src/equipments/order-repeat.ts`.

Sowel waits 65 s for `executeOrder`, longer than any published plugin waits for one of its own calls. After that the order counts as failed, with an alarm on the integration, and `noAnswer: true` on `equipment.order.failed`. It may still have been carried out, so it is never sent again, whatever it is. An answer that comes later is only logged.

A zone order sends to all the integrations at the same time. Within one integration, the orders keep their sequence and each waits for the one before, 20 s at most.

### Where an order's effect is observed { #where-an-orders-effect-is-observed }

When `executeOrder` succeeds, the order has reached the integration. To know whether the device acted, the tracker watches for the ordered value to appear, and raises an alarm when it does not. It picks the reading to watch in this order:

1. the data binding with the order's alias, **on the device the order was sent to**;
2. the same binding on another device, when its type could report the ordered value;
3. the device's own data under the order's key. A cloud thermostat publishes there a state that nobody bound.

Without any of the three, the order is still tracked and sent again, but raises no alarm, since nothing could clear it.

The second rule looks at the type because an alias can carry two things. On an appliance with a clamp meter, `power` is both the boolean sent to the device and the watts read back, and the two never match (issue #901).

## Official packages { #current-official-plugin-ecosystem }

The list is `plugins/registry.json`, at the root of the repository, and the interface shows it under **Connections > Add** and **Recipes**. An official package is one whose repository belongs to an owner listed in `OFFICIAL_OWNERS` (`src/packages/registry-types.ts`); the registry also holds packages written by contributors.
