// ============================================================
// The equipment safety net: what each surface shows and sends
//
// One line per surface: `what it shows, in order >> control: alias=value; ...`,
// for each control the surface offers. `[80]` is a slider or a field. A slider
// is moved to a quarter of its range, a list set to another value. Two lines:
// the equipment on, then off. `like` takes the lines of another equipment.
//
// Run by `ui/src/safety-net/safety-net.test.tsx`; the core's test sends the same
// commands through the real EquipmentManager. Lines known to be wrong are not
// here: see `known-defects.ts`.
// ============================================================

export type Surface =
  /** Dashboard: the desktop tile, the phone's card (and a tap on it), the phone's sheet. */
  | "tile"
  | "phone"
  | "sheet"
  /** The zone page's row, the equipment list's card, the equipment's own page. */
  | "row"
  | "card"
  | "page"
  /** The dashboard tile of the whole zone, in its three forms. */
  | "zone"
  | "zonePhone"
  | "zoneSheet";

export type Shown = string | readonly [on: string, off: string];
export type SurfaceTable = { like?: string } & Partial<Record<Surface, Shown>>;

export const SURFACES: Record<string, SurfaceTable> = {
  "light on a relay": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Light (On/Off) >> Turn off: state="OFF"', 'Light (On/Off) >> Turn on: state="ON"'],
    page: [
      'Light (On/Off) | Controls | On >> On: state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "light on the second channel of a relay": { like: "light on a relay" },
  "light on a Tasmota channel": { like: "light on a relay" },
  "light on a LoRa relay": { like: "light on a relay" },
  "light on a relay without a category": {
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Light (On/Off) >> Turn off: state="OFF"', 'Light (On/Off) >> Turn on: state="ON"'],
    page: [
      'Light (On/Off) | Controls | On >> On: state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON"',
    ],
  },
  "light on a Legrand switch": { like: "light on a relay" },
  "dimmable light": {
    tile: [
      '[127] | 50 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[127] | 50 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "50% | , open details",
    sheet: [
      '[127] | 50% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[127] | 50% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
      '[127] | 50% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state="OFF"; slider: brightness=64',
      'Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state="ON"; slider: brightness=64',
    ],
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable Legrand light": {
    tile: [
      '[40] | 40 | % >> slider: brightness=25; Turn off: state="OFF"',
      '[40] | 40 | % >> slider: brightness=25; Turn on: state="ON"',
    ],
    phone: "40% | , open details",
    sheet: [
      '[40] | 40% | On | Open the page | › >> slider: brightness=25; On: state="OFF"',
      '[40] | 40% | Off | Open the page | › >> slider: brightness=25; Off: state="ON"',
    ],
    row: [
      '[40] | 40% >> slider: brightness=25; Turn off: state="OFF"',
      '[40] | 40% >> slider: brightness=25; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [40] | 40% >> slider: brightness=25; Turn off: state="OFF"',
      'Light (Dimmable) | [40] | 40% >> slider: brightness=25; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [40] | 40% >> On: state="OFF"; slider: brightness=25',
      'Light (Dimmable) | Controls | Off | Brightness | [40] | 40% >> Off: state="ON"; slider: brightness=25',
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zone: "Room | [40] | 40 | % >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [40] | 40% | All lights on | All lights off >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [40] | 40% | All lights on | All lights off >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable ESPHome light": {
    tile: [
      '[50] | 50 | % >> slider: brightness=25; Turn off: state="OFF"',
      '[50] | 50 | % >> slider: brightness=25; Turn on: state="ON"',
    ],
    phone: "50% | , open details",
    sheet: [
      '[50] | 50% | On | Open the page | › >> slider: brightness=25; On: state="OFF"',
      '[50] | 50% | Off | Open the page | › >> slider: brightness=25; Off: state="ON"',
    ],
    row: [
      '[50] | 50% >> slider: brightness=25; Turn off: state="OFF"',
      '[50] | 50% >> slider: brightness=25; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [50] | 50% >> slider: brightness=25; Turn off: state="OFF"',
      'Light (Dimmable) | [50] | 50% >> slider: brightness=25; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [50] | 50% >> On: state="OFF"; slider: brightness=25',
      'Light (Dimmable) | Controls | Off | Brightness | [50] | 50% >> Off: state="ON"; slider: brightness=25',
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zone: "Room | [50] | 50 | % >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [50] | 50% | All lights on | All lights off >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [50] | 50% | All lights on | All lights off >> slider: allLightsBrightness=25; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "colour light": {
    tile: [
      '[254] | 100 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "100% | , open details",
    sheet: [
      '[254] | 100% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[254] | 100% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Color) | [254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Color) | [254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Color) | Controls | On | Brightness | [254] | 100% >> On: state="OFF"; slider: brightness=64',
      'Light (Color) | Controls | Off | Brightness | [254] | 100% >> Off: state="ON"; slider: brightness=64',
    ],
    zone: "Room | [254] | 100 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [254] | 100% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [254] | 100% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "light on two modules": {
    page: [
      'Light (On/Off) | Controls | On >> On: state_2="OFF" and state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON" and state_2="ON"',
    ],
    card: [
      'Light (On/Off) >> Turn off: state_2="OFF" and state="OFF"',
      'Light (On/Off) >> Turn on: state="ON" and state_2="ON"',
    ],
    row: [
      ' >> Turn off: state_2="OFF" and state="OFF"',
      ' >> Turn on: state="ON" and state_2="ON"',
    ],
    phone: [
      'On | , toggle >> tap: state_2="OFF" and state="OFF"',
      'Off | , toggle >> tap: state="ON" and state_2="ON"',
    ],
    tile: [
      'On >> Turn off: state_2="OFF" and state="OFF"',
      'Off >> Turn on: state="ON" and state_2="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "light on two identical modules": {
    page: [
      'Light (On/Off) | Controls | On >> On: state_2="OFF" and state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON" and state_2="ON"',
    ],
    card: [
      'Light (On/Off) >> Turn off: state_2="OFF" and state="OFF"',
      'Light (On/Off) >> Turn on: state="ON" and state_2="ON"',
    ],
    row: [
      ' >> Turn off: state_2="OFF" and state="OFF"',
      ' >> Turn on: state="ON" and state_2="ON"',
    ],
    phone: [
      'On | , toggle >> tap: state_2="OFF" and state="OFF"',
      'Off | , toggle >> tap: state="ON" and state_2="ON"',
    ],
    tile: [
      'On >> Turn off: state_2="OFF" and state="OFF"',
      'Off >> Turn on: state="ON" and state_2="ON"',
    ],
    like: "light on two modules",
  },
  // A plug that meters is no module of the light, and when it comes first nothing changes (spec 266).
  "two bulbs behind their metering plug, the plug first": {
    tile: '[127] | 50 | % >> slider: brightness=64; Turn off: state="OFF"',
    phone: "50% | , open details",
    sheet: '[127] | 50% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
    row: '[127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
    card: 'Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
    page: 'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state="OFF"; slider: brightness=64',
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: "Room | 1/1 | , open details",
    zoneSheet:
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
  },
  "two bulbs beside their metering plug": {
    tile: [
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=64; Turn off: state_2="OFF" and state="OFF"',
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=64; Turn on: state="ON" and state_2="ON"',
    ],
    phone: "50% | , open details",
    sheet: [
      '[127] | 50% | On | Open the page | › >> slider: brightness=64 and brightness_2=64; On: state_2="OFF" and state="OFF"',
      '[127] | 50% | Off | Open the page | › >> slider: brightness=64 and brightness_2=64; Off: state="ON" and state_2="ON"',
    ],
    row: [
      '[127] | 50% >> slider: brightness=64 and brightness_2=64; Turn off: state_2="OFF" and state="OFF"',
      '[127] | 50% >> slider: brightness=64 and brightness_2=64; Turn on: state="ON" and state_2="ON"',
    ],
    card: [
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=64; Turn off: state_2="OFF" and state="OFF"',
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=64; Turn on: state="ON" and state_2="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state_2="OFF" and state="OFF"; slider: brightness=64 and brightness_2=64',
      'Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state="ON" and state_2="ON"; slider: brightness=64 and brightness_2=64',
    ],
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable light on three modules, the one that measures first": {
    tile: [
      '[200] | 79 | % >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[200] | 79 | % >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    phone: "79% | , open details",
    sheet: [
      '[200] | 79% | On | Open the page | › >> slider: brightness=64 and brightness_2=64 and brightness_3=64; On: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[200] | 79% | Off | Open the page | › >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Off: state="ON" and state_2="ON" and state_3="ON"',
    ],
    row: [
      '[200] | 79% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[200] | 79% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    card: [
      'Light (Dimmable) | [200] | 79% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      'Light (Dimmable) | [200] | 79% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [200] | 79% >> On: state_2="OFF" and state_3="OFF" and state="OFF"; slider: brightness=64 and brightness_2=64 and brightness_3=64',
      'Light (Dimmable) | Controls | Off | Brightness | [200] | 79% >> Off: state="ON" and state_2="ON" and state_3="ON"; slider: brightness=64 and brightness_2=64 and brightness_3=64',
    ],
    zone: "Room | [200] | 79 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [200] | 79% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [200] | 79% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable light on three modules, the one that measures last": {
    tile: [
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    phone: "50% | , open details",
    sheet: [
      '[127] | 50% | On | Open the page | › >> slider: brightness=64 and brightness_2=64 and brightness_3=64; On: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[127] | 50% | Off | Open the page | › >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Off: state="ON" and state_2="ON" and state_3="ON"',
    ],
    row: [
      '[127] | 50% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      '[127] | 50% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    card: [
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn off: state_2="OFF" and state_3="OFF" and state="OFF"',
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=64 and brightness_3=64; Turn on: state="ON" and state_2="ON" and state_3="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state_2="OFF" and state_3="OFF" and state="OFF"; slider: brightness=64 and brightness_2=64 and brightness_3=64',
      'Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state="ON" and state_2="ON" and state_3="ON"; slider: brightness=64 and brightness_2=64 and brightness_3=64',
    ],
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "bulb that measures, beside its metering plug": {
    tile: [
      '[200] | 79 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[200] | 79 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "79% | , open details",
    sheet: [
      '[200] | 79% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[200] | 79% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[200] | 79% >> slider: brightness=64; Turn off: state="OFF"',
      '[200] | 79% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [200] | 79% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Dimmable) | [200] | 79% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [200] | 79% >> On: state="OFF"; slider: brightness=64',
      'Light (Dimmable) | Controls | Off | Brightness | [200] | 79% >> Off: state="ON"; slider: brightness=64',
    ],
    zone: "Room | [200] | 79 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [200] | 79% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [200] | 79% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "bulb that measures, behind its metering plug, the plug first": {
    tile: '[200] | 79 | % >> slider: brightness=64; Turn off: state="OFF"',
    phone: "79% | , open details",
    sheet: '[200] | 79% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
    row: '[200] | 79% >> slider: brightness=64; Turn off: state="OFF"',
    card: 'Light (Dimmable) | [200] | 79% >> slider: brightness=64; Turn off: state="OFF"',
    page: 'Light (Dimmable) | Controls | On | Brightness | [200] | 79% >> On: state="OFF"; slider: brightness=64',
    zone: "Room | [200] | 79 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: "Room | 1/1 | , open details",
    zoneSheet:
      "Room | 1 | / | 1 | lights | [200] | 79% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
  },
  "smart bulb beside its metering plug": {
    tile: [
      '[254] | 100 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "100% | , open details",
    sheet: [
      '[254] | 100% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[254] | 100% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Color) | [254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Color) | [254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Color) | Controls | On | Brightness | [254] | 100% >> On: state="OFF"; slider: brightness=64',
      'Light (Color) | Controls | Off | Brightness | [254] | 100% >> Off: state="ON"; slider: brightness=64',
    ],
    zone: "Room | [254] | 100 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [254] | 100% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [254] | 100% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "smart bulb behind its metering plug, the plug first": {
    tile: '[254] | 100 | % >> slider: brightness=64; Turn off: state="OFF"',
    phone: "100% | , open details",
    sheet: '[254] | 100% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
    row: '[254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
    card: 'Light (Color) | [254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
    page: 'Light (Color) | Controls | On | Brightness | [254] | 100% >> On: state="OFF"; slider: brightness=64',
    zone: "Room | [254] | 100 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: "Room | 1/1 | , open details",
    zoneSheet:
      "Room | 1 | / | 1 | lights | [254] | 100% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
  },
  "light on a relay beside a metering plug": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Light (On/Off) >> Turn off: state="OFF"', 'Light (On/Off) >> Turn on: state="ON"'],
    page: [
      'Light (On/Off) | Controls | On >> On: state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "light on a relay beside a metering plug, the plug first": {
    tile: 'On >> Turn off: state="OFF"',
    phone: 'On | , toggle >> tap: state="OFF"',
    row: ' >> Turn off: state="OFF"',
    card: 'Light (On/Off) >> Turn off: state="OFF"',
    page: 'Light (On/Off) | Controls | On >> On: state="OFF"',
    zone: "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: "Room | 1/1 | , open details",
    zoneSheet:
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
  },
  "dimmable light on two modules": {
    phone: "50% | , open details",
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state_2="OFF" and state="OFF"; slider: brightness=64 and brightness_2=25',
      'Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state="ON" and state_2="ON"; slider: brightness=64 and brightness_2=25',
    ],
    card: [
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=25; Turn off: state_2="OFF" and state="OFF"',
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64 and brightness_2=25; Turn on: state="ON" and state_2="ON"',
    ],
    row: [
      '[127] | 50% >> slider: brightness=64 and brightness_2=25; Turn off: state_2="OFF" and state="OFF"',
      '[127] | 50% >> slider: brightness=64 and brightness_2=25; Turn on: state="ON" and state_2="ON"',
    ],
    sheet: [
      '[127] | 50% | On | Open the page | › >> slider: brightness=64 and brightness_2=25; On: state_2="OFF" and state="OFF"',
      '[127] | 50% | Off | Open the page | › >> slider: brightness=64 and brightness_2=25; Off: state="ON" and state_2="ON"',
    ],
    tile: [
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=25; Turn off: state_2="OFF" and state="OFF"',
      '[127] | 50 | % >> slider: brightness=64 and brightness_2=25; Turn on: state="ON" and state_2="ON"',
    ],
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable light on a two-channel dimmer": {
    tile: [
      '[254] | 100 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "100% | , open details",
    sheet: [
      '[254] | 100% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[254] | 100% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      '[254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [254] | 100% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Dimmable) | [254] | 100% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [254] | 100% >> On: state="OFF"; slider: brightness=64',
      'Light (Dimmable) | Controls | Off | Brightness | [254] | 100% >> Off: state="ON"; slider: brightness=64',
    ],
    // The zone finds a brightness by its category, which the plugin does not give.
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "dimmable light on a two-channel dimmer, bound before 1.109": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ["On | , open details", "Off | , open details"],
    sheet: [
      'On | Open the page | › >> On: state="OFF"',
      'Off | Open the page | › >> Off: state="ON"',
    ],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Light (Dimmable) >> Turn off: state="OFF"', 'Light (Dimmable) >> Turn on: state="ON"'],
    page: [
      'Light (Dimmable) | Controls | On >> On: state="OFF"',
      'Light (Dimmable) | Controls | Off >> Off: state="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "bay shutter": {
    tile: [
      '80 | % >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    phone: ["80% | , open details", "Closed | , open details"],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed | [0] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    card: [
      'Shutter | [80] | 80% >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Shutter | [0] | Closed >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    zone: [
      "Room | 80 | % >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
    zonePhone: ["Room | 80% | , open details", "Room | Closed | , open details"],
    zoneSheet: [
      "Room | 80% >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
  },
  "shutter on Tasmota": { like: "bay shutter" },
  "shutter on the second motor of a Tasmota": {
    tile: [
      '30 | % >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    phone: ["30% | , open details", "Closed | , open details"],
    sheet: [
      '[30] | 30% | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      '30% | [30] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed | [0] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    card: [
      'Shutter | [30] | 30% >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Shutter | [0] | Closed >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [30] | 30% | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    zone: [
      "Room | 30 | % >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
    zonePhone: ["Room | 30% | , open details", "Room | Closed | , open details"],
    zoneSheet: [
      "Room | 30% >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
  },
  "Legrand shutter": {
    tile: [
      'Open >> Open: state="OPEN"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Close: state="CLOSE"',
    ],
    phone: ["Open | , open details", "Closed | , open details"],
    sheet: [
      '[100] | Open | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="CLOSE"',
    ],
    row: [
      'Open | [100] >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Closed | [0] >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
    card: [
      'Shutter | [100] | Open >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Shutter | [0] | Closed >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [100] | Open | Open | Close >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Close >> slider: position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
    zone: [
      "Room | Open >> Open all shutters: allShuttersOpen; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Close all shutters: allShuttersClose",
    ],
    zonePhone: ["Room | Open | , open details", "Room | Closed | , open details"],
    zoneSheet: [
      "Room | Open >> Open all shutters: allShuttersOpen; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Close all shutters: allShuttersClose",
    ],
  },
  "shutter on a two-motor Zigbee module": {
    tile: "–",
    phone: ", open details",
    sheet: "Open the page | ›",
    row: "",
    card: "Shutter | , No bindings",
    page: "Shutter | Controls",
    zone: "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    zonePhone: "Room | , open details",
    zoneSheet:
      "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
  },
  "terrace awning": {
    tile: [
      'Deployed >> Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
      'Retracted >> Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
    ],
    phone: ["Deployed | , open details", "Retracted | , open details"],
    sheet: [
      '[100] | Deployed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      '[0] | Retracted | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      'Deployed | [100] >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
      'Retracted | [0] >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
    ],
    card: [
      'Awning | [100] | Deployed >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
      'Awning | [0] | Retracted >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
    ],
    page: [
      'Awning | Controls | Position | [100] | Deployed | Retract | Stop | Extend >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
      'Awning | Controls | Position | [0] | Retracted | Retract | Stop | Extend >> slider: position=25; Retract: state="OPEN"; Stop: state="STOP"; Extend: state="CLOSE"',
    ],
    zone: [
      "Room | Deployed >> Retract all awnings: allAwningsRetract; Stop: allAwningsStop; Extend all awnings: allAwningsExtend",
      "Room | Retracted >> Retract all awnings: allAwningsRetract; Stop: allAwningsStop; Extend all awnings: allAwningsExtend",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | Deployed >> Retract all awnings: allAwningsRetract; Stop: allAwningsStop; Extend all awnings: allAwningsExtend",
      "Room | Retracted >> Retract all awnings: allAwningsRetract; Stop: allAwningsStop; Extend all awnings: allAwningsExtend",
    ],
  },
  "coop door": {
    tile: [
      'Open >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    phone: ["Open | , open details", "Closed | , open details"],
    sheet: [
      'Open | Open the page | › >> button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      'Closed | Open the page | › >> button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      'Open >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    card: [
      'Door | Open >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Door | Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    page: [
      'Door | Controls | State | Open | Open | Stop | Close >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Door | Controls | State | Closed | Open | Stop | Close >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
  },
  "motorised window": {
    tile: [
      'Open >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    phone: ["Open | , open details", "Closed | , open details"],
    sheet: [
      'Open | [80] | 80% | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      'Open | [80] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed | [0] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    card: [
      'Window | [80] | Open >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Window | [0] | Closed >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    page: [
      'Window | Controls | State | Open | Position | [80] | 80% | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Window | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    zone: [
      "Room | 1 | / | 1 >> Open all windows: allWindowsOpen; Stop: allWindowsStop; Close all windows: allWindowsClose",
      "Room | All closed >> Open all windows: allWindowsOpen; Stop: allWindowsStop; Close all windows: allWindowsClose",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | All closed | , open details"],
    zoneSheet: [
      "Room | 1/1 >> Open all windows: allWindowsOpen; Stop: allWindowsStop; Close all windows: allWindowsClose",
      "Room | All closed >> Open all windows: allWindowsOpen; Stop: allWindowsStop; Close all windows: allWindowsClose",
    ],
  },
  "cover of the pool": {
    tile: [
      '80 | % >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed >> Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    phone: ["80% | , open details", "Closed | , open details"],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: position=25; button: state="OPEN"; button: state="STOP"; button: state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Closed | [0] >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
    card: "Pool cover",
    page: [
      'Pool cover | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
      'Pool cover | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: position=25; Open: state="OPEN"; Stop: state="STOP"; Close: state="CLOSE"',
    ],
  },
  "metering plug": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ["On | , open details", "Off | , open details"],
    sheet: [
      'On | Turn off | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A | Open the page | › >> Turn off: state="OFF"',
      'Off | Turn on | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A | Open the page | › >> Turn on: state="ON"',
    ],
    row: ['60 W >> Turn off: state="OFF"', '0 W >> Turn on: state="ON"'],
    card: ['Plug or relay >> Turn off: state="OFF"', 'Plug or relay >> Turn on: state="ON"'],
    page: [
      'Plug or relay | Controls | On | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A >> On: state="OFF"',
      'Plug or relay | Controls | Off | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A >> Off: state="ON"',
    ],
  },
  "first channel of a Tasmota": {
    tile: 'Off >> Turn on: state="ON"',
    phone: 'Off | , toggle >> tap: state="ON"',
    row: ' >> Turn on: state="ON"',
    card: 'Plug or relay >> Turn on: state="ON"',
    page: 'Plug or relay | Controls | Off >> Off: state="ON"',
  },
  "relay with a metering clamp": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Plug or relay >> Turn off: state="OFF"', 'Plug or relay >> Turn on: state="ON"'],
    page: [
      'Plug or relay | Controls | On >> On: state="OFF"',
      'Plug or relay | Controls | Off >> Off: state="ON"',
    ],
  },
  "Smart Life plug": {
    like: "metering plug",
    sheet: [
      'On | Turn off | Electrical metering | Power | 95 | W | Voltage | 230 | V | Current | 0.4 | A | Open the page | › >> Turn off: state="OFF"',
      'Off | Turn on | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A | Open the page | › >> Turn on: state="ON"',
    ],
    row: ['95 W >> Turn off: state="OFF"', '0 W >> Turn on: state="ON"'],
    page: [
      'Plug or relay | Controls | On | Energy | Electrical metering | Power | 95 | W | Voltage | 230 | V | Current | 0.4 | A >> On: state="OFF"',
      'Plug or relay | Controls | Off | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A >> Off: state="ON"',
    ],
  },
  "ESPHome relay": { like: "relay with a metering clamp" },
  "ESPHome relay, bound before 1.109": { like: "first channel of a Tasmota" },
  "motion sensor": {
    tile: ["120 lx | Detected | 1 s", "40 lx | Clear"],
    phone: ["120 lx – Detected | , open details", "40 lx – Clear | , open details"],
    sheet: [
      "Luminosity | 120 | lx | Motion | 3 s | Detected | Battery | 90 | % | Open the page | ›",
      "Luminosity | 40 | lx | Motion | Clear | Battery | 90 | % | Open the page | ›",
    ],
    row: ["120 lx | Detected | 1 s", "40 lx | Clear"],
    card: ["Sensor | 120 lx | Detected | 1 s", "Sensor | 40 lx | Clear"],
    page: [
      "Sensor | Sensors | Luminosity | 120 | lx | Motion | 1 s | Detected | Battery | 90 | %",
      "Sensor | Sensors | Luminosity | 40 | lx | Motion | Clear | Battery | 90 | %",
    ],
    zone: ["Room | Room, | Motion | , open details", "Room | Room, | Calm | , open details"],
    zonePhone: ["Room | Motion | , open details", "Room | Calm | , open details"],
    zoneSheet: ["Room | 120 lx | Detected | 3 s", "Room | 40 lx | Clear"],
  },
  "opening sensor": {
    tile: ["Open", "Closed"],
    phone: ["Open | , open details", "Closed | , open details"],
    sheet: [
      "Door contact | Open | Battery | 88 | % | Open the page | ›",
      "Door contact | Closed | Battery | 88 | % | Open the page | ›",
    ],
    row: ["Open", "Closed"],
    card: ["Sensor | Open", "Sensor | Closed"],
    page: [
      "Sensor | Sensors | Door contact | Open | Battery | 88 | %",
      "Sensor | Sensors | Door contact | Closed | Battery | 88 | %",
    ],
    zone: "Room | Room, | – | , open details",
    zonePhone: "Room | , open details",
    zoneSheet: ["Room | Open", "Room | Closed"],
  },
  "smoke detector": {
    tile: ["Alert!", "OK"],
    phone: ["Alert! | , open details", "OK | , open details"],
    sheet: [
      "Smoke | Alert! | Battery | 90 | % | Open the page | ›",
      "Smoke | OK | Battery | 90 | % | Open the page | ›",
    ],
    row: ["Alert!", "OK"],
    card: ["Sensor | Alert!", "Sensor | OK"],
    page: [
      "Sensor | Sensors | Smoke | Alert! | Battery | 90 | %",
      "Sensor | Sensors | Smoke | OK | Battery | 90 | %",
    ],
    zone: ["Room | Room, | Smoke | , open details", "Room | Room, | – | , open details"],
    zonePhone: ["Room | Smoke | , open details", "Room | , open details"],
    zoneSheet: ["Room | Alert!", "Room | OK"],
  },
  // Never "OK", "Closed" nor "Clear" before a first message (#1631).
  "smoke detector that never reported": {
    tile: "–",
    sheet: "Smoke | – | Battery | – | % | Open the page | ›",
    row: "–",
    card: "Sensor | –",
    page: "Sensor | Sensors | Smoke | – | Battery | – | %",
    zone: "Room | Room, | – | , open details",
    zonePhone: "Room | , open details",
    zoneSheet: "Room | –",
    phone: "– | , open details",
  },
  "leak detector": {
    tile: ["Leak!", "OK"],
    phone: ["Leak! | , open details", "OK | , open details"],
    sheet: [
      "Water leak | Leak! | Battery | 90 | % | Open the page | ›",
      "Water leak | OK | Battery | 90 | % | Open the page | ›",
    ],
    row: ["Leak!", "OK"],
    card: ["Sensor | Leak!", "Sensor | OK"],
    page: [
      "Sensor | Sensors | Water leak | Leak! | Battery | 90 | %",
      "Sensor | Sensors | Water leak | OK | Battery | 90 | %",
    ],
    zone: ["Room | Room, | Water leak | , open details", "Room | Room, | – | , open details"],
    zonePhone: ["Room | Water leak | , open details", "Room | , open details"],
    zoneSheet: ["Room | Leak!", "Room | OK"],
  },
  "leak detector that never reported": {
    tile: "–",
    sheet: "Water leak | – | Battery | – | % | Open the page | ›",
    row: "–",
    card: "Sensor | –",
    page: "Sensor | Sensors | Water leak | – | Battery | – | %",
    zone: "Room | Room, | – | , open details",
    zonePhone: "Room | , open details",
    zoneSheet: "Room | –",
    phone: "– | , open details",
  },
  "opening sensor that never reported": {
    tile: "–",
    sheet: "Door contact | – | Open the page | ›",
    row: "–",
    card: "Sensor | –",
    page: "Sensor | Sensors | Door contact | –",
    zone: "Room | Room, | – | , open details",
    zonePhone: "Room | , open details",
    zoneSheet: "Room | –",
    phone: "– | , open details",
  },
  "motion sensor that never reported": {
    tile: "–",
    sheet: "Motion | – | Open the page | ›",
    row: "–",
    card: "Sensor | –",
    page: "Sensor | Sensors | Motion | –",
    zone: "Room | Room, | – | , open details",
    zonePhone: "Room | , open details",
    zoneSheet: "Room | –",
    phone: "– | , open details",
  },
  "climate sensor": {
    tile: ["48% | 21.5°", "55% | 19.0°"],
    phone: ["48% – 21.5° | , open details", "55% – 19.0° | , open details"],
    sheet: [
      "Humidity | 48 | % | Temperature | 21.5 | °C | Battery | 90 | % | Open the page | ›",
      "Humidity | 55 | % | Temperature | 19 | °C | Battery | 90 | % | Open the page | ›",
    ],
    row: ["48% | 21.5°", "55% | 19.0°"],
    card: ["Sensor | 48% | 21.5°", "Sensor | 55% | 19.0°"],
    page: [
      "Sensor | Sensors | Humidity | 48 | % | Temperature | 21.5 | °C | Battery | 90 | %",
      "Sensor | Sensors | Humidity | 55 | % | Temperature | 19 | °C | Battery | 90 | %",
    ],
    zone: [
      "Room | Room, | 21.5° | 48 | % | , open details",
      "Room | Room, | 19.0° | 55 | % | , open details",
    ],
    zonePhone: ["Room | 21.5° – 48% | , open details", "Room | 19.0° – 55% | , open details"],
    zoneSheet: ["Room | 48% | 21.5°", "Room | 55% | 19.0°"],
  },
  "wall button": {
    tile: ["Single press | 1 s", "1 s"],
    phone: ["single", ""],
    row: ["Single press | 1 s", "1 s"],
    card: ["Button or remote | Single press | 1 s", "Button or remote | 1 s"],
    page: [
      "Button or remote | single | just now | Sensors | Action | 1 s | Single press | Battery | 90 | %",
      "Button or remote | just now | Sensors | Action | 1 s | Battery | 90 | %",
    ],
  },
  "air conditioner": {
    tile: [
      "20.0° | Target | 21.0° >> Turn off: power=false; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "18.0° | Target | 21.0° >> Turn on: power=true; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
    ],
    phone: ["20.0° → 21.0° | , open details", "18.0° – off | , open details"],
    sheet: [
      '20.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (5) | Open the page | › >> Turn off: power=false; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"',
      '18.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (5) | Open the page | › >> Turn on: power=true; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"',
    ],
    row: [
      "20.0° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn off: power=false",
      "18.0° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn on: power=true",
    ],
    card: [
      "Thermostat | 20.0° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn off: power=false",
      "Thermostat | 18.0° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn on: power=true",
    ],
    page: [
      'Thermostat | Controls | 20.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (5) >> Turn off: power=false; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"',
      'Thermostat | Controls | 18.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (5) >> Turn on: power=true; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"',
    ],
    zone: [
      "Room | 20.0° | Target | 21.0° >> Turn off: allThermostatsPowerOff; Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
      "Room | 18.0° | Target | 21.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
    ],
    zonePhone: ["Room | 20.0° | , open details", "Room | 18.0° | , open details"],
    zoneSheet: [
      "Room | 20.0 °C | Target | 21.0 °C | Turn off >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21; Turn off: allThermostatsPowerOff",
      "Room | 18.0 °C | Target | 21.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21; Turn on: allThermostatsPowerOn",
    ],
  },
  "pellet stove": {
    tile: [
      "19.0° | Target | 20.0° >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20",
      "17.0° | Target | 20.0° >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20",
    ],
    phone: ["19.0° → 20.0° | , open details", "17.0° – off | , open details"],
    sheet: [
      '19.0 | °C | Target | Target | 20.0 °C | Other settings (7) | Open the page | › >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: ecoMode=true; Dynamic: profile="dynamic"; Overnight: profile="overnight"; Comfort: profile="comfort"; Reset alarm: resetAlarm=true',
      '17.0 | °C | Target | Target | 20.0 °C | Other settings (7) | Open the page | › >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: ecoMode=true; Dynamic: profile="dynamic"; Overnight: profile="overnight"; Comfort: profile="comfort"; Reset alarm: resetAlarm=true',
    ],
    row: [
      "19.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn off: power=false",
      "17.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: power=true",
    ],
    card: [
      "Thermostat | 19.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn off: power=false",
      "Thermostat | 17.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: power=true",
    ],
    page: [
      'Thermostat | Controls | 19.0 | °C | Target | Target | 20.0 °C | Other settings (7) >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: ecoMode=true; Dynamic: profile="dynamic"; Overnight: profile="overnight"; Comfort: profile="comfort"; Reset alarm: resetAlarm=true',
      'Thermostat | Controls | 17.0 | °C | Target | Target | 20.0 °C | Other settings (7) >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: ecoMode=true; Dynamic: profile="dynamic"; Overnight: profile="overnight"; Comfort: profile="comfort"; Reset alarm: resetAlarm=true',
    ],
    zone: [
      "Room | 19.0° | Target | 20.0° >> Turn off: allThermostatsPowerOff; Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20",
      "Room | 17.0° | Target | 20.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20",
    ],
    zonePhone: ["Room | 19.0° | , open details", "Room | 17.0° | , open details"],
    zoneSheet: [
      "Room | 19.0 °C | Target | 20.0 °C | Turn off >> Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20; Turn off: allThermostatsPowerOff",
      "Room | 17.0 °C | Target | 20.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20; Turn on: allThermostatsPowerOn",
    ],
  },
  "thermostat without a switch": {
    tile: [
      "19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    phone: ["19.5° → 21.0° | , open details", "19.5° → 17.0° | , open details"],
    sheet: [
      '19.5 | °C | Target | Target | 21.0 °C | Other settings (3) | Open the page | › >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; auto: mode="auto"; heat: mode="heat"; off: mode="off"',
      '19.5 | °C | Target | Target | 17.0 °C | Other settings (3) | Open the page | › >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17; auto: mode="auto"; heat: mode="heat"; off: mode="off"',
    ],
    row: [
      "19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    card: [
      "Thermostat | 19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "Thermostat | 19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    page: [
      'Thermostat | Controls | 19.5 | °C | Target | Target | 21.0 °C | Other settings (3) >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; auto: mode="auto"; heat: mode="heat"; off: mode="off"',
      'Thermostat | Controls | 19.5 | °C | Target | Target | 17.0 °C | Other settings (3) >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17; auto: mode="auto"; heat: mode="heat"; off: mode="off"',
    ],
    zonePhone: "Room | 19.5° | , open details",
    zone: [
      "Room | 19.5° | Target | 21.0° >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
      "Room | 19.5° | Target | 17.0° >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
    ],
    zoneSheet: [
      "Room | 19.5 °C | Target | 21.0 °C >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
      "Room | 19.5 °C | Target | 17.0 °C >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
    ],
  },
  "Tuya thermostat": {
    tile: [
      "19.5° | Target | 20.0° >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20",
      "18.0° | Target | 20.0° >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20",
    ],
    phone: ["19.5° → 20.0° | , open details", "18.0° – off | , open details"],
    sheet: [
      "19.5 | °C | Target | Target | 20.0 °C | Other settings (1) | Open the page | › >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: child_lock=true",
      "18.0 | °C | Target | Target | 20.0 °C | Other settings (1) | Open the page | › >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: child_lock=true",
    ],
    row: [
      "19.5° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn off: power=false",
      "18.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: power=true",
    ],
    card: [
      "Thermostat | 19.5° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn off: power=false",
      "Thermostat | 18.0° | Target | 20.0° >> Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: power=true",
    ],
    page: [
      "Thermostat | Controls | 19.5 | °C | Target | Target | 20.0 °C | Other settings (1) >> Turn off: power=false; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: child_lock=true",
      "Thermostat | Controls | 18.0 | °C | Target | Target | 20.0 °C | Other settings (1) >> Turn on: power=true; Lower the setpoint: setpoint=19.5; Raise the setpoint: setpoint=20; Turn on: child_lock=true",
    ],
    zone: [
      "Room | 19.5° | Target | 20.0° >> Turn off: allThermostatsPowerOff; Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20",
      "Room | 18.0° | Target | 20.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20",
    ],
    zonePhone: ["Room | 19.5° | , open details", "Room | 18.0° | , open details"],
    zoneSheet: [
      "Room | 19.5 °C | Target | 20.0 °C | Turn off >> Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20; Turn off: allThermostatsPowerOff",
      "Room | 18.0 °C | Target | 20.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=19.5; Raise the setpoint: allThermostatsSetpoint=20; Turn on: allThermostatsPowerOn",
    ],
  },
  "air conditioner beside its metering plug": {
    like: "air conditioner",
    sheet: [
      '20.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (9) | Open the page | › >> Turn off: power=false; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; Turn off: state=false',
      '18.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (9) | Open the page | › >> Turn on: power=true; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; Turn on: state=true',
    ],
    page: [
      'Thermostat | Controls | 20.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (9) | Energy | Electrical metering | Power | 60 | W >> Turn off: power=false; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; Turn off: state=false',
      'Thermostat | Controls | 18.0 | °C | Outside | : | 5.0 °C | Target | Target | 21.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (9) | Energy | Electrical metering | Power | 0 | W >> Turn on: power=true; Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; Turn on: state=true',
    ],
  },
  "thermostat without a switch, beside a plug": {
    tile: [
      "19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    phone: ["19.5° → 21.0° | , open details", "19.5° → 17.0° | , open details"],
    sheet: [
      '19.5 | °C | Target | Target | 21.0 °C | Other settings (7) | Open the page | › >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn on: child_lock=true; auto: mode="auto"; heat: mode="heat"; off: mode="off"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true',
      '19.5 | °C | Target | Target | 17.0 °C | Other settings (7) | Open the page | › >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17; Turn on: child_lock=true; auto: mode="auto"; heat: mode="heat"; off: mode="off"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true',
    ],
    row: [
      "19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    card: [
      "Thermostat | 19.5° | Target | 21.0° >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21",
      "Thermostat | 19.5° | Target | 17.0° >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17",
    ],
    page: [
      'Thermostat | Controls | 19.5 | °C | Target | Target | 21.0 °C | Other settings (7) | Energy | Electrical metering | Power | 60 | W >> Lower the setpoint: setpoint=20.5; Raise the setpoint: setpoint=21; Turn on: child_lock=true; auto: mode="auto"; heat: mode="heat"; off: mode="off"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true',
      'Thermostat | Controls | 19.5 | °C | Target | Target | 17.0 °C | Other settings (7) | Energy | Electrical metering | Power | 0 | W >> Lower the setpoint: setpoint=16.5; Raise the setpoint: setpoint=17; Turn on: child_lock=true; auto: mode="auto"; heat: mode="heat"; off: mode="off"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true',
    ],
    zonePhone: "Room | 19.5° | , open details",
    zone: [
      "Room | 19.5° | Target | 21.0° >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
      "Room | 19.5° | Target | 17.0° >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
    ],
    zoneSheet: [
      "Room | 19.5 °C | Target | 21.0 °C >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
      "Room | 19.5 °C | Target | 17.0 °C >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
    ],
  },
  "radiator valve": {
    tile: "–",
    phone: ", open details",
    sheet: [
      '– | °C | Other settings (3) | Open the page | › >> Occupied heating setpoint: decrease: occupied_heating_setpoint=19; Occupied heating setpoint: increase: occupied_heating_setpoint=20; off: system_mode="off"; auto: system_mode="auto"; heat: system_mode="heat"',
      '– | °C | Other settings (3) | Open the page | › >> Occupied heating setpoint: decrease: occupied_heating_setpoint=6; Occupied heating setpoint: increase: occupied_heating_setpoint=7; off: system_mode="off"; auto: system_mode="auto"; heat: system_mode="heat"',
    ],
    row: "",
    card: "Thermostat",
    page: [
      'Thermostat | Controls | – | °C | Other settings (3) >> Occupied heating setpoint: decrease: occupied_heating_setpoint=19; Occupied heating setpoint: increase: occupied_heating_setpoint=20; off: system_mode="off"; auto: system_mode="auto"; heat: system_mode="heat"',
      'Thermostat | Controls | – | °C | Other settings (3) >> Occupied heating setpoint: decrease: occupied_heating_setpoint=6; Occupied heating setpoint: increase: occupied_heating_setpoint=7; off: system_mode="off"; auto: system_mode="auto"; heat: system_mode="heat"',
    ],
    zonePhone: "Room | , open details",
    zone: "Room | –",
    zoneSheet: "Room | –",
  },
  "heater on a relay": {
    tile: ['Eco >> Switch to comfort: state="OFF"', 'Comfort >> Switch to eco: state="ON"'],
    phone: ["Eco | , open details", "Comfort | , open details"],
    sheet: [
      'Eco | Switch to comfort | Open the page | › >> Switch to comfort: state="OFF"',
      'Comfort | Switch to eco | Open the page | › >> Switch to eco: state="ON"',
    ],
    row: ['Eco >> Switch to comfort: state="OFF"', 'Comfort >> Switch to eco: state="ON"'],
    card: "Electric Heater",
    page: [
      'Electric Heater | Controls | Eco | Relay on | Switch to comfort >> Switch to comfort: state="OFF"',
      'Electric Heater | Controls | Comfort | Relay off | Switch to eco >> Switch to eco: state="ON"',
    ],
    zone: ["Room | – | Eco", "Room | – | Comfort"],
    zonePhone: "Room | , open details",
    zoneSheet:
      'Room | – | All heaters | Comfort | Eco >> Comfort: allHeatersMode="comfort"; Eco: allHeatersMode="eco"',
  },
  "pilot-wire heater": {
    like: "heater on a relay",
    tile: ["Comfort", "Eco"],
    phone: ["Comfort | , open details", "Eco | , open details"],
    sheet: [
      'Comfort | Comfort | Eco | Frost protection | Off | Open the page | › >> Comfort: pilot_wire_mode="comfort"; Eco: pilot_wire_mode="eco"; Frost protection: pilot_wire_mode="frost_protection"; Off: pilot_wire_mode="off"',
      'Eco | Comfort | Eco | Frost protection | Off | Open the page | › >> Comfort: pilot_wire_mode="comfort"; Eco: pilot_wire_mode="eco"; Frost protection: pilot_wire_mode="frost_protection"; Off: pilot_wire_mode="off"',
    ],
    row: [
      'Comfort | [Comfort] >> Heater mode: pilot_wire_mode="eco"',
      'Eco | [Eco] >> Heater mode: pilot_wire_mode="comfort"',
    ],
    page: [
      'Electric Heater | Controls | Comfort | Comfort | Eco | Frost protection | Off | Energy | Electrical metering | Power | 1 | kW >> Comfort: pilot_wire_mode="comfort"; Eco: pilot_wire_mode="eco"; Frost protection: pilot_wire_mode="frost_protection"; Off: pilot_wire_mode="off"',
      'Electric Heater | Controls | Eco | Comfort | Eco | Frost protection | Off | Energy | Electrical metering | Power | 0 | W >> Comfort: pilot_wire_mode="comfort"; Eco: pilot_wire_mode="eco"; Frost protection: pilot_wire_mode="frost_protection"; Off: pilot_wire_mode="off"',
    ],
    zone: ["Room | – | Comfort", "Room | – | Eco"],
    zoneSheet:
      'Room | – | All heaters | Comfort | Eco | Frost protection | Off >> Comfort: allHeatersMode="comfort"; Eco: allHeatersMode="eco"; Frost protection: allHeatersMode="frost_protection"; Off: allHeatersMode="off"',
  },
  "heater on a Tasmota relay": { like: "heater on a relay" },
  "heater on a Tasmota relay, bound before 1.109": {
    like: "heater on a relay",
    tile: ["Eco", "Comfort"],
    sheet: ["Eco | Open the page | ›", "Comfort | Open the page | ›"],
    row: ["Eco", "Comfort"],
    page: [
      "Electric Heater | Controls | Eco | Relay on",
      "Electric Heater | Controls | Comfort | Relay off",
    ],
    zone: "Room | –",
    zoneSheet: "Room | –",
  },
  "water heater": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: ['Water Heater >> Turn off: state="OFF"', 'Water Heater >> Turn on: state="ON"'],
    page: [
      'Water Heater | Controls | On >> On: state="OFF"',
      'Water Heater | Controls | Off >> Off: state="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 | Close all >> Close all: state=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water heater on a metering plug": {
    like: "water heater",
    tile: ['On | 60 | W >> Turn off: state="OFF"', 'Off | 0 | W >> Turn on: state="ON"'],
    row: ['60 W >> Turn off: state="OFF"', '0 W >> Turn on: state="ON"'],
    page: [
      'Water Heater | Controls | On | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A >> On: state="OFF"',
      'Water Heater | Controls | Off | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A >> Off: state="ON"',
    ],
    zone: [
      "Room | 1 | / | 1 | Close all >> Close all: state=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "weather station": {
    tile: ["Outdoor | 12.4°", "Outdoor | 3.0°"],
    phone: ["Out. | 12.4° | , open details", "Out. | 3.0° | , open details"],
    sheet: [
      "netatmoOutdoor | 70% | Temperature | 12.4 | °C | Humidity | 71 | % | netatmoWind | 60% | Speed | 14 | km/h | Gusts | 32 | km/h | Direction | 180 | ° | Gust dir. | 190 | ° | Open the page | ›",
      "netatmoOutdoor | 70% | Temperature | 3 | °C | Humidity | 90 | % | netatmoWind | 60% | Speed | 0 | km/h | Gusts | 0 | km/h | Direction | 0 | ° | Gust dir. | 0 | ° | Open the page | ›",
    ],
    row: ["12.4° | 71% | 14 km/h", "3.0° | 90% | 0 km/h"],
    card: [
      "Weather Station | 190 ° | 32 km/h | 71% | 12.4° | 180 ° | 14 km/h",
      "Weather Station | 0 ° | 0 km/h | 90% | 3.0° | 0 ° | 0 km/h",
    ],
    page: [
      "Weather Station | netatmoOutdoor | 70% | 12.4 | °C | Temperature | Humidity | 71 | % | netatmoWind | 60% | 14 | km/h | Speed | , | S | Gusts | 32 | km/h | Gust dir. | 190 | °",
      "Weather Station | netatmoOutdoor | 70% | 3 | °C | Temperature | Humidity | 90 | % | netatmoWind | 60% | 0 | km/h | Speed | , | N | Gusts | 0 | km/h | Gust dir. | 0 | °",
    ],
  },
  "weather station with its indoor module": {
    tile: ["Outdoor | 12.4° | Indoor | 20.7°", "Outdoor | 3.0° | Indoor | 17.2°"],
    phone: [
      "Out. | 12.4° | In. | 20.7° | , open details",
      "Out. | 3.0° | In. | 17.2° | , open details",
    ],
    sheet: [
      "netatmoOutdoor | 70% | Temperature | 12.4 | °C | Humidity | 71 | % | netatmoIndoor | 55% | Temperature | 20.7 | °C | Humidity | 45 | % | Open the page | ›",
      "netatmoOutdoor | 70% | Temperature | 3 | °C | Humidity | 90 | % | netatmoIndoor | 55% | Temperature | 17.2 | °C | Humidity | 52 | % | Open the page | ›",
    ],
    row: ["20.7° | 45%", "17.2° | 52%"],
    card: [
      "Weather Station | 45% | 71% | 20.7° | 12.4°",
      "Weather Station | 52% | 90% | 17.2° | 3.0°",
    ],
    page: [
      "Weather Station | netatmoIndoor | 55% | 20.7 | °C | Temperature | Humidity | 45 | % | netatmoOutdoor | 70% | 12.4 | °C | Temperature | Humidity | 71 | %",
      "Weather Station | netatmoIndoor | 55% | 17.2 | °C | Temperature | Humidity | 52 | % | netatmoOutdoor | 70% | 3 | °C | Temperature | Humidity | 90 | %",
    ],
  },
  "weather forecast": {
    tile: "16 | ° | 6 | ° | Sunny | 10% | 20 km/h",
    phone: "16° / 6° – 💧10% | , open details",
    sheet:
      "Tue | Tuesday | 16 | °C | 6 | °C | 20 | km/h | Wed | Wednesday | 17 | °C | 7 | °C | 20 | km/h | Thu | Thursday | 18 | °C | 8 | °C | 20 | km/h | Fri | Friday | 19 | °C | 9 | °C | 20 | km/h | Sat | Saturday | 20 | °C | 10 | °C | 20 | km/h | Open the page | ›",
    row: "16 | ° | 17 | ° | 18 | ° | 19 | ° | 20 | °",
    card: "Weather Forecast",
    page: "Weather Forecast | Tuesday | 16 | °C | 6 | °C | 10% | 20 km/h | Wednesday | 17 | °C | 7 | °C | 10% | 20 km/h | Thursday | 18 | °C | 8 | °C | 10% | 20 km/h | Friday | 19 | °C | 9 | °C | 10% | 20 km/h | Saturday | 20 | °C | 10 | °C | 10% | 20 km/h",
  },
  "gate with a reed switch": {
    tile: ["Open | Operate >> Operate: command=null", "Closed | Operate >> Operate: command=null"],
    phone: ["Open | , operate >> tap: command=null", "Closed | , operate >> tap: command=null"],
    row: ["Open >> Operate: command=null", "Closed >> Operate: command=null"],
    card: ["Gate | Open >> Operate: command=null", "Gate | Closed >> Operate: command=null"],
    page: [
      "Gate | Controls | Open | Operate >> Operate: command=null",
      "Gate | Controls | Closed | Operate >> Operate: command=null",
    ],
  },
  "gate without a sensor": {
    tile: "Operate >> Operate: command=null",
    phone: ", operate >> tap: command=null",
    row: " >> Operate: command=null",
    card: "Gate >> Operate: command=null",
    page: "Gate | Controls | Operate >> Operate: command=null",
  },
  "gate on an ON/OFF relay": { like: "gate with a reed switch" },
  "gate with two contacts": { like: "gate with a reed switch" },
  "meter of the workshop": {
    tile: ["– | Today | 640 | W", "– | Today | 0 | W"],
    phone: ["640 W | , open details", "0 W | , open details"],
    sheet: [
      "Electrical metering | Power | 640 | W | Open the page | ›",
      "Electrical metering | Power | 0 | W | Open the page | ›",
    ],
    row: ["640 | W", "0 | W"],
    card: "Energy Meter (sub-meter)",
    page: [
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 640 | W",
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "submeter on a clamp": {
    tile: ["– | Today | 850 | W", "– | Today | 0 | W"],
    phone: ["850 W | , open details", "0 W | , open details"],
    sheet: [
      "Electrical metering | Power | 850 | W | Open the page | ›",
      "Electrical metering | Power | 0 | W | Open the page | ›",
    ],
    row: ["850 | W", "0 | W"],
    card: "Energy Meter (sub-meter)",
    page: [
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 850 | W",
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "submeter without an energy counter": {
    tile: ["– | Today | 2.1 | kW", "– | Today | 0 | W"],
    phone: ["2.1 kW | , open details", "0 W | , open details"],
    sheet: [
      "Electrical metering | Power | 2.1 | kW | Open the page | ›",
      "Electrical metering | Power | 0 | W | Open the page | ›",
    ],
    row: ["2.1 | kW", "0 | W"],
    card: "Energy Meter (sub-meter)",
    page: [
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 2.1 | kW",
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "main meter": {
    page: [
      "Energy Meter (main) | Energy | Electrical metering | Power | 1.5 | kW",
      "Energy Meter (main) | Energy | Electrical metering | Power | -300 | W",
    ],
    row: ["1.5 | kW", "-300 | W"],
    phone: ["1.5 kW | , open details", "-300 W | , open details"],
    sheet: [
      "Electrical metering | Power | 1.5 | kW | Open the page | ›",
      "Electrical metering | Power | -300 | W | Open the page | ›",
    ],
    tile: ["– | Today | 1.5 | kW", "– | Today | -300 | W"],
    card: "Energy Meter (main)",
  },
  "production meter": {
    tile: ["– | Today | 640 | W", "– | Today | 0 | W"],
    phone: ["640 W | , open details", "0 W | , open details"],
    sheet: [
      "Electrical metering | Power | 640 | W | Open the page | ›",
      "Electrical metering | Power | 0 | W | Open the page | ›",
    ],
    row: ["640 | W", "0 | W"],
    card: "Energy Meter (production)",
    page: [
      "Energy Meter (production) | Energy | Electrical metering | Power | 640 | W",
      "Energy Meter (production) | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "roof panel": {
    tile: ["280 W – 8.2 A – 34 V", "Standby"],
    phone: ["280 W – 8.2 A – 34 V", "Standby"],
    row: ["280 W", "0 W"],
    card: "Solar Panel",
    page: [
      "Solar Panel | Solar panel | Power | 280 W | Energy | – | Voltage | 34 V | Current | 8.2 A | Device temperature | 41.0 °C",
      "Solar Panel | Solar panel | Power | 0 W | Energy | – | Voltage | 0 V | Current | 0 A | Device temperature | 12.0 °C",
    ],
  },
  "second panel of an inverter": {
    tile: ["290 W – 9 A – 32 V", "Standby"],
    phone: ["290 W – 9 A – 32 V", "Standby"],
    row: ["290 W", "0 W"],
    card: "Solar Panel",
    page: [
      "Solar Panel | Solar panel | Power | 290 W | Energy | – | Voltage | 32 V | Current | 9 A | Device temperature | 40.0 °C",
      "Solar Panel | Solar panel | Power | 0 W | Energy | – | Voltage | 0 V | Current | 0 A | Device temperature | 10.0 °C",
    ],
  },
  television: {
    tile: ["HDMI1 >> Turn off: state=false", "Off >> Turn on: state=true"],
    phone: [
      "HDMI1 | , open details >> Turn off: state=false",
      "Off | , open details >> Turn on: state=true",
    ],
    sheet: [
      'HDMI1 | Movie | Source | [HDMI1] | Volume | Open the page | › >> Turn off: state=false; Source: input_source="TV"; Mute: mute=true',
      'Off | Source | [Choose a source] | Volume | Open the page | › >> Turn on: state=true; Source: input_source="TV"',
    ],
    row: ["HDMI1", "Off"],
    card: "Media Player",
    page: [
      'Media Player | Controls | HDMI1 | Movie | Source | [HDMI1] | Volume >> Turn off: state=false; Source: input_source="TV"; Mute: mute=true',
      'Media Player | Controls | Off | Source | [Choose a source] | Volume >> Turn on: state=true; Source: input_source="TV"',
    ],
  },
  "television beside its metering plug": {
    like: "television",
    page: [
      'Media Player | Controls | HDMI1 | Movie | Source | [HDMI1] | Volume | Energy | Electrical metering | Power | 60 | W >> Turn off: state=false; Source: input_source="TV"; Mute: mute=true',
      'Media Player | Controls | Off | Source | [Choose a source] | Volume | Energy | Electrical metering | Power | 0 | W >> Turn on: state=true; Source: input_source="TV"',
    ],
  },
  "television that only switches": {
    tile: ["On >> Turn off: state=false", "Off >> Turn on: state=true"],
    phone: ["On | , toggle >> tap: state=false", "Off | , toggle >> tap: state=true"],
    card: "Media Player",
    page: [
      "Media Player | Controls | On >> Turn off: state=false",
      "Media Player | Controls | Off >> Turn on: state=true",
    ],
    row: ["On", "Off"],
  },
  "laundry dryer": {
    tile: ["On", "Off"],
    phone: ["On | , open details", "Off | , open details"],
    sheet: ["On | Open the page | ›", "Off | Open the page | ›"],
    row: ["On", "Off"],
    card: "Appliance",
    page: ["Appliance | Status | On", "Appliance | Status | Off"],
  },
  "dishwasher on a metering plug": {
    like: "laundry dryer",
    sheet: [
      "On | Power | 60 W | Other data | Child lock | No | Open the page | ›",
      "Off | Other data | Child lock | No | Open the page | ›",
    ],
    page: [
      "Appliance | Status | On | Power | 60 W | Other data | Child lock | No | Energy | Electrical metering | Power | 60 | W",
      "Appliance | Status | Off | Other data | Child lock | No | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "washing machine": {
    tile: ["Running | 52 min", "Off"],
    phone: ["52 min | , open details", "Off | , open details"],
    sheet: [
      "Running | Wash | Progress | 40% | Time remaining | 52 min | Open the page | ›",
      "Off | Open the page | ›",
    ],
    row: ["Running | 52 min | 40%", "Off"],
    card: "Washing machine",
    page: [
      "Washing machine | Status | Running | Wash | Progress | 40% | Time remaining | 52 min | Energy",
      "Washing machine | Status | Off | Energy",
    ],
  },
  "Miele washing machine": {
    tile: ["Running | 30 min", "Off"],
    phone: ["30 min | , open details", "Off | , open details"],
    sheet: [
      "Running | Rinse | Progress | 60% | Time remaining | 30 min | Door | Closed | Other data | Detergent, container 1 | 70% | Detergent, container 2 | 45% | Program | Coton | Open the page | ›",
      "Off | Door | Closed | Other data | Detergent, container 1 | 70% | Detergent, container 2 | 45% | Program | Coton | Open the page | ›",
    ],
    row: ["Running | 30 min | 60%", "Off"],
    card: "Washing machine",
    page: [
      "Washing machine | Status | Running | Rinse | Progress | 60% | Time remaining | 30 min | Door | Closed | Other data | Detergent, container 1 | 70% | Detergent, container 2 | 45% | Program | Coton | Energy",
      "Washing machine | Status | Off | Door | Closed | Other data | Detergent, container 1 | 70% | Detergent, container 2 | 45% | Program | Coton | Energy",
    ],
  },
  "washing machine beside its metering plug": {
    like: "washing machine",
    sheet: [
      "Running | Wash | Progress | 40% | Time remaining | 52 min | Power | 60 W | Other data | Child lock | No | Open the page | ›",
      "Off | Other data | Child lock | No | Open the page | ›",
    ],
    page: [
      "Washing machine | Status | Running | Wash | Progress | 40% | Time remaining | 52 min | Power | 60 W | Other data | Child lock | No | Energy | Electrical metering | Power | 60 | W",
      "Washing machine | Status | Off | Other data | Child lock | No | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "garden valve": {
    tile: ["Open >> Turn off: state=false", "Closed >> Turn on: state=true"],
    phone: ['Open | , toggle >> tap: state="OFF"', 'Closed | , toggle >> tap: state="ON"'],
    row: ['0.6 | m³/h >> Close: state="OFF"', ' >> Open: state="ON"'],
    card: ['Water valve | 0.6 | m³/h >> Close: state="OFF"', 'Water valve >> Open: state="ON"'],
    page: [
      'Water valve | Controls | Open | 0.6 | m³/h | 90% | Normal | Duration | [10] | min | Water for 10 min >> Open: state="OFF"; Water for 31 min: state={"state":"ON","on_time":1860}',
      'Water valve | Controls | Closed | 90% | Normal | Duration | [10] | min | Water for 10 min >> Closed: state="ON"; Water for 31 min: state={"state":"ON","on_time":1860}',
    ],
    zone: [
      "Room | 1 | / | 1 | 0.6 | m³/h | Close all >> Close all: state=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water valve on a relay": {
    tile: ['Open >> Turn off: state="OFF"', 'Closed >> Turn on: state="ON"'],
    phone: ['Open | , toggle >> tap: state="OFF"', 'Closed | , toggle >> tap: state="ON"'],
    row: [' >> Close: state="OFF"', ' >> Open: state="ON"'],
    card: ['Water valve >> Close: state="OFF"', 'Water valve >> Open: state="ON"'],
    page: [
      'Water valve | Controls | Open >> Open: state="OFF"',
      'Water valve | Controls | Closed >> Closed: state="ON"',
    ],
    zone: [
      'Room | 1 | / | 1 | Close all >> Close all: state="OFF"',
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water valve on a relay, bound before 1.109": {
    tile: ["Open", "Closed"],
    phone: ["Open", "Closed"],
    row: "",
    card: "Water valve",
    page: "Water valve | Controls",
    zone: ["Room | 1 | / | 1 | Close all", "Room | 0 | / | 1 | Close all"],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "pump of the pool": {
    tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
    phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
    row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
    card: "Pool pump",
    page: [
      'Pool pump | Controls | On >> On: state="OFF"',
      'Pool pump | Controls | Off >> Off: state="ON"',
    ],
  },
  "pool pump on a Zigbee relay": { like: "pump of the pool" },
  "pool heat pump": {
    tile: [
      "26.0° | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "24.0° | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    sheet: [
      "26.0 °C | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "24.0 °C | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    phone: ["26.0° → 28.0° | , open details", "24.0° – off | , open details"],
    row: [
      "26.0° | SMART | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "24.0° | OFF | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    card: "Pool heat pump",
    page: [
      "Pool heat pump | Controls | 26.0 °C | SMART | Target | 28.0 °C >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "Pool heat pump | Controls | 24.0 °C | OFF | Target | 28.0 °C >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
  },
  "kitchen display": {
    tile: ["80%", "0%"],
    phone: "",
    row: ["80%", "0%"],
    card: ["Sowel display | , 80 %", "Sowel display | , Off"],
    page: [
      'Sowel display | Display state | Firmware version | 1.4.0 | Up since | 1 h | Wi-Fi signal | -60 dBm | Language | [FR] | Brightness | [80] | 80% >> slider: language="en"; slider: brightness=25',
      'Sowel display | Display state | Firmware version | 1.4.0 | Up since | 1 h | Wi-Fi signal | -60 dBm | Language | [FR] | Brightness | [0] | Off >> slider: language="en"; slider: brightness=25',
    ],
  },
  "camera that moves": {
    tile: [
      "Monitoring on >> camera that moves, Monitoring: monitoring=false",
      "Monitoring off >> camera that moves, Monitoring: monitoring=true",
    ],
    phone: [", Monitoring on | , open details", ", open details"],
    sheet: [
      'Refresh | Saved positions | Edit | Gate | Garden | Save this view | Monitoring on | Detection by the camera | Open the page | › >> Move the camera up: ptz="up"; Move the camera down: ptz="down"; Move the camera left: ptz="left"; Move the camera right: ptz="right"; Zoom out: ptz="zoom_out"; Zoom in: ptz="zoom_in"; Gate: preset_go="1"; Delete the position Gate: preset_delete="1"; Garden: preset_go="2"; Delete the position Garden: preset_delete="2"; Save: preset_save="New name"; Monitoring: monitoring=false; Detection by the camera: own_detection=false',
      "No picture | Monitoring is off. | Monitoring off | Detection by the camera | Open the page | › >> Monitoring: monitoring=true; Detection by the camera: own_detection=true",
    ],
    row: "",
    card: "Camera",
    page: [
      'Camera | Camera | Refresh | Saved positions | Edit | Gate | Garden | Save this view | Monitoring on | Detection by the camera >> Move the camera up: ptz="up"; Move the camera down: ptz="down"; Move the camera left: ptz="left"; Move the camera right: ptz="right"; Zoom out: ptz="zoom_out"; Zoom in: ptz="zoom_in"; Gate: preset_go="1"; Delete the position Gate: preset_delete="1"; Garden: preset_go="2"; Delete the position Garden: preset_delete="2"; Save: preset_save="New name"; Monitoring: monitoring=false; Detection by the camera: own_detection=false',
      "Camera | Camera | No picture | Monitoring is off. | Monitoring off | Detection by the camera >> Monitoring: monitoring=true; Detection by the camera: own_detection=true",
    ],
  },
  "camera bound before its moves": {
    tile: [
      "Monitoring on >> camera bound before its moves, Monitoring: monitoring=false",
      "Monitoring off >> camera bound before its moves, Monitoring: monitoring=true",
    ],
    phone: [", Monitoring on | , open details", ", open details"],
    sheet: [
      "Refresh | Monitoring on | Open the page | › >> Monitoring: monitoring=false",
      "No picture | Monitoring is off. | Monitoring off | Open the page | › >> Monitoring: monitoring=true",
    ],
    row: "",
    card: "Camera",
    page: [
      "Camera | Camera | Refresh | Monitoring on >> Monitoring: monitoring=false",
      "Camera | Camera | No picture | Monitoring is off. | Monitoring off >> Monitoring: monitoring=true",
    ],
  },
  "front camera": {
    tile: [
      "Monitoring on >> front camera, Monitoring: monitoring=false",
      "Monitoring off >> front camera, Monitoring: monitoring=true",
    ],
    phone: [", Monitoring on | , open details", ", open details"],
    sheet: [
      "Refresh | Live view | Monitoring on | Open the page | › >> Monitoring: monitoring=false",
      "No picture | Monitoring is off. | Monitoring off | Open the page | › >> Monitoring: monitoring=true",
    ],
    row: "",
    card: "Camera",
    page: [
      "Camera | Camera | Refresh | Live view | Monitoring on >> Monitoring: monitoring=false",
      "Camera | Camera | No picture | Monitoring is off. | Monitoring off >> Monitoring: monitoring=true",
    ],
  },
  "two-speed ventilation": {
    tile: [
      'V2 | Off | V1 | V2 >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
      'Off | Off | V1 | V2 >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
    ],
    phone: ["V2 | , open details", "Off | , open details"],
    sheet: 'Off | V1 | V2 | Open the page | › >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
    row: 'Off | V1 | V2 >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
    card: 'Ventilation (VMC) | Off | V1 | V2 >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
    page: 'Ventilation (VMC) | Controls | Off | V1 | V2 >> Off: speed="off"; V1: speed="v1"; V2: speed="v2"',
  },
  "ventilation with one speed": {
    tile: [
      'V1 | Off | On >> Off: speed="off"; On: speed="v1"',
      'Off | Off | On >> Off: speed="off"; On: speed="v1"',
    ],
    phone: ["V1 | , open details", "Off | , open details"],
    sheet: 'Off | On | Open the page | › >> Off: speed="off"; On: speed="v1"',
    row: 'Off | On >> Off: speed="off"; On: speed="v1"',
    card: 'Ventilation (VMC) | Off | On >> Off: speed="off"; On: speed="v1"',
    page: 'Ventilation (VMC) | Controls | Off | On >> Off: speed="off"; On: speed="v1"',
  },
  "rack power supply": {
    tile: [
      "On mains | Battery | 100% | Autonomy | 30 min | Load | 22%",
      "On battery | Battery | 71% | Autonomy | 15 min | Load | 22%",
    ],
    phone: ["On mains – 100%", "On battery – 71% – 15 min"],
    row: ["On mains | 100%", "On battery | 71% | 15 min"],
    card: "UPS",
    page: [
      "UPS | On mains | 30 | min | Battery runtime – load 22% – battery 100% | Protected load | 22 | % | Mains | 231 | V | Battery | 100 | % | ▸ | Technical sheet | 12 values | Alarm | – | Battery temperature | – | Battery voltage | 27.1 V | Calibrating | – | Charging | – | Discharging | – | Input frequency | 50 Hz | Output voltage | 230 V | Battery needs replacing | – | Serial number | – | Raw status flags | OL | UPS temperature | –",
      "UPS | On battery | 15 | min | Battery 71% – load 22% | Protected load | 22 | % | Mains | absent | Battery | 71 | % | discharging | ▸ | Technical sheet | 12 values | Alarm | – | Battery temperature | – | Battery voltage | 27.1 V | Calibrating | – | Charging | – | Discharging | ✓ | Input frequency | 50 Hz | Output voltage | 230 V | Battery needs replacing | – | Serial number | – | Raw status flags | OB | UPS temperature | –",
    ],
  },
  "battery of the house": {
    tile: ["Charging 800 W | Level | 62%", "Discharging 450 W | Level | 40%"],
    phone: ["Charging 800 W | 62% | , open details", "Discharging 450 W | 40% | , open details"],
    sheet: [
      "Charging | 800 W | Level | 62% | Calibrating | – | Highest cell | 3.33 V | Lowest cell | 3.31 V | Minimum level, maker's app | – | Pack power | 790 W | Pack voltage | 49.8 V | Temperature | 24.0 °C | What it saves: see Costs | Open the page | ›",
      "Discharging | 450 W | Level | 40% | Calibrating | – | Highest cell | 3.24 V | Lowest cell | 3.2 V | Minimum level, maker's app | – | Pack power | -460 W | Pack voltage | 48.3 V | Temperature | 24.0 °C | What it saves: see Costs | Open the page | ›",
    ],
    row: ["Charging | 800 W | 62%", "Discharging | 450 W | 40%"],
    card: "Home battery",
    page: [
      "Home battery | Charging | 800 W | Level | 62% | Calibrating | – | Highest cell | 3.33 V | Lowest cell | 3.31 V | Minimum level, maker's app | – | Pack power | 790 W | Pack voltage | 49.8 V | Temperature | 24.0 °C | What it saves: see Costs",
      "Home battery | Discharging | 450 W | Level | 40% | Calibrating | – | Highest cell | 3.24 V | Lowest cell | 3.2 V | Minimum level, maker's app | – | Pack power | -460 W | Pack voltage | 48.3 V | Temperature | 24.0 °C | What it saves: see Costs",
    ],
  },
  "home battery behind a meter": {
    tile: ["Charging 640 W", "At rest"],
    phone: ["Charging 640 W | , open details", "At rest | , open details"],
    sheet: [
      "Charging | 640 W | What it saves: see Costs | Open the page | ›",
      "At rest | 0 W | What it saves: see Costs | Open the page | ›",
    ],
    row: ["Charging | 640 W", "At rest"],
    card: "Home battery",
    page: [
      "Home battery | Charging | 640 W | What it saves: see Costs",
      "Home battery | At rest | 0 W | What it saves: see Costs",
    ],
  },
  "garage charger": {
    tile: [
      'Charging | 3.7 | kW | 4.2 | kWh >> Turn off: state="OFF"',
      'Plugged in >> Turn on: state="ON"',
    ],
    phone: ["Charging – 3.7 kW | , open details", "Plugged in | , open details"],
    sheet: [
      'Charging | Charging | On | Power | 3.7 kW | This session | 4.2 kWh | Current | 16 A | Voltage | 230 V | Charging current | Charging current | 16 A | 6 – 16 A | Charger details (7) | Open the page | › >> On: state="OFF"; Lower the charging current: charge_current=15; Raise the charging current: charge_current=16',
      'Plugged in | Charging | Off | Power | 0 W | This session | 0 kWh | Current | 0 A | Voltage | 230 V | Charging current | Charging current | 16 A | 6 – 16 A | Charger details (7) | Open the page | › >> Off: state="ON"; Lower the charging current: charge_current=15; Raise the charging current: charge_current=16',
    ],
    row: ['Charging | 3.7 kW >> Turn off: state="OFF"', 'Plugged in >> Turn on: state="ON"'],
    card: "EV charger",
    page: [
      'EV charger | Controls | Charging | Charging | On | Power | 3.7 kW | This session | 4.2 kWh | Current | 16 A | Voltage | 230 V | Charging current | Charging current | 16 A | 6 – 16 A | Charger details (7) | Charging sessions | December 2026 | No charging session this month. | Energy >> On: state="OFF"; Lower the charging current: charge_current=15; Raise the charging current: charge_current=16',
      'EV charger | Controls | Plugged in | Charging | Off | Power | 0 W | This session | 0 kWh | Current | 0 A | Voltage | 230 V | Charging current | Charging current | 16 A | 6 – 16 A | Charger details (7) | Charging sessions | December 2026 | No charging session this month. | Energy >> Off: state="ON"; Lower the charging current: charge_current=15; Raise the charging current: charge_current=16',
    ],
  },
  "family car": {
    tile: ["55 | % | 210 km, Charging | 30 min ago", "80 | % | 300 km, Unplugged | 30 min ago"],
    phone: [
      "55% | 210 km, Charging, 30 min | , open details",
      "80% | 300 km, Unplugged, 30 min | , open details",
    ],
    sheet: [
      "55 | % | 210 km | , limit 80 % | Charging | At home | Reported 30 min ago | Wake up | Start charging | Charge limit | Charge limit | 80% | Mileage | 12,000 km | Charge power | 3.6 kW | Fuel left | 40 L | Fuel range | 500 km | Open the page | › >> Read the car now: refresh=null; Wake up: wake=null; Start charging: charge_start=null; Lower the charge limit: charge_limit=75; Raise the charge limit: charge_limit=80",
      "80 | % | 300 km | , limit 80 % | Unplugged | Away | Reported 30 min ago | Wake up | Start charging | Charge limit | Charge limit | 80% | Mileage | 12,010 km | Charge power | 0 W | Fuel left | 40 L | Fuel range | 500 km | Open the page | › >> Read the car now: refresh=null; Wake up: wake=null; Start charging: charge_start=null; Lower the charge limit: charge_limit=75; Raise the charge limit: charge_limit=80",
    ],
    row: ["55% | 210 km | Charging | 30 min ago", "80% | 300 km | Unplugged | 30 min ago"],
    card: "Electric vehicle",
    page: [
      "Electric vehicle | Controls | 55 | % | 210 km | , limit 80 % | Charging | At home | Reported 30 min ago | Wake up | Start charging | Charge limit | Charge limit | 80% | Mileage | 12,000 km | Charge power | 3.6 kW | Fuel left | 40 L | Fuel range | 500 km | Home charging | December 2026 >> Read the car now: refresh=null; Wake up: wake=null; Start charging: charge_start=null; Lower the charge limit: charge_limit=75; Raise the charge limit: charge_limit=80",
      "Electric vehicle | Controls | 80 | % | 300 km | , limit 80 % | Unplugged | Away | Reported 30 min ago | Wake up | Start charging | Charge limit | Charge limit | 80% | Mileage | 12,010 km | Charge power | 0 W | Fuel left | 40 L | Fuel range | 500 km | Home charging | December 2026 >> Read the car now: refresh=null; Wake up: wake=null; Start charging: charge_start=null; Lower the charge limit: charge_limit=75; Raise the charge limit: charge_limit=80",
    ],
  },
  "dimmable light bound before the order categories": {
    tile: [
      '[127] | 50 | % >> slider: brightness=64; Turn off: state="OFF"',
      '[127] | 50 | % >> slider: brightness=64; Turn on: state="ON"',
    ],
    phone: "50% | , open details",
    sheet: [
      '[127] | 50% | On | Open the page | › >> slider: brightness=64; On: state="OFF"',
      '[127] | 50% | Off | Open the page | › >> slider: brightness=64; Off: state="ON"',
    ],
    row: [
      '[127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
      '[127] | 50% >> slider: brightness=64; Turn on: state="ON"',
    ],
    card: [
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn off: state="OFF"',
      'Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn on: state="ON"',
    ],
    page: [
      'Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state="OFF"; slider: brightness=64',
      'Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state="ON"; slider: brightness=64',
    ],
  },
  "pool cover bound before the order categories": {
    page: [
      'Pool cover | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Pool cover | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed | [0] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
    ],
    phone: ["80% | , open details", "Closed | , open details"],
    tile: [
      '80 | % >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    card: "Pool cover",
  },
  "relay whose clamp was bound by hand": {
    like: "metering plug",
    sheet: [
      'On | Turn off | Electrical metering | Power | 850 | W | Open the page | › >> Turn off: state="OFF"',
      'Off | Turn on | Electrical metering | Power | 0 | W | Open the page | › >> Turn on: state="ON"',
    ],
    row: ['850 W >> Turn off: state="OFF"', '0 W >> Turn on: state="ON"'],
    page: [
      'Plug or relay | Controls | On | Energy | Electrical metering | Power | 850 | W >> On: state="OFF"',
      'Plug or relay | Controls | Off | Energy | Electrical metering | Power | 0 | W >> Off: state="ON"',
    ],
  },
  "water heater on two relays, mains and solar": {
    tile: 'Off >> Turn on: state="ON"',
    phone: 'Off | , toggle >> tap: state="ON"',
    row: [
      ' >> Turn on: state="ON"; Solar, Turn off: solar=false',
      ' >> Turn on: state="ON"; Solar, Turn on: solar=true',
    ],
    card: [
      'Water Heater >> Turn on: state="ON"; Solar, Turn off: solar=false',
      'Water Heater >> Turn on: state="ON"; Solar, Turn on: solar=true',
    ],
    page: [
      'Water Heater | Controls | Off | Solar | , | On >> Off: state="ON"; Solar, On: solar=false',
      'Water Heater | Controls | Off | Solar | , | Off >> Off: state="ON"; Solar, Off: solar=true',
    ],
    zone: "Room | 0 | / | 1 | Close all",
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water heater on its solar relay only": {
    tile: ["On >> Turn off: solar=false", "Off >> Turn on: solar=true"],
    phone: ['On | , toggle >> tap: solar="OFF"', 'Off | , toggle >> tap: solar="ON"'],
    row: [" >> Solar, Turn off: solar=false", " >> Solar, Turn on: solar=true"],
    card: [
      "Water Heater >> Solar, Turn off: solar=false",
      "Water Heater >> Solar, Turn on: solar=true",
    ],
    page: [
      "Water Heater | Controls | Solar | , | On >> Solar, On: solar=false",
      "Water Heater | Controls | Solar | , | Off >> Solar, Off: solar=true",
    ],
    zone: "Room | 0 | / | 1 | Close all",
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water heater with a temperature probe": {
    like: "water heater",
    tile: ['On | 21.5° >> Turn off: state="OFF"', 'Off | 19.0° >> Turn on: state="ON"'],
    phone: [
      'On – 21.5° | , toggle >> tap: state="OFF"',
      'Off – 19.0° | , toggle >> tap: state="ON"',
    ],
    row: ['21.5° >> Turn off: state="OFF"', '19.0° >> Turn on: state="ON"'],
  },
  "submeter on a clamp and a plug": { like: "submeter without an energy counter" },
  "light on two modules, created by the API": {
    page: [
      'Light (On/Off) | Controls | On >> On: state="OFF" and power1="OFF"',
      'Light (On/Off) | Controls | Off >> Off: power1="ON" and state="ON"',
    ],
    card: [
      'Light (On/Off) >> Turn off: state="OFF" and power1="OFF"',
      'Light (On/Off) >> Turn on: power1="ON" and state="ON"',
    ],
    row: [' >> Turn off: state="OFF" and power1="OFF"', ' >> Turn on: power1="ON" and state="ON"'],
    phone: [
      'On | , toggle >> tap: state="OFF" and power1="OFF"',
      'Off | , toggle >> tap: power1="ON" and state="ON"',
    ],
    tile: [
      'On >> Turn off: state="OFF" and power1="OFF"',
      'Off >> Turn on: power1="ON" and state="ON"',
    ],
    like: "light on two modules",
  },
  "dimmable ESPHome light, created by the API": {
    like: "dimmable ESPHome light",
    tile: [
      "[50] | 50 | % >> slider: luce_studio_brightness=25; Turn off: luce_studio=false",
      "[50] | 50 | % >> slider: luce_studio_brightness=25; Turn on: luce_studio=true",
    ],
    sheet: [
      "[50] | 50% | On | Open the page | › >> slider: luce_studio_brightness=25; On: luce_studio=false",
      "[50] | 50% | Off | Open the page | › >> slider: luce_studio_brightness=25; Off: luce_studio=true",
    ],
    row: [
      "[50] | 50% >> slider: luce_studio_brightness=25; Turn off: luce_studio=false",
      "[50] | 50% >> slider: luce_studio_brightness=25; Turn on: luce_studio=true",
    ],
    card: [
      "Light (Dimmable) | [50] | 50% >> slider: luce_studio_brightness=25; Turn off: luce_studio=false",
      "Light (Dimmable) | [50] | 50% >> slider: luce_studio_brightness=25; Turn on: luce_studio=true",
    ],
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [50] | 50% >> On: luce_studio=false; slider: luce_studio_brightness=25",
      "Light (Dimmable) | Controls | Off | Brightness | [50] | 50% >> Off: luce_studio=true; slider: luce_studio_brightness=25",
    ],
  },
  "colour light, created by the API": { like: "colour light" },
  "shutter on Tasmota, created by the API": {
    like: "bay shutter",
    tile: [
      '80 | % >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed | [0] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    card: [
      'Shutter | [80] | 80% >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Shutter | [0] | Closed >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
  },
  "shutter on the second motor of a Tasmota, created by the API": {
    like: "bay shutter",
    tile: [
      '80 | % >> Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
      'Closed >> Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
    ],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: shutter1_position=25; button: shutter1_state="OPEN"; button: shutter1_state="STOP"; button: shutter1_state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: shutter1_position=25; button: shutter1_state="OPEN"; button: shutter1_state="STOP"; button: shutter1_state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
      'Closed | [0] >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
    ],
    card: [
      'Shutter | [80] | 80% >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
      'Shutter | [0] | Closed >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: shutter1_position=25; Open: shutter1_state="OPEN"; Stop: shutter1_state="STOP"; Close: shutter1_state="CLOSE"',
    ],
  },
  "Legrand shutter, created by the API": {
    like: "Legrand shutter",
    sheet: [
      '[100] | Open | Open the page | › >> slider: target_position=25; button: state="OPEN"; button: state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: target_position=25; button: state="OPEN"; button: state="CLOSE"',
    ],
    row: [
      'Open | [100] >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Closed | [0] >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
    card: [
      'Shutter | [100] | Open >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Shutter | [0] | Closed >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
    page: [
      'Shutter | Controls | Position | [100] | Open | Open | Close >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Close >> slider: target_position=25; Open: state="OPEN"; Close: state="CLOSE"',
    ],
  },
  "cover of the pool, created by the API": {
    like: "cover of the pool",
    tile: [
      '80 | % >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed | [0] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    page: [
      'Pool cover | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Pool cover | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
  },
  "metering plug, created by the API": { like: "metering plug" },
  "relay with a metering clamp, created by the API": {
    like: "relay whose clamp was bound by hand",
    sheet: [
      'On | Turn off | Electrical metering | Power | 850 | W | Voltage | 231 | V | Current | 3.7 | A | Power factor | 98.00 | Open the page | › >> Turn off: state="OFF"',
      'Off | Turn on | Electrical metering | Power | 0 | W | Voltage | 231 | V | Current | 0 | A | Power factor | 0.00 | Open the page | › >> Turn on: state="ON"',
    ],
    page: [
      'Plug or relay | Controls | On | Energy | Electrical metering | Power | 850 | W | Voltage | 231 | V | Current | 3.7 | A | Power factor | 98.00 >> On: state="OFF"',
      'Plug or relay | Controls | Off | Energy | Electrical metering | Power | 0 | W | Voltage | 231 | V | Current | 0 | A | Power factor | 0.00 >> Off: state="ON"',
    ],
  },
  "thermostat without a switch, created by the API": { zonePhone: "Room | 19.5° | , open details" },
  "gate on an ON/OFF relay, created by the API": {
    phone: ["Open | , open details", "Closed | , open details"],
  },
  "second panel of an inverter, created by the API": {
    tile: ["310 W – 9 A", "Standby"],
    phone: ["310 W – 9 A", "Standby"],
    row: ["310 W", "0 W"],
    card: "Solar Panel",
    page: [
      "Solar Panel | Solar panel | Power | 310 W | Energy | – | Voltage | – | Current | 9 A | Device temperature | 40.0 °C",
      "Solar Panel | Solar panel | Power | 0 W | Energy | – | Voltage | – | Current | 0 A | Device temperature | 10.0 °C",
    ],
  },
  "garden valve, created by the API": {
    like: "garden valve",
    page: [
      'Water valve | Controls | Open | 0.6 | m³/h | 90% | Duration | [10] | min | Water for 10 min >> Open: state="OFF"; Water for 31 min: state={"state":"ON","on_time":1860}',
      'Water valve | Controls | Closed | 90% | Duration | [10] | min | Water for 10 min >> Closed: state="ON"; Water for 31 min: state={"state":"ON","on_time":1860}',
    ],
    zone: [
      "Room | 1 | / | 1 | 0.6 | m³/h | Close all >> Close all: state=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water valve on a relay, created by the API": {
    tile: ['Open >> Turn off: power1="OFF"', 'Closed >> Turn on: power1="ON"'],
    phone: ['Open | , toggle >> tap: power1="OFF"', 'Closed | , toggle >> tap: power1="ON"'],
    row: [' >> Close: power1="OFF"', ' >> Open: power1="ON"'],
    card: ['Water valve >> Close: power1="OFF"', 'Water valve >> Open: power1="ON"'],
    page: [
      'Water valve | Controls | Open >> Open: power1="OFF"',
      'Water valve | Controls | Closed >> Closed: power1="ON"',
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "pump of the pool, created by the API": {
    tile: 'Off >> Turn on: power1="ON"',
    phone: 'Off | , toggle >> tap: power1="ON"',
    row: ' >> Turn on: power1="ON"',
    card: "Pool pump",
    page: 'Pool pump | Controls | Off >> Off: power1="ON"',
  },
  "pool heat pump, created by the API": {
    tile: [
      "26.0° | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "26.0° | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    sheet: [
      "26.0 °C | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "26.0 °C | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    phone: ["26.0° → 28.0° | , open details", "26.0° – off | , open details"],
    row: [
      "26.0° | SMART | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "26.0° | OFF | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
    card: "Pool heat pump",
    page: [
      "Pool heat pump | Controls | 26.0 °C | SMART | Target | 28.0 °C >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      "Pool heat pump | Controls | 26.0 °C | OFF | Target | 28.0 °C >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
    ],
  },
  "light bound before the order categories": {
    tile: ["On >> Turn off: on=false", "Off >> Turn on: on=true"],
    row: [" >> Turn off: on=false", " >> Turn on: on=true"],
    phone: ["On | , toggle >> tap: on=false", "Off | , toggle >> tap: on=true"],
    page: [
      "Light (On/Off) | Controls | On >> On: on=false",
      "Light (On/Off) | Controls | Off >> Off: on=true",
    ],
    card: ["Light (On/Off) >> Turn off: on=false", "Light (On/Off) >> Turn on: on=true"],
  },
  "shutter bound before the order categories": {
    page: [
      'Shutter | Controls | Position | [80] | 80% | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Shutter | Controls | Position | [0] | Closed | Open | Stop | Close >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    card: [
      'Shutter | [80] | 80% >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Shutter | [0] | Closed >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    row: [
      '80% | [80] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed | [0] >> slider: shutter_position=25; Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    sheet: [
      '[80] | 80% | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
      '[0] | Closed | Open the page | › >> slider: shutter_position=25; button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
    ],
    phone: ["80% | , open details", "Closed | , open details"],
    tile: [
      '80 | % >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      'Closed >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
    ],
    zone: [
      "Room | 80 | % >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
    zonePhone: ["Room | 80% | , open details", "Room | Closed | , open details"],
    zoneSheet: [
      "Room | 80% >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      "Room | Closed >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
    ],
  },
  "light on both channels of a relay": {
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    page: [
      'Light (On/Off) | Controls | On >> On: state_2="OFF" and state="OFF"',
      'Light (On/Off) | Controls | Off >> Off: state="ON" and state_2="ON"',
    ],
    card: [
      'Light (On/Off) >> Turn off: state_2="OFF" and state="OFF"',
      'Light (On/Off) >> Turn on: state="ON" and state_2="ON"',
    ],
    row: [
      ' >> Turn off: state_2="OFF" and state="OFF"',
      ' >> Turn on: state="ON" and state_2="ON"',
    ],
    phone: [
      'On | , toggle >> tap: state_2="OFF" and state="OFF"',
      'Off | , toggle >> tap: state="ON" and state_2="ON"',
    ],
    tile: [
      'On >> Turn off: state_2="OFF" and state="OFF"',
      'Off >> Turn on: state="ON" and state_2="ON"',
    ],
  },
  "light on a Tasmota channel, created by the API": {
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    page: [
      'Light (On/Off) | Controls | On >> On: power2="OFF" and power3="OFF" and power1="OFF"',
      'Light (On/Off) | Controls | Off >> Off: power1="ON" and power2="ON" and power3="ON"',
    ],
    card: [
      'Light (On/Off) >> Turn off: power2="OFF" and power3="OFF" and power1="OFF"',
      'Light (On/Off) >> Turn on: power1="ON" and power2="ON" and power3="ON"',
    ],
    row: [
      ' >> Turn off: power2="OFF" and power3="OFF" and power1="OFF"',
      ' >> Turn on: power1="ON" and power2="ON" and power3="ON"',
    ],
    phone: [
      'On | , toggle >> tap: power2="OFF" and power3="OFF" and power1="OFF"',
      'Off | , toggle >> tap: power1="ON" and power2="ON" and power3="ON"',
    ],
    tile: [
      'On >> Turn off: power2="OFF" and power3="OFF" and power1="OFF"',
      'Off >> Turn on: power1="ON" and power2="ON" and power3="ON"',
    ],
  },
  "bulb behind its plug, the plug in measures only": {
    tile: [
      "[127] | 50 | % >> slider: brightness=64; Turn off: state_2=false",
      "[127] | 50 | % >> slider: brightness=64; Turn on: state_2=true",
    ],
    phone: "50% | , open details",
    sheet: [
      "[127] | 50% | On | Open the page | › >> slider: brightness=64; On: state_2=false",
      "[127] | 50% | Off | Open the page | › >> slider: brightness=64; Off: state_2=true",
    ],
    row: [
      "[127] | 50% >> slider: brightness=64; Turn off: state_2=false",
      "[127] | 50% >> slider: brightness=64; Turn on: state_2=true",
    ],
    card: [
      "Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn off: state_2=false",
      "Light (Dimmable) | [127] | 50% >> slider: brightness=64; Turn on: state_2=true",
    ],
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [127] | 50% >> On: state_2=false; slider: brightness=64",
      "Light (Dimmable) | Controls | Off | Brightness | [127] | 50% >> Off: state_2=true; slider: brightness=64",
    ],
    zone: "Room | [127] | 50 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | [127] | 50% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "bulb behind its plug, created with the plug in measures only": { like: "dimmable light" },
  "light on two relays, the first in measures only": {
    tile: ["On >> Turn off: state_2=false", "Off >> Turn on: state_2=true"],
    phone: ['On | , toggle >> tap: state_2="OFF"', 'Off | , toggle >> tap: state_2="ON"'],
    row: [" >> Turn off: state_2=false", " >> Turn on: state_2=true"],
    card: ["Light (On/Off) >> Turn off: state_2=false", "Light (On/Off) >> Turn on: state_2=true"],
    page: [
      "Light (On/Off) | Controls | On >> On: state_2=false",
      "Light (On/Off) | Controls | Off >> Off: state_2=true",
    ],
    zone: [
      "Room | 1 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
    zonePhone: ["Room | 1/1 | , open details", "Room | 0/1 | , open details"],
    zoneSheet: [
      "Room | 1 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
    ],
  },
  "water valve on a relay, behind a plug in measures only": {
    tile: ["Open >> Turn off: state_2=false", "Closed >> Turn on: state_2=true"],
    phone: ['Open | , toggle >> tap: state_2="OFF"', 'Closed | , toggle >> tap: state_2="ON"'],
    row: [' >> Close: state_2="OFF"', ' >> Open: state_2="ON"'],
    card: ['Water valve >> Close: state_2="OFF"', 'Water valve >> Open: state_2="ON"'],
    page: [
      'Water valve | Controls | Open | Duration | [10] | min | Water for 10 min >> Open: state_2="OFF"; Water for 31 min: state_2={"state":"ON","on_time":1860}',
      'Water valve | Controls | Closed | Duration | [10] | min | Water for 10 min >> Closed: state_2="ON"; Water for 31 min: state_2={"state":"ON","on_time":1860}',
    ],
    zone: [
      "Room | 1 | / | 1 | Close all >> Close all: state_2=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
  "water heater on a relay, behind a plug in measures only": {
    tile: ["On | 60 | W >> Turn off: state_2=false", "Off | 0 | W >> Turn on: state_2=true"],
    phone: ['On | , toggle >> tap: state_2="OFF"', 'Off | , toggle >> tap: state_2="ON"'],
    row: ["60 W >> Turn off: state_2=false", "0 W >> Turn on: state_2=true"],
    card: ["Water Heater >> Turn off: state_2=false", "Water Heater >> Turn on: state_2=true"],
    page: [
      "Water Heater | Controls | On | Energy | Electrical metering | Power | 60 | W >> On: state_2=false",
      "Water Heater | Controls | Off | Energy | Electrical metering | Power | 0 | W >> Off: state_2=true",
    ],
    zone: [
      "Room | 1 | / | 1 | Close all >> Close all: state_2=false",
      "Room | 0 | / | 1 | Close all",
    ],
    zonePhone: "Room | , open details",
    zoneSheet: "Room",
  },
};
