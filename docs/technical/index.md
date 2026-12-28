# Technical guide

How Sowel is built, how to call it, how to extend it and how to run it.
{ .sowel-lead }

## Which page for which job { #sections }

<!-- prettier-ignore-start -->

<div class="grid cards" markdown>

-   :material-sitemap-outline: **[Understand the engine](architecture.md)**

    The path of a message, the parts of the engine and where their code is. Start here.

-   :material-database-outline: **[Read the data model](data-model.md)**

    Devices, equipments, zones, modes and recipes: types, tables and events.

-   :material-lightning-bolt-outline: **[Follow the energy](architecture/energy.md)**

    Who gets the sun, what it costs, and how a car charge is counted.

-   :material-api: **[Call the API](api-reference.md)**

    Every REST route, the roles that may use it, and the WebSocket.

-   :material-puzzle-outline: **[Write a plugin](plugin-development.md)**

    Bring a new brand or a new protocol into Sowel.

-   :material-script-text-outline: **[Write a recipe](recipe-development.md)**

    An automation that anyone can install and set up.

-   :material-server-outline: **[Run a server](deployment.md)**

    Install, update, back up, restore and repair.

-   :material-source-pull: **[Change the code](contributing.md)**

    Development setup, conventions, tests and pull requests.

-   :material-history: **[Find why it is so](../specs-index.md)**

    One line per feature ever designed, with its specification.

</div>

<!-- prettier-ignore-end -->

## How it works, in one picture { #overview }

A **plugin** translates each protocol or cloud service. From there every message goes through the same chain, and each step tells the next one about a change by an event.

```mermaid
flowchart LR
  accTitle: The path of a message in Sowel
  accDescr: A device reports to its plugin, which updates the device manager. The equipment manager, the zones and the recipes follow, each one triggered by an event. A recipe can send an order, which goes back to the device through the plugin.
  D["Device<br/>a sensor, a relay"]:::outside --> P["Plugin<br/>translates"]
  P --> E["Equipment<br/>what is in the room"]
  E --> Z["Zone<br/>sums up the room"]
  E --> R["Recipe<br/>decides"]:::key
  Z --> R
  R -- order --> E
```

- **A device is what is on the network, an equipment is what is in the room.** People and recipes only deal with equipments. See [Key concepts](architecture.md#key-domain-concepts).
- **Changes travel as events**, on a typed bus. See [The reactive pipeline](architecture.md#reactive-pipeline).
- **Every integration and every recipe is a plugin**, in its own repository. A new Sowel has none. See [Plugins and packages](architecture/plugins.md).

## Specs index { #specs-index }

Each feature starts as a specification, in `specs/NNN-name/` in the repository. This guide quotes their numbers, and the [specs index](../specs-index.md) lists them all with a summary and a status.
