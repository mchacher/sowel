# Solite boxes and services { #annexes-and-services }

What runs beside the engine: the boxes of outbuildings, and the programs Sowel installs for itself.
{ .sowel-lead }

## Annexes { #annexes-spec-230 }

Spec 230. A Solite box automates an outbuilding on its own and answers a part of Sowel's API. Sowel is its client (`src/annexes/`). The interface calls it **Solite** (**Administration > Solite**, route `/solite`). The code, the tables and the API say `annex`.

```mermaid
flowchart LR
  accTitle: Sowel and a Solite box
  accDescr: The annex client keeps one WebSocket and one request queue per box. The mirror copies the box's rooms, devices and equipments into Sowel's tables, and the automations reader keeps in memory what runs on the box. An order on a mirrored equipment goes back to the box through the same queue.
  box["Solite box"]:::outside
  client["AnnexClient<br/>one per box"]:::key
  mirror["AnnexMirror<br/>rooms, devices, equipments"]
  reader["AnnexAutomationsReader<br/>recipes and modes of the box"]
  core["Sowel's managers<br/>zones, history, recipes"]:::quiet
  box -- "WebSocket, HTTP" --> client
  client --> mirror --> core
  client --> reader
  core -- "orders" --> client
```

### Attaching a box { #annex-attach }

`AnnexManager` holds the `annexes` table (migration `048`) and its rules: the pairing (`annex-pairing.ts`), 8 boxes at most, the removal, which also detaches the box, and the status of each link, in memory, with its `annex.*` events. A box attached again under the same `boxName` keeps its annex and gets a new token. The box's refusals are translated so that none is a 401.

The manager starts once the server listens and stops at shutdown. It does not start in shadow mode: a copy of a real installation must not take a live seat on the boxes, nor revoke the original's token on a removal.

The address must be the one the box itself accepts as `Host` (`annex-address.ts`): a private IPv4 address, `localhost` or `solite-<6 hex>`, over plain `http`. A name is resolved in IPv4 only (`annex-lookup.ts`), because a box does not answer an IPv6 question, and Sowel then calls the IP address.

### The link { #annex-link }

`AnnexClient` keeps one WebSocket to the box's `/ws`, with the token in the `Authorization` header and no `Origin`. It also sends the HTTP requests, one at a time.

| Case                                     | What happens                                    |
| ---------------------------------------- | ----------------------------------------------- |
| A request without an answer              | Given up after 10 s                             |
| The box answers 503 `Busy`               | Sent again once                                 |
| No frame for 45 s                        | The link is lost, with a new attempt every 10 s |
| The box closes with 4001, or answers 401 | `detached`, without any new attempt             |

### The mirror { #annex-mirror }

`AnnexMirror` keeps the box's devices, rooms and equipments as Sowel rows. It reads `/devices`, `/zones` and `/equipments`, writes the difference in one transaction, then emits the managers' usual events, or none when nothing changed.

- It runs when the link comes up, 2 s after the last structure event of the box, and when an event names a device or a key that Sowel does not know. A failed read changes nothing and is tried again 30 s later.
- The box's root zone becomes the zone named by the annex, under its parent zone. The box's own ids are kept in `annex_remote_id`.
- Values and statuses go through `DeviceManager.updateDeviceData` and `updateDeviceStatus`, like an integration's. Equipment data, zone summaries, history and recipes need no code of their own.
- After 60 s unreachable, or at once when detached, the annex's devices are marked offline.

**A mirrored row is changed on the box only.** The zone, equipment and device managers refuse any other change, from any caller, with a 409: `Managed by the annex "<name>": change it on the box` (`src/shared/annex-ownership.ts`). The mirror writes through `mirror*` methods, which return their events for the mirror to emit after the commit. Plugins are denied these methods by their scoped `DeviceManager`.

The devices belong to `solite`, an integration of the core (`solite-integration.ts`) without settings, connected when one annex is. It refuses `executeOrder`: orders go to the box's equipments, as below.

### Orders on a box { #annex-orders }

`EquipmentManager.runOrder` hands an order on a mirrored equipment to the `AnnexManager`, right after the checks "not found" and "disabled". Sowel does nothing else to it: no ventilation speed split, binding lookup, value check or inversion. The box gets `POST /api/v1/equipments/<its id>/orders/<alias>` with `{ value }` as received, and its answer becomes `equipment.order.executed` or `equipment.order.failed`. Routes, zone orders, recipes, modes and timed actions all come through here.

The order takes its turn in the client's queue.

| Case                                                      | Result                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| The link is down                                          | Fails at once with `Annex unreachable`, a 503 from the route |
| Its turn has not come after 10 s                          | Fails without being sent                                     |
| The box answers 503 `Busy`                                | Sent again once, after 500 ms                                |
| The connection cannot be made                             | Fails with `Annex unreachable`, and the link is dropped      |
| The connection is cut once the order is written           | Counts as sent: nobody knows what became of it               |
| No answer after 15 s (the box itself gives up at 12 s)    | Fails, its effect unknown, and the link is kept              |
| The link is lost while it waits, or before its second try | Never sent on the next link                                  |

