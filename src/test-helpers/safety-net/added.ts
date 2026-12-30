// ============================================================
// The equipment safety net: what the complete contracts add (specs 271, 272)
//
// `cases.ts` keeps each equipment as existing installations have it. An
// equipment created today from the same devices also has these readings, and an
// existing one is offered them on its page, never given them.
// ============================================================

import type { NetCase, NetEquipment } from "./cases.js";
import type { CoreTable } from "./core.js";
import type { Shown, Surface } from "./surfaces.js";
import type { Bindings } from "./view.js";

export const ADDED: Readonly<Record<string, readonly string[]>> = {
  "colour light": ["color_temp <- z2mColorBulb.color_temp (light_color_temp)"],
  "smart bulb beside its metering plug": [
    "color_temp <- z2mColorBulb.color_temp (light_color_temp)",
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "smart bulb behind its metering plug, the plug first": [
    "color_temp <- z2mColorBulb.color_temp (light_color_temp)",
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "light on a relay beside a metering plug": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "light on a relay beside a metering plug, the plug first": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "two bulbs behind their metering plug, the plug first": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "two bulbs beside their metering plug": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "dimmable light on three modules, the one that measures first": [
    "energy <- z2mMeteringDimmer.energy (energy)",
    "power <- z2mMeteringDimmer.power (power)",
  ],
  "dimmable light on three modules, the one that measures last": [
    "energy <- z2mMeteringDimmer.energy (energy)",
    "power <- z2mMeteringDimmer.power (power)",
  ],
  "bulb that measures, beside its metering plug": [
    "energy <- z2mMeteringDimmer.energy (energy)",
    "energy_2 <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mMeteringDimmer.power (power)",
    "power_2 <- z2mPlugAlwaysOn.power (power)",
  ],
  "bulb that measures, behind its metering plug, the plug first": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "energy_2 <- z2mMeteringDimmer.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
    "power_2 <- z2mMeteringDimmer.power (power)",
  ],
  "thermostat without a switch": ["humidity <- suplaThermostat.humidity (humidity)"],
  "air conditioner beside its metering plug": [
    "current <- z2mPlug.current (current)",
    "energy <- z2mPlug.energy (energy)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
  "thermostat without a switch, beside a plug": [
    "current <- z2mPlug.current (current)",
    "energy <- z2mPlug.energy (energy)",
    "humidity <- suplaThermostat.humidity (humidity)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
  "radiator valve": ["battery <- z2mRadiatorValve.battery (battery)"],
  "weather station with its indoor module": ["co2 <- netatmoIndoor.co2 (co2)"],
  "meter of the workshop": [
    "current <- shellyMeter.current (current)",
    "voltage <- shellyMeter.voltage (voltage)",
  ],
  "submeter on a clamp": [
    "current <- z2mClamp.current (current)",
    "energy_flow <- z2mClamp.energy_flow (generic)",
    "power_factor <- z2mClamp.power_factor (generic)",
    "voltage <- z2mClamp.voltage (voltage)",
  ],
  "production meter": [
    "current <- shellyMeter.current (current)",
    "voltage <- shellyMeter.voltage (voltage)",
  ],
  "television beside its metering plug": [
    "current <- z2mPlug.current (current)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
  "dishwasher on a metering plug": [
    "current <- z2mPlug.current (current)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
  "washing machine beside its metering plug": [
    "current <- z2mPlug.current (current)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
};

/** Offered under another name, or to an equipment the form does not create. */
export const ADDED_TO_OFFER: Readonly<Record<string, readonly string[]>> = {
  "bulb that measures, behind its metering plug, the plug first": [
    "energy <- z2mMeteringDimmer.energy (energy)",
    "energy_2 <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mMeteringDimmer.power (power)",
    "power_2 <- z2mPlugAlwaysOn.power (power)",
  ],
  "submeter on a clamp and a plug": [
    "child_lock <- z2mPlug.child_lock (generic)",
    "energy_total <- z2mPlug.energy_total (generic)",
    "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
    "current <- z2mPlug.current (current)",
    "voltage <- z2mPlug.voltage (voltage)",
  ],
  "bulb behind its plug, the plug in measures only": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "bulb behind its plug, created with the plug in measures only": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
  "water valve on a relay, behind a plug in measures only": [
    "energy <- z2mPlugAlwaysOn.energy (energy)",
    "power <- z2mPlugAlwaysOn.power (power)",
  ],
};

/**
 * What the complete equipment shows where the existing one shows something else.
 * Its controls send the same: they are read from the existing one's line.
 */
export const ADDED_SHOWN: Readonly<Record<string, Partial<Record<Surface, Shown>>>> = {
  "smart bulb beside its metering plug": {
    page: [
      "Light (Color) | Controls | On | Brightness | [254] | 100% | Energy | Electrical metering | Power | 60 | W",
      "Light (Color) | Controls | Off | Brightness | [254] | 100% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "smart bulb behind its metering plug, the plug first": {
    page: [
      "Light (Color) | Controls | On | Brightness | [254] | 100% | Energy | Electrical metering | Power | 60 | W",
      "Light (Color) | Controls | On | Brightness | [254] | 100% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "light on a relay beside a metering plug": {
    page: [
      "Light (On/Off) | Controls | On | Energy | Electrical metering | Power | 60 | W",
      "Light (On/Off) | Controls | Off | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "light on a relay beside a metering plug, the plug first": {
    page: [
      "Light (On/Off) | Controls | On | Energy | Electrical metering | Power | 60 | W",
      "Light (On/Off) | Controls | On | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "two bulbs behind their metering plug, the plug first": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [127] | 50% | Energy | Electrical metering | Power | 60 | W",
      "Light (Dimmable) | Controls | On | Brightness | [127] | 50% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "two bulbs beside their metering plug": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [127] | 50% | Energy | Electrical metering | Power | 60 | W",
      "Light (Dimmable) | Controls | Off | Brightness | [127] | 50% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "dimmable light on three modules, the one that measures first": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [200] | 79% | Energy | Electrical metering | Power | 40 | W",
      "Light (Dimmable) | Controls | Off | Brightness | [200] | 79% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "dimmable light on three modules, the one that measures last": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [127] | 50% | Energy | Electrical metering | Power | 40 | W",
      "Light (Dimmable) | Controls | Off | Brightness | [127] | 50% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "bulb that measures, beside its metering plug": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [200] | 79% | Energy | Electrical metering | Power | 40 | W",
      "Light (Dimmable) | Controls | Off | Brightness | [200] | 79% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "bulb that measures, behind its metering plug, the plug first": {
    page: [
      "Light (Dimmable) | Controls | On | Brightness | [200] | 79% | Energy | Electrical metering | Power | 60 | W",
      "Light (Dimmable) | Controls | On | Brightness | [200] | 79% | Energy | Electrical metering | Power | 0 | W",
    ],
  },
  "thermostat without a switch": {
    sheet: [
      "19.5 | °C | Target | Target | 21.0\u00a0°C | Other settings (4) | Open the page | ›",
      "19.5 | °C | Target | Target | 17.0\u00a0°C | Other settings (4) | Open the page | ›",
    ],
    page: [
      "Thermostat | Controls | 19.5 | °C | Target | Target | 21.0\u00a0°C | Other settings (4)",
      "Thermostat | Controls | 19.5 | °C | Target | Target | 17.0\u00a0°C | Other settings (4)",
    ],
  },
  "air conditioner beside its metering plug": {
    sheet: [
      "20.0 | °C | Outside | : | 5.0\u00a0°C | Target | Target | 21.0\u00a0°C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (12) | Open the page | ›",
      "18.0 | °C | Outside | : | 5.0\u00a0°C | Target | Target | 21.0\u00a0°C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (12) | Open the page | ›",
    ],
    page: [
      "Thermostat | Controls | 20.0 | °C | Outside | : | 5.0\u00a0°C | Target | Target | 21.0\u00a0°C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (12) | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A",
      "Thermostat | Controls | 18.0 | °C | Outside | : | 5.0\u00a0°C | Target | Target | 21.0\u00a0°C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (12) | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A",
    ],
  },
  "thermostat without a switch, beside a plug": {
    sheet: [
      "19.5 | °C | Target | Target | 21.0\u00a0°C | Other settings (11) | Open the page | ›",
      "19.5 | °C | Target | Target | 17.0\u00a0°C | Other settings (11) | Open the page | ›",
    ],
    page: [
      "Thermostat | Controls | 19.5 | °C | Target | Target | 21.0\u00a0°C | Other settings (11) | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A",
      "Thermostat | Controls | 19.5 | °C | Target | Target | 17.0\u00a0°C | Other settings (11) | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A",
    ],
  },
  "radiator valve": {
    sheet: "– | °C | Other settings (4) | Open the page | ›",
    page: "Thermostat | Controls | – | °C | Other settings (4)",
  },
  "weather station with its indoor module": {
    sheet: [
      "netatmoOutdoor | 70% | Temperature | 12.4 | °C | Humidity | 71 | % | netatmoIndoor | 55% | Temperature | 20.7 | °C | Humidity | 45 | % | CO₂ | 600 | ppm | Open the page | ›",
      "netatmoOutdoor | 70% | Temperature | 3 | °C | Humidity | 90 | % | netatmoIndoor | 55% | Temperature | 17.2 | °C | Humidity | 52 | % | CO₂ | 420 | ppm | Open the page | ›",
    ],
    card: [
      "Weather Station | 600\u00a0ppm | 45% | 71% | 20.7° | 12.4°",
      "Weather Station | 420\u00a0ppm | 52% | 90% | 17.2° | 3.0°",
    ],
    page: [
      "Weather Station | netatmoIndoor | 55% | 20.7 | °C | Temperature | CO₂ | 600 | ppm | Humidity | 45 | % | netatmoOutdoor | 70% | 12.4 | °C | Temperature | Humidity | 71 | %",
      "Weather Station | netatmoIndoor | 55% | 17.2 | °C | Temperature | CO₂ | 420 | ppm | Humidity | 52 | % | netatmoOutdoor | 70% | 3 | °C | Temperature | Humidity | 90 | %",
    ],
  },
  "meter of the workshop": {
    page: [
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 640 | W | Voltage | 232 | V | Current | 2.8 | A",
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 0 | W | Voltage | 232 | V | Current | 0 | A",
    ],
    sheet: [
      "Electrical metering | Power | 640 | W | Voltage | 232 | V | Current | 2.8 | A | Open the page | ›",
      "Electrical metering | Power | 0 | W | Voltage | 232 | V | Current | 0 | A | Open the page | ›",
    ],
  },
  "submeter on a clamp": {
    page: [
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 850 | W | Voltage | 231 | V | Current | 3.7 | A | Power factor | 98.00 | Other readings | Energy flow | consuming",
      "Energy Meter (sub-meter) | Energy | Electrical metering | Power | 0 | W | Voltage | 231 | V | Current | 0 | A | Power factor | 0.00 | Other readings | Energy flow | consuming",
    ],
    sheet: [
      "Electrical metering | Power | 850 | W | Voltage | 231 | V | Current | 3.7 | A | Power factor | 98.00 | Other readings | Energy flow | consuming | Open the page | ›",
      "Electrical metering | Power | 0 | W | Voltage | 231 | V | Current | 0 | A | Power factor | 0.00 | Other readings | Energy flow | consuming | Open the page | ›",
    ],
  },
  "production meter": {
    page: [
      "Energy Meter (production) | Energy | Electrical metering | Power | 640 | W | Voltage | 232 | V | Current | 2.8 | A",
      "Energy Meter (production) | Energy | Electrical metering | Power | 0 | W | Voltage | 232 | V | Current | 0 | A",
    ],
    sheet: [
      "Electrical metering | Power | 640 | W | Voltage | 232 | V | Current | 2.8 | A | Open the page | ›",
      "Electrical metering | Power | 0 | W | Voltage | 232 | V | Current | 0 | A | Open the page | ›",
    ],
  },
  "television beside its metering plug": {
    page: [
      "Media Player | Controls | HDMI1 | Movie | Source | [HDMI1] | Volume | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A",
      "Media Player | Controls | Off | Source | [Choose a source] | Volume | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A",
    ],
  },
  "dishwasher on a metering plug": {
    page: [
      "Appliance | Status | On | Power | 60\u00a0W | Other data | Child lock | No | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A",
      "Appliance | Status | Off | Other data | Child lock | No | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A",
    ],
  },
  "washing machine beside its metering plug": {
    page: [
      "Washing machine | Status | Running | Wash | Progress | 40% | Time remaining | 52\u00a0min | Power | 60\u00a0W | Other data | Child lock | No | Energy | Electrical metering | Power | 60 | W | Voltage | 230 | V | Current | 0.3 | A",
      "Washing machine | Status | Off | Other data | Child lock | No | Energy | Electrical metering | Power | 0 | W | Voltage | 230 | V | Current | 0 | A",
    ],
  },
};

/** What the core counts of it: the consumption, and what the room measures. */
export const ADDED_CORE: Readonly<Record<string, CoreTable>> = {
  "smart bulb beside its metering plug": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "smart bulb behind its metering plug, the plug first": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then unmanaged 0 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "light on a relay beside a metering plug": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "light on a relay beside a metering plug, the plug first": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then unmanaged 0 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "two bulbs behind their metering plug, the plug first": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then unmanaged 0 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "two bulbs beside their metering plug": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "dimmable light on three modules, the one that measures first": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 40", "lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 40 W, no energy derived",
  },
  "dimmable light on three modules, the one that measures last": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 40", "lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 40 W, no energy derived",
  },
  "bulb that measures, beside its metering plug": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 40", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then idle 123 W",
    energy: "in the breakdown at 40 W, no energy derived",
  },
  "bulb that measures, behind its metering plug, the plug first": {
    zoneTotals: ["lightsOn 1, lightsTotal 1, powerTotal 60", "lightsOn 1, lightsTotal 1"],
    arbiter: "unmanaged 0 W, then unmanaged 0 W",
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "thermostat without a switch": {
    zoneTotals: "temperature 19.5, humidity 50",
  },
  "air conditioner beside its metering plug": {
    energy: "in the breakdown at 60 W, no energy derived",
  },
  "thermostat without a switch, beside a plug": {
    zoneTotals: ["temperature 19.5, humidity 50, powerTotal 60", "temperature 19.5, humidity 50"],
    energy: "in the breakdown at 60 W, no energy derived",
  },
};

export function withAdded(bindings: Bindings, added: readonly string[] = []): Bindings {
  return { data: [...new Set([...bindings.data, ...added])].sort(), orders: bindings.orders };
}

const COMPLETE = ", complete";

/** The same equipments as created today: what the added readings change on a screen or a total. */
export const completed = (cases: readonly NetCase[]): NetEquipment[] =>
  cases
    .filter(({ name }) => ADDED[name])
    .map(({ name, type, bindings, derived }) => ({
      name: name + COMPLETE,
      type,
      bindings: withAdded(bindings, ADDED[name]),
      ...(derived && { derived }),
    }));

/** The equipment a complete one behaves like, unless its own lines say otherwise. */
export const incompleteName = (name: string): string | undefined =>
  name.endsWith(COMPLETE) ? name.slice(0, -COMPLETE.length) : undefined;
