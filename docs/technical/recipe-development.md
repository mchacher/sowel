# Recipe developer guide

How to create a new recipe for Sowel.
{ .sowel-lead }

## Architecture

A recipe is a reusable automation template. Users instantiate recipes with parameters (slots) to create running automation instances.

Since specs 053/054, **recipes are external packages in their own GitHub repos** (e.g. `mchacher/sowel-recipe-schedule-on-off`): nothing recipe-specific lives in the Sowel repo. A recipe package ships a `manifest.json` (`type: "recipe"`) and a compiled `dist/index.js` exporting a `createRecipe()` factory. The `RecipeLoader` imports it at startup and registers the returned definition.

```
Recipe package (GitHub repo, released as sowel-recipe-<id>-<version>.tar.gz)
  -> PackageManager installs -> RecipeLoader imports dist/index.js
    -> createRecipe(): RecipeDefinition -> RecipeManager.registerExternal()
      -> GET /api/v1/recipes -> UI shows available recipes
        -> User creates instance with params
          -> validate() -> createInstance() returns { stop }
            -> Recipe subscribes to EventBus events and reacts
```

Distribution follows the same conventions as integration plugins (release tarball, registry entry or personal source), see [plugin-development.md](plugin-development.md#publishing-and-versioning). For your own instance, the fastest loop is a **personal source** (spec 136): add your repo on the Recipes page (Store tab), install through the TOFU confirmation, publish a release per iteration. The Sowel repo also ships a Claude Code skill, `sowel-recipe-dev`, that walks through this whole guide.

## Creating a recipe

### 1. Scaffold the package repo

Repo naming: `sowel-recipe-<id>`. Layout:

```
sowel-recipe-<id>/
  manifest.json        # id, type: "recipe", name, version, icon, repo, i18n, sowelVersion
  package.json         # "type": "module", scripts: build / test
  tsconfig.json        # module + moduleResolution: "NodeNext", outDir dist
  src/index.ts         # exports createRecipe()
  src/index.test.ts    # vitest
```

The manifest `repo` field must equal the GitHub repo the package is served from, and the `id` must not collide with a registry entry (both enforced at install since spec 136).

### 2. Export the factory

Recipe packages never import Sowel core: they mirror the few types they need (copy them from `src/shared/types.ts`: `RecipeDefinition`, `RecipeSlotDef`, `RecipeInstanceHandle`) and export a factory:

```typescript
export function createRecipe(): RecipeDefinition {
  return {
    id: "my-recipe",
    name: "My Recipe", // English (fallback)
    description: "What it does",
    slots: [
      // ...see Slots section below
    ],
    i18n: {
      // ...see Translations section below
    },
    validate(params, ctx) {
      // Throw with a clear message if params are invalid
    },
    createInstance(params, ctx) {
      // Subscribe to events, arm timers...
      return {
        stop() {
          // Clear every timer, unsubscribe everything (must be idempotent)
        },
      };
    },
  };
}
```

`RecipeManager` calls `createInstance()` per running instance; the returned handle's `stop()` is invoked on disable, param update (stop -> validate -> createInstance), recipe update, and shutdown.

`stop(reason?)` receives why the instance stops. The argument is optional: a recipe that ignores it keeps working as before, and older recipes are unaffected.

| `reason`   | When                                                                                                                                            | What a recipe should do                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `restart`  | param update that keeps the same equipments and zone, recipe package update, restart: the same instance starts again right away                 | Clear timers and subscriptions, but leave the load as it is (no off/close, no flicker) |
| `disable`  | the user or a mode switched the instance off, or a param update changed an equipment or zone slot (the new instance does not know the old ones) | Hand the load back: switch off what the recipe turned on, close what it opened         |
| `delete`   | the instance is deleted                                                                                                                         | Same as `disable`: nothing will drive the load any more                                |
| `shutdown` | the engine is stopping; enabled instances start again at boot                                                                                   | Clear timers and subscriptions; leave the load alone, it is picked up again at boot    |

When `reason` is undefined (an older caller), behave as you did before.

### 3. Write tests

Create `src/index.test.ts` in the recipe repo (vitest). Follow the pattern of `sowel-recipe-schedule-on-off`:

- Build a fake `ctx` (log, state, eventBus with capture, equipment accessors)
- Fake timers (`vi.useFakeTimers()`)
- Test validation, event handling, timer behavior, and that `stop()` cleans everything

## Slots

Slots define the parameters users configure when creating an instance.

```typescript
interface RecipeSlotDef {
  id: string; // Unique within recipe (e.g. "lights", "timeout")
  name: string; // English label (fallback)
  description: string; // English description (fallback)
  type: "zone" | "equipment" | "number" | "duration" | "time" | "boolean";
  required: boolean;
  list?: boolean; // Allow multiple values (equipment lists)
  defaultValue?: unknown;
  unit?: string; // "°C", "W"…
  advanced?: boolean; // Folded under "Advanced settings"
  constraints?: {
    equipmentType?: EquipmentType | EquipmentType[]; // Filter equipment selector
    min?: number;
    max?: number;
    crossZone?: boolean; // Allow picking equipments from any zone
    includeDescendants?: boolean; // Widen candidates to descendant zones
  };
}
```

### Equipment slot scope: `crossZone` and `includeDescendants`

By default, an `equipment` slot's picker is filtered to equipments that live in the recipe's `zone`. Two constraints widen that set:

| Constraint           | Effect                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crossZone`          | Lets the user pick an equipment from **any** zone in the system. Useful for triggers like "the gate" that semantically belong to a different zone than the action.  |
| `includeDescendants` | Widens the candidate set to the recipe zone **plus all descendant zones**. Useful when the actuators (e.g. lights) live in subzones rather than directly in `zone`. |

The two flags are independent: `crossZone` ignores zone scope entirely, while `includeDescendants` keeps the zone-rooted scope but recursively includes children. A picker with both set behaves like `crossZone` alone.

```typescript
slots: RecipeSlotDef[] = [
  { id: "zone", name: "Zone", description: "...", type: "zone", required: true },
  {
    id: "trigger",
    name: "Trigger equipment",
    description: "Equipment whose state change fires the recipe",
    type: "equipment",
    required: true,
    constraints: { crossZone: true }, // can be in another zone
  },
  {
    id: "lights",
    name: "Lights",
    description: "Lights to turn on",
    type: "equipment",
    required: true,
    list: true,
    constraints: {
      equipmentType: ["light_onoff", "light_dimmable"],
      includeDescendants: true, // lights may live in subzones of `zone`
    },
  },
];
```

**Common slot patterns:**

| Slot type   | UI control      | Value format                       |
| ----------- | --------------- | ---------------------------------- |
| `zone`      | Auto-filled     | Zone UUID                          |
| `zone` list | Zone checkboxes | Zone UUID[]                        |
| `equipment` | Dropdown/check  | Equipment UUID (or UUID[] if list) |
| `duration`  | Numeric + min   | `"10m"`, `"30s"`, `"1h"`           |
| `number`    | Numeric input   | Numeric value                      |
| `time`      | Time picker     | `"HH:MM"` string (24h)             |
| `boolean`   | Toggle          | `true` / `false`                   |
| `select`    | Dropdown        | chosen option `value` (string)     |

**Zone list slot (spec 233).** A slot `{ type: "zone", list: true }` lets the user tick any zones of the house, listed in tree order. The value is an array of zone ids, possibly empty. It never stands for the instance's own zone: that stays the non-list `zone` slot, which the core reads to place the instance. Resolve the ids at start with `ctx.zoneManager.getById` and read each zone's data with `ctx.zoneAggregator.getByZoneId`; a zone deleted later returns `null`.

**`select` slot (spec 126).** Provide `options: { value: string; label: string }[]`; `label` is the English fallback. Per-language option labels live in the recipe's i18n under `slots[<id>].options[<value>]`. The chosen option's `value` is stored as the param. Use it for a small closed list of named choices (e.g. "fixed time / sunrise / sunset").

**Conditional visibility (spec 126).** Any slot can declare `hiddenWhen: { slot: "<otherSlotId>", equals: <value | value[]> }`. The recipe form hides that slot (removes it from the layout, keeping the remaining fields aligned) when the referenced sibling's effective value (its param, or its `defaultValue` when untouched) matches. Pairs naturally with a `select`: e.g. a fixed-time picker `hiddenWhen` the kind select is `["sunrise", "sunset"]`, and an offset `hiddenWhen` it is `"time"`, so only the relevant field shows.

**Units and advanced settings (spec 254).** Two optional fields help the form; an older Sowel ignores them.

- `unit: "°C"` is written inside a number field and read by screen readers. Keep it out of the slot's name. A `duration` already shows minutes.
- `advanced: true` folds the slot under « Advanced settings ». As soon as one slot has it, the recipe decides for all of them. Without it, the optional slots out of any group are folded.

**What the form does by itself.** Give a `defaultValue` whenever there is a sensible one: « Restore » appears under a value that differs from it, and a group whose slots all have a default is always shown. An optional group with a slot that has none, such as a second time range, waits behind a « + ». A required equipment with a single candidate is picked at activation. `constraints.min` and `max` are checked before sending, with a message in the user's language, but `validate()` must still check them: the API does not go through the form.

## Translations (i18n)

Translations travel with the recipe, not in the platform locale files. This allows recipes to be hot-loaded without modifying `fr.json`/`en.json`.

### How it works

Each recipe defines an `i18n` record mapping language codes to translated names, descriptions, and slot labels:

```typescript
override readonly i18n: Record<string, RecipeLangPack> = {
  fr: {
    name: "Ma recette",
    description: "Ce qu'elle fait",
    slots: {
      lights: { name: "Lumieres", description: "Lumieres a controler" },
      timeout: { name: "Delai", description: "Delai avant extinction" },
    },
  },
  // Add more languages as needed
};
```

### Type definitions

```typescript
interface RecipeLangPack {
  name: string;
  description: string;
  slots?: Record<string, RecipeSlotI18n>; // Keyed by slot id
}

interface RecipeSlotI18n {
  name: string;
  description: string;
}
```

### Resolution in the UI

The frontend uses helpers from `ui/src/lib/recipe-i18n.ts`:

```typescript
recipeName(recipe, lang); // Recipe name with fallback
recipeDescription(recipe, lang); // Recipe description with fallback
recipeSlotName(recipe, slot, lang); // Slot name with fallback
recipeSlotDescription(recipe, slot, lang); // Slot description with fallback
```

Fallback chain: `i18n[lang].name -> recipe.name` (English embedded in class).

### Adding a new language

Add a new key to the `i18n` record in your recipe class. No platform files to modify.

## Dashboard tile (spec 169)

A recipe can offer a **tile on the Dashboard**, next to the equipment widgets it acts on. It is opt-in: a definition without `tile` is never listed in the widget picker and cannot be pinned. Most recipes have nothing worth watching at a glance and should declare nothing.

```typescript
export function createRecipe(): RecipeDefinition {
  return {
    id: "delivery-gate",
    // ...
    actions: [{ id: "set_mode", type: "cycle", stateKey: "mode", options: [...] }],
    tile: {
      icon: "Truck",              // key from the tile icon set (below)
      summaryKey: "summary",      // default; omit to use it
      countdownKey: "timerExpiresAt", // default; omit to use it
      actions: ["set_mode"],      // which of your actions get a control
      confirm: true,              // this tile moves something physical (spec 171)
      confirmParam: "confirmFromDashboard", // ...unless the user says otherwise
      confirmFrom: "gate",        // ...or unless the equipment itself has an answer
    },
  };
}
```

### What the tile renders

Everything comes from **instance state** your recipe writes with `ctx.state.set()`, and every element is optional: a key your state does not carry renders nothing rather than an empty slot.

| Element     | Source                                                 | Notes                                                                                                                                                                                               |
| ----------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icon        | `tile.icon`                                            | Closed set: `ChefHat`, `Clock`, `DoorClosed`, `Droplets`, `Fan`, `Flame`, `Lightbulb`, `Snowflake`, `Sun`, `Thermometer`, `Timer`, `Truck`, `Waves`, `Zap`. An unknown key falls back to `ChefHat`. |
| Title       | the widget label, else your recipe's localized name    | The user can rename a tile; their label wins.                                                                                                                                                       |
| Status line | `state[tile.summaryKey ?? "summary"]`                  | A short string. Keep it under ~40 characters: a tile is ~240 px wide.                                                                                                                               |
| Countdown   | `state[tile.countdownKey ?? "timerExpiresAt"]`         | An **ISO-8601 instant**. The UI ticks it down each second and hides it once passed.                                                                                                                 |
| Controls    | the `tile.actions` ids, matched against your `actions` | Rendered as the same pill the recipe row shows. An id you do not declare in `actions` is skipped.                                                                                                   |

These are the same three state keys the recipe row already renders on the zone page, so a recipe that publishes them gets a coherent presentation on both surfaces.

```typescript
// Inside createInstance — what makes the tile live.
ctx.state.set("summary", `Ouvert pour le livreur — refermeture à ${hhmm}`);
ctx.state.set("timerExpiresAt", new Date(Date.now() + holdMs).toISOString());
ctx.state.set("mode", "short"); // the stateKey your cycle action reads
```

Publish the resting value of a cycle action's `stateKey` from the start of `createInstance`, not only when something happens: the control does not render while its state key is absent, so a tile whose recipe is idle would show no button at all.

### A click on the tile fires its control (spec 171)

When a tile renders **exactly one** control, a click anywhere on the card fires it: the same cycle, the same next value as the pill, which stays where it is for anyone who prefers to aim. Two controls and the card stays inert: it would have to guess which one you meant. So does a tile with no control at all, a disabled instance, and a Dashboard in edit mode.

`confirm: true` says that firing this tile **moves something physical**: a gate, a door, a pump. The card then asks before it acts, naming the position it is about to switch to: a slide-to-confirm sheet on a touch screen, a two-button dialog with a mouse (spec 196; until then the desktop click fired directly). The pill is never guarded: a 10 px target is already an aim.

`confirmParam` names one of your **`boolean` slots**, and hands that choice to the user: the recipe's equivalent of the confirmation toggle a gate equipment carries. Whatever the instance answers wins; `confirm` is only the default for an instance that was never asked, so adding the slot to an existing recipe never silently drops the guard on the instances already running.

**`confirmFrom` is the one to reach for first.** It names one of your **`equipment` slots**: the equipment the tile's single control actuates. When that slot resolves, **that equipment's own "Confirmation before action" (spec 146) decides, and `confirm` and `confirmParam` are not consulted at all.**

That is not a precedence detail, it is the point: without it, the same physical gate is asked about in three places, and two of them can disagree. Somebody turns the guard on for their Portail equipment and still gets a recipe tile that fires on a tap. With `confirmFrom`, the answer is given **once, on the equipment**, and every surface that actuates it asks the same question.

Only your recipe knows whether such a derivation is meaningful (an action touching several equipments, or none directly, or doing more than an equipment's own order cannot derive anything), which is why this is a declaration and not something the core infers. When you name no slot, or the slot does not resolve (the user left it empty, the equipment was deleted), `confirmParam` and then `confirm` decide as before. An unresolvable slot is **never** read as "do not ask".

```typescript
// A slot the user can untick, and a tile that reads it.
slots: [
  {
    id: "confirmFromDashboard",
    name: "Confirm before acting from the Dashboard",
    description: "On a phone, ask for a slide before the tile opens the gate.",
    type: "boolean",
    required: false,
    defaultValue: true,
  },
],
tile: { icon: "Truck", actions: ["set_mode"], confirm: true, confirmParam: "confirmFromDashboard" },
```

```typescript
// Better, when the tile's control actuates one equipment your recipe already
// takes as a slot: the user answers once, on the gate, for every surface.
slots: [{ id: "gate", name: "Gate", type: "equipment", required: true, /* ... */ }],
tile: { icon: "Truck", actions: ["set_mode"], confirm: true, confirmFrom: "gate" },
```

Declare `confirm` on a tile whose action opens something, and leave all three out for a tile that only picks a comfort mode. A core older than 1.66 ignores the fields, as it ignores every part of a `tile` it does not know.

### Rules worth knowing

- The tile follows the instance live over the `recipe.instance.state.changed` event, no polling, nothing to declare.
- A **disabled instance** renders greyed with its controls suppressed. It is not hidden: a user who disabled a recipe should see why the tile went quiet.
- Removing `tile` in a later version does **not** delete a user's widget; it renders as unavailable. Removing it is therefore a user-visible change, worth a release note.
- The tile shows state; it does not configure. Parameters stay on the zone page.

## On the zone page (spec 198)

The zone page's Behaviors panel shows each instance as a two-line row, and reads three things your recipe provides:

| What        | From                      | Rule                                                                                                                                                                         |
| ----------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icon        | `icon` in `manifest.json` | A Lucide name from the set the official registry uses (`Eye`, `Fan`, `Thermometer`, …, `ui/src/lib/recipe-icons.ts`). Any other falls back to `ChefHat`.                     |
| Second line | `state.summary`           | Shown after the equipment and a comma: « Poele, Erreur A01 après 1 min ». Keep it short, in the user's language, and never use a middle dot (U+00B7) or an em dash (U+2014). |
| Alarm       | `state.alarm === true`    | A red dot on the icon and the line in red, while the instance is enabled. Say it in the summary too (« Erreur A02 en alarme »): the UI adds no word.                         |

Several instances of one recipe in a zone are grouped under the recipe's name, one line each, so the summary is what tells them apart: lead it with what makes this instance different (the watched value, the target).

## The mode on equipment cards (spec 201)

A cycle action can name the equipment its mode applies to. The Dashboard card of each such equipment then shows the current mode as a pill under its title, on a computer and on a phone, for every equipment widget type:

```typescript
actions: [
  {
    id: "set_mode",
    type: "cycle",
    stateKey: "currentMode",
    options: [...],
    targets: ["thermostat"], // ids of your `equipment` slots the mode applies to
  },
],
```

`targets` is a declaration, never inferred: an `equipment` slot does not say whether your recipe drives that equipment or only reads it, and a pill on the buttons that switch the mode would be wrong. Name only the slots you **drive**; a list slot puts the pill on each of its equipments.

The card shows a pill when the instance is enabled, a target slot holds the equipment, and `state[stateKey]` is one of the action's `options`. The label is the option's, translated like the zone page's mode pill. Publish the resting value from the start of `createInstance` (as for the tile), or the pill appears only after the first change. A click on the pill sends your cycle action with the next option (`{ mode: <value> }`), as the zone page does: on the computer card, and in the phone panel, since the phone card is itself a button. Every role may fire your actions (#1211), so use `onAction` to choose among what the admin configured, never to reconfigure the instance. An equipment whose phone tap acts at once (a `switch`) opens no panel; there the mode is changed from your tile or the zone page.

A core older than spec 201 ignores the field, and a recipe without it shows no pill.

### Options that need a setting (#1210)

An option that only makes sense once the user has filled a slot says so with `requiresParam`:

```typescript
options: [
  { value: "eco", label: "Eco" },
  { value: "cocoon", label: "Cocoon", requiresParam: "cocoonTemp" },
],
```

Every mode control (the tile, the zone page, the recipe row, the equipment cards) then skips it while that parameter is absent, `null`, an empty string or an empty list; `0` and `false` count as set. The core filters on nothing else: it knows no slot of your recipe by name, so an option without `requiresParam` is always offered. Still ignore such a mode in `onAction` when its setting is missing, since the API can send it anyway, and do so before anything else the action would change. A core older than #1210 ignores the field and still hides, by name, an option `cocoon` without `cocoonTemp` or `night` without `nightTemp`.

## Publishing data on an equipment (spec 214) { #publishing-data-on-an-equipment-spec-214 }

A recipe can give an equipment a value no device reports: a washing machine's run state read on a metering plug, say. The value shows as a binding of the equipment, so its card, its panel, its history, the binding pickers and other recipes (`state-watch`) read it like any other. Declare it, then publish it:

```typescript
slots: [{ id: "equipment", name: "Machine", type: "equipment", required: true, description: "" }],
publishes: [
  {
    slot: "equipment", // one of your `equipment` slots
    alias: "state",
    type: "enum", // "number" | "boolean" | "enum" | "text"
    category: "appliance_state",
    enumValues: ["off", "ready", "running", "finished"],
  },
],
createInstance(params, ctx) {
  const eq = params.equipment as string;
  ctx.helpers.equipmentData.publish(eq, "state", ctx.state.get("cycle") ?? null);
  // … later, on each change:
  ctx.helpers.equipmentData.publish(eq, "state", "running");
  return { stop() {} };
},
```

- **The binding.** While the instance runs, the equipment carries `virtual:recipe:<instanceId>:<alias>`, with your type, category and values, and your recipe's name where a surface names a binding's source. It is `null` until your first publish, and goes when the instance stops (disabled, deleted, updated, package updated). It is always historized.
- **Publish at start.** The core keeps nothing across a restart: republish from your own `ctx.state` at the start of `createInstance`, or the value stays `null` until the next change.
- **The rules.** The core refuses a declaration on a slot that is not an `equipment` slot, an `enum` without `enumValues` or a duplicate (the recipe does not load). It refuses an instance whose equipment already has that alias from a device, or from another enabled instance (`400` naming the conflict). `publish` returns `{ ok: false, reason }`, never throws, for an alias you did not declare, an equipment outside the slot, a value that does not fit the type, or an alias a device binding took since. `null` always fits. Each refusal is logged once per instance.
- **A device wins.** A device binding added later with the same alias replaces yours. An alias the core derives itself (a gate's `state`, a pool cover's `cover_state`) cannot be published.
- **Stop.** When the instance stops, a value it left is cleared to `null` for live consumers. A closure from an earlier start (a timer `stop()` missed) publishes nothing.
- **Older cores.** `ctx.helpers.equipmentData` is absent before spec 214: require it with your package's `sowelVersion`, or check for it.

## RecipeContext

The `ctx` object injected into `validate()` and `createInstance()` provides:

| Property                                   | Type               | Purpose                                                                                                                        |
| ------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `eventBus`                                 | `EventBus`         | Subscribe to typed events                                                                                                      |
| `equipmentManager`                         | `EquipmentManager` | Query equipment state                                                                                                          |
| `zoneManager`                              | `ZoneManager`      | Query zone definitions                                                                                                         |
| `zoneAggregator`                           | `ZoneAggregator`   | Query aggregated zone data                                                                                                     |
| `state`                                    | `RecipeStateStore` | Persist key-value state (survives restart, auto-notifies UI on mutations)                                                      |
| `log(msg, level?)`                         | function           | Write to recipe execution log                                                                                                  |
| `dispatchOrder(equipmentId, alias, value)` | function           | Send an order attributed to this instance (resolves to `{ success, error? }`, rejects when the order cannot be sent: catch it) |

Send orders with `ctx.dispatchOrder`, not `ctx.equipmentManager.executeOrder`: only the former tells Sowel which recipe sent the order, so the Activity feed can name it (issue #1122).

On or off is the category `on_off_state` on every equipment, lamps included, and the order that switches it is `toggle_power` (spec 264). Before Sowel 1.109.0 a relay had `light_state` and `light_toggle`, a pool pump `pool_pump_toggle`. A recipe whose manifest does not ask for `"sowelVersion": ">=1.109.0"` still reads those names from `equipmentManager`, so an older recipe keeps working: once you ask for 1.109.0, read the current ones. On a thermostat or a media player bound with a metering plug, the plug's order has no category: `toggle_power` is the equipment's own.

Sowel 1.110.0 renames more categories (spec 271): the [table of current and former names](plugin-development.md) is in the plugin guide. The same rule applies: a recipe whose manifest asks for less than `>=1.110.0` still reads the names of its time, by the version it asks for. The names a recipe uses to send an order, the aliases, never change. The [contracts](data-model/contracts.md) give the aliases and the categories of each equipment type.

### Today's extremes of a thermometer (spec 211)

Every thermometer carries today's minimum and maximum as computed data, `<alias>_min_today` and `<alias>_max_today` (°C), read like any other value of the equipment. They reset at local midnight and are absent until the first sample of the day.

- **Which bindings.** Every reading of category `temperature` (the air of a room, spec 245) or `temperature_outdoor`, on any equipment and under any alias. A setpoint, a tank or a chip has another category and gets none.
- **`lastUpdated`** is the instant of the last sample taken into the envelope, even one that did not move it: a minimum reached at 06:30 still reads fresh at 18:00 while the probe reports.
- **Events.** Both entries are emitted as `equipment.data.changed` when the envelope moves (a sample inside it only refreshes `lastUpdated`). A recipe reacting to every change of a sensor should filter on the alias it watches.

## Shared helpers

Recipe packages reach shared utilities through `ctx.helpers` (the `RecipeHelpers` interface in `src/shared/types.ts`):

| Helper                                                                         | Purpose                                       |
| ------------------------------------------------------------------------------ | --------------------------------------------- |
| `parseDuration(value)`, `formatDuration(ms)`                                   | `"10m"` / `"30s"` style duration handling     |
| `isAnyLightOn()`, `turnOnLights()`, `turnOffLights()`, `setLightsBrightness()` | Lights, by equipment id: see below            |
| `getSunlight()`                                                                | Sun-aware scheduling (spec 126), see below    |
| `getTariff()`                                                                  | Tariff-aware scheduling (spec 138), see below |
| `energy.claimCapacity()` / `energy.getCapacityState()`                         | Solar-surplus claims (spec 140), see below    |
| `equipmentData.publish()`                                                      | Data on an equipment (spec 214), see above    |
| `history?.query()`                                                             | Read Sowel's history (spec 211), see below    |

The light helpers treat a light bound to several modules as one light (spec 266): it is on when one of its modules is, and every module is driven. `setLightsBrightness()` takes a value on the scale of the light's first dimmer, and the others get the same proportion of theirs. On an OFF, the first module goes last: a recipe that listens to the light's `state` finds the other modules off already. A recipe that sends its own orders reaches only the alias it names.

These helpers return at once, before the outcome of the orders is known: the array `turnOnLights()` and `turnOffLights()` return names only the lights without an on/off order. When an order is refused or cannot be sent, Sowel writes it in the instance's log at level `error`, one line per module, for example `Living room (Ceiling relay, state_2) could not be turned on: Device timeout`. The other modules are still driven, and your recipe has nothing to log for it.

`getSunlight(): { sunrise, sunset, isDaylight }` returns the current sun times (`"HH:MM"`, spec 023 offsets applied). Pair it with the `sunlight.changed` event to re-sync across days; fields are `null` when sun times are not yet computed or no home coordinates are configured.

### `getTariff()`: off-peak hours, read-only

`getTariff(): { configured, offPeakToday, isOffPeakNow }` returns the HP/HC schedule the user configured under **Administration → Contract**, so a load-shifting recipe (water heater, pool pump, EV charger) does not have to ask for hours the instance already knows.

```typescript
const tariff = ctx.helpers.getTariff();
if (tariff.configured && tariff.offPeakToday.length > 0) {
  // [{ start: "22:00", end: "06:00", tariff: "hc" }, ...] — slots whose `end`
  // is not after their `start` wrap past midnight.
  const { start, end } = tariff.offPeakToday[0];
} else {
  // Nothing configured — fall back to the recipe's own time slots.
}
```

Three properties are worth relying on:

- **Read-only by construction.** Each call builds a fresh object copied out of the `TariffClassifier` cache. A recipe cannot reach, alias, or mutate the schedule that energy billing runs on, and there is no setter.
- **Prices are not exposed.** Knowing _when_ energy is cheap is enough to schedule a load; what it costs is commercial data, and a recipe package is third-party code that can republish whatever it is handed. `offPeakToday` carries the schedule and nothing else.
- **Always answer for the unconfigured case.** `configured` is `false` on a fresh instance and on any instance whose owner never filled the tariff page. Treat the recipe's own slots as the fallback rather than refusing to run.

`offPeakToday` reflects the current local day-of-week, and the season of today when the user entered a summer and a winter schedule (spec 204): a schedule that only covers weekdays yields an empty list on Sunday. Re-read it rather than caching it at start.

### `energy`: surplus capacity claims (spec 140)

Recipes never read the grid meter to decide whether to consume: one core
arbiter is the single meter reader, does reservation accounting, and allocates
the surplus in the **user's** priority order. A recipe expresses a need and
reacts to callbacks:

```typescript
const claim = ctx.helpers.energy?.claimCapacity({
  equipmentId: pumpId,
  watts: 600, // sizes the engage decision only
  // Omit `toleratedImportW`: since core 1.50 (#550) the surplus-import
  // tolerance is a property of the equipment (its energy profile's
  // "Tolerated import (W)"), set once by the user and read by the arbiter.
  // Pass it here only to override the profile for a specific claim.
  slack: "none", // "some"/"high" steps DOWN the user's list, never up
  note: "filtration on surplus",
  onGranted: () => pumpOn(),
  onRevoked: (reason) => pumpOff(), // a comfort-class recipe drops its surplus boost instead of switching off
});
// later: claim.release() when the need disappears
```

`claimCapacity` returns a handle (`status()`, `deniedReason`, `release()`, `reportNeed()`).
Denials are typed: `not-profiled`, `equipment-already-claimed`,
`arbiter-disabled`, `override-active`. `energy.getCapacityState()` is a
read-only snapshot (`enabled`, `availableSurplusW`, `grants`). `availableSurplusW`
is the true signed grid balance in watts (positive = exporting/surplus, negative
= importing/deficit), not a reservation total, so it dips as your own granted
load draws. In a house with a home battery it is the battery's power minus the
grid's: what charges the battery counts as surplus. A recipe that switches a load
on this figure alone ignores the place the user gave the battery, and may take
the sun meant for it. Claim capacity instead: the arbiter applies that order.

Rules for authors (spec 140, enforced socially and audited by the core):

1. **Report whether your load needs current** (spec 166). While your claim is
   granted, call `claim.reportNeed(true | false)` on every evaluation tick and
   again from `onGranted`. You own what your load is meant to be doing; the
   arbiter should not have to infer intent from electricity, and for a load with
   no power measurement of its own this is the only way the arbitration surface
   can show it at rest rather than permanently "granted". The declaration is
   consulted only for a grant no measurement has ever described: a fresh reading
   always wins, because it says what the appliance DOES while you say what you
   WANT. It is scoped to one grant, so a revoke drops it and you must report
   again after the next `onGranted`.

2. **A claim is a bonus, never a plan.** Keep a standalone fallback (tariff
   windows, schedules, thresholds): it is your behavior on older cores
   (`ctx.helpers.energy === undefined`), when the arbiter is disabled, after
   `meter-stale`, and on the many homes with **no solar production**, where
   tariff-only is a complete mode, never a degraded one.
3. **Act on callbacks immediately.** The reservation is freed at revocation;
   not honoring a revoke is detected (`revoke-not-honored`) and the equipment
   is temporarily excused as background.
4. **Never read the grid meter** to decide whether to consume when a claim is
   possible: private meter logic reintroduces the oscillation the arbiter
   removes.
5. **`release()` when the need disappears**: the watts belong to the next
   load in the list.
6. **Hard-quota loads**: when your deadline forces you to run without a
   grant, run, but keep the claim open while you do. A grant landing on an
   already-running load makes the arbiter's books exact, and the journal
   shows an `unclaimed-run` entry instead of a mystery hole in the surplus.
7. **Modulating loads follow their budget** (spec 185). A load that can draw
   anywhere in a range (an EV charger: 6–16 A) declares it instead of one
   power, and applies each budget promptly, within `modulationSettleS`, and
   never draws above it:

   ```typescript
   const claim = ctx.helpers.energy?.claimCapacity({
     equipmentId: chargerId,
     watts: 1380, // read by older cores, which ignore `modulation`
     modulation: { minW: 1380, maxW: 3680, stepW: 230 },
     onGranted: () => start(),
     onRevoked: () => stop(),
     onBudget: (w) => setCurrent(Math.floor(w / 230)), // first call right after onGranted
   });
   claim?.budgetW?.(); // the current budget while granted, else null
   ```

   The claim engages and releases at `minW`; the budget rises slowly (the
   target must hold, the previous change must settle) and falls fast. A range
   with `minW` ≤ 0, `maxW` < `minW` or `stepW` ≤ 0 is denied
   `invalid-modulation`. A decrease the load does not follow is journaled
   `budget-not-honored`.

### `history`: reading history (spec 211)

`ctx.helpers.history.query({ equipmentId, alias, from, to?, aggregation })` reads the hourly or daily buckets Sowel already keeps in InfluxDB, read-only. Use it rather than sampling a value yourself: the figures are the ones the charts show.

```typescript
if (ctx.helpers.history) {
  const { points, ok } = await ctx.helpers.history.query({
    equipmentId: meterId,
    alias: "energy",
    from: "-25h", // ISO-8601 or relative: -30m, -24h, -7d
    aggregation: "1h", // "1h" or "1d" only
  });
  // points: [{ time: "2026-11-17T14:00:00.000Z", value: 320 }, ...]
}
```

- **Optional.** Absent on an older core and when InfluxDB is not wired: test `ctx.helpers.history` first.
- **Complete periods only, stamped at their start** (UTC ISO-8601), whatever the category: the point `14:00` is the hour 14:00–15:00. The running hour or day is never returned, so `-24h` at 15:42 yields 23 hours (16:00 yesterday to 14:00 today); ask `-25h` for 24.
- **Days.** `1d` cuts rain at local midnight, energy and continuous measures (temperature…) at UTC midnight. For energy by local day, read `1h` and keep the hours you want. For today's extremes, read `<alias>_min_today` / `_max_today`: `1d` history holds complete days only.
- **Sparse.** A period without samples has no point; nothing is zero-filled. Continuous measures also carry `min` and `max`.
- **Bounds.** The window is clamped to the last 7 days. `alias` must be a data binding or a computed data entry of the equipment; a boolean or enum binding, an unknown alias or an invalid window answer `{ points: [], ok: true }` without querying.
- **`ok: false`** means InfluxDB is not configured, unreachable or failed, or the rate limit was reached, not that there is nothing to read. Partial results are never returned.
- **Rate limit.** At most 10 calls reaching InfluxDB per rolling minute per instance; beyond, the call answers `{ points: [], ok: false }` (it never rejects). One call per series per closed hour is far under the limit. On `ok: false`, keep what you already read and resume at the next tick.

## Event bus events

Key events recipes typically subscribe to:

| Event                    | Payload                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `zone.data.changed`      | `{ zoneId, aggregatedData: { motion, luminosity, ... } }`                                                |
| `equipment.data.changed` | `{ equipmentId, alias, value, category }`                                                                |
| `sunlight.changed`       | (no payload): sun times recomputed (new day / daylight transition); read via `ctx.helpers.getSunlight()` |

## Lifecycle

1. **Load**: `RecipeLoader.loadAll()` imports each installed, enabled recipe package and registers `createRecipe()`'s definition with `RecipeManager.registerExternal()`. Like plugins, the loader copies `dist/` to a fresh `.hot/<timestamp>/` on every load (keeping the last two) and imports `index.js` from there, so a multi-file `dist/` is reloaded whole (issue #1073). Files outside `dist/` are not copied, so an asset a recipe reads at runtime must ship inside `dist/` and be reached relative to `import.meta.url`
2. **Instantiation**: user creates via API -> `validate()` -> persisted to SQLite -> `createInstance()`
3. **Restore**: on engine restart, enabled instances are loaded from DB and `createInstance()` is called
4. **Param update**: `stop("restart")` (`stop("disable")` if an equipment or zone slot changed) -> update params in DB -> `validate()` -> `createInstance()` with new params
5. **Recipe update**: new package version installed -> definition re-registered from a fresh copy of `dist/`, every file included -> running instances are restarted so they execute the new version (issue #349). No restart of Sowel is needed, and a recipe need not be bundled into a single file for it
6. **Delete**: `stop("delete")` -> removed from DB (cascades to state + logs)

## Existing recipes

The live catalog is `plugins/registry.json` in the Sowel repo (every `"type": "recipe"` entry, one GitHub repo each). Good exemplars to copy from:

| Repo                           | Demonstrates                                                            |
| ------------------------------ | ----------------------------------------------------------------------- |
| `sowel-recipe-schedule-on-off` | Timers, sun-aware boundaries (`getSunlight`), select slots, i18n, tests |
| `sowel-recipe-state-watch`     | Generic data-key watch raising alarms                                   |
| `sowel-recipe-appliance-cycle` | Publishes a value on an equipment (spec 214), raises its own alarm      |
| `sowel-recipe-motion-light`    | Classic sensor to actuator pattern with timeout                         |

## Checklist

- [ ] External repo `sowel-recipe-<id>` with `manifest.json` (`type: "recipe"`, `repo` matching the GitHub repo) and `dist/index.js` exporting `createRecipe()`
- [ ] Definition carries id, name, description, slots, i18n (FR + EN)
- [ ] `validate()` checks all params, throws on error
- [ ] `createInstance()` subscribes to events, stores unsubs; triggers are edge-guarded (`equipment.data.changed` re-fires with unchanged values: track the last-seen value and react on real transitions only)
- [ ] `stop()` clears all timers and unsubscribes (idempotent)
- [ ] Tests written and passing in the recipe repo (`npm test`), `npm run build` clean
- [ ] Release tarball `sowel-recipe-<id>-<version>.tar.gz` attached to the `v<version>` GitHub release, manifest version matching the tag
- [ ] Installed and exercised on a live instance through a personal source (spec 136) or a registry entry