The [order confirmation tracker](plugins.md#order-delivery-when-an-integration-is-unreachable) ignores these orders: they are never held, sent again or watched.

### What runs on the box { #annex-automations }

`AnnexAutomationsReader` (`annex-automations.ts`) reads the box's `/recipe-instances`, `/recipes` and `/modes` after each pass of the mirror, and 2 s after the last recipe or mode event of the box. Each event only reads what it concerns. The reads go one after the other through the client's queue, so an order waits behind one of them at most.

`recipe.instance.state.changed` causes a read only for an instance in error, because one that is not running sends no `.stopped` when it is disabled. `recipe.instance.error` gives an instance its error until it starts or stops again.

The result is kept in memory, the last known while the link is down, and served by `GET /api/v1/annexes/:id/automations`, with zones resolved through `annex_remote_id` and names in the language asked. `annex.automations.changed` says that it changed. Nothing is written to the database, and Sowel's own modes and recipes never see the box's.

### Finding boxes on the network { #annex-discovery }

`AnnexDiscovery` (`annex-discovery.ts`) looks for `_solite._tcp` with mDNS (`multicast-dns`), on UDP port 5353, shared with the system's responder.

- It asks at startup and when `GET /api/v1/annexes/discovered` is read, at most every 10 s. It also asks for the address of a box heard without one.
- It joins the PTR, SRV, TXT and A records, whatever packets they come in, and answers `http://<private IPv4>[:port]`. The TXT keys it reads are `name`, `version` and `attached`, all optional.
- A box is kept for a minute after it was last heard, and dropped at once when it says goodbye. 64 are kept at most.
- A socket that fails (port refused, no multicast) logs one warning, and the list stays empty. The same happens in Docker's bridge network, which hears nothing: the address is then typed by hand.
- It does not start in shadow mode.

See also the [user guide](../../user/annexes.md), the [API](../api-reference.md#annexes-spec-230) and [spec 230](https://github.com/mchacher/sowel/tree/main/specs/230-solite-annexes).

## Managed services { #managed-services-spec-238 }

Spec 238. `src/services/` installs and runs the programs a home needs beside Sowel, Mosquitto and Zigbee2MQTT, through the Docker socket. The page is **Administration > Connections** (spec 243), route `/connections`, where `/integrations`, `/plugins` and `/services` also lead. The code knows no integration and no service by name, and a test checks this.

!!! warning "The Docker socket gives control of the machine"

    Whoever controls Sowel controls the host. Self-update already relied on it.

| Class              | Role                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| **ServiceCatalog** | Reads `services/registry.json` from `main`, with a cache and the copy shipped in the image as a fallback                  |
| **DockerHost**     | The only module that talks to Docker, for the services and for self-update. It touches nothing without Sowel's own labels |
| **ServiceManager** | Holds the instances (`managed_service_instances`) and runs their operations one at a time                                 |
| **ServiceWiring**  | Links the instances to the plugins that need them, and writes the plugins' settings                                       |
| **SetupRunner**    | Carries out one form of the Connections page, from the download to the start (spec 243)                                   |

- **A catalog entry is data only**: an image pinned by digest, inputs, ports, volumes, files, environment, health, backup, and the capabilities it provides and requires. `manifest.ts` checks it against an allowlist (no privileged container, no host path, official owners only) and leaves out what it refuses.
- **From an instance to a container.** `container-spec.ts` adds `no-new-privileges` and no Linux capability beyond the entry's. `service-state.ts` derives the state from what Docker reports: its events, and a check at boot and every 60 s.
- **An update can go back.** It copies the data, starts the new image and waits for it to be healthy. Otherwise the previous image and the data return. The copy is kept until the new version is known to work, even across a restart of Sowel.
- **Wiring.** A plugin's manifest `requires` a capability, and the link writes its settings (`integration.<id>.*`). A list, such as the base topics, changes in place, because its order is part of the devices' identity. The wiring also tells an integration which service keeps it from connecting.
- **One form, one job.** `SetupRunner` downloads the integration, installs the services in order, links them, saves the settings and starts the integration. It checks everything first and runs one job at a time, in memory. A failure keeps what is done, and the same request goes on from there. `services/capabilities.json` says how each capability is named, filled in and tried. It is shipped with Sowel and never fetched: a new field in `services/registry.json` would make the versions already installed refuse the entry.
- **Backup.** `BackupManager` asks the services for their data (`services/<instance id>/` in the archive). A restore leaves it aside for the next boot, where each missing instance is made again.
- **Web interfaces** of the services go through `/services/<instance id>/ui/` (`service-ui-proxy.ts`), HTTP and WebSocket, for an administrator's session only. Sowel's cookie and `Authorization` header are removed on the way, and the relay closes with the session.
- **Shadow mode** lists the instances and changes nothing.

See also the [user guide](../../user/services.md), the [API](../api-reference.md#managed-services-spec-238), [operations](../deployment.md#managed-services-spec-238) and [spec 238](https://github.com/mchacher/sowel/tree/main/specs/238-managed-services).
