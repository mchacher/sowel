// ============================================================
// The equipment safety net: known defects, meant to change
//
// What Sowel does today and should not. A lot that fixes one of these updates
// its lines here, on purpose, and touches no other line of the net. No line is
// both here and in `surfaces.ts` or `core.ts`: the tests check it.
// ============================================================

import type { CoreTable } from "./core.js";
import type { SurfaceTable } from "./surfaces.js";
import type { Bindings } from "./view.js";

export interface KnownDefect {
  issue: `#${number}` | "not filed";
  today: string;
  expected: string;
  /** What the form plans for these devices. */
  uiPlans?: Record<string, Bindings>;
  /** What « New bindings available » proposes. */
  offered?: Record<string, Bindings>;
  surfaces?: Record<string, SurfaceTable>;
  core?: Record<string, CoreTable>;
}

export const KNOWN_DEFECTS: readonly KnownDefect[] = [
  {
    issue: "#1626",
    today:
      "A light on several modules or channels: every surface and the recipe helpers read and drive the first one only (the zone orders and the intents drive them all).",
    expected: "Each surface shows the light on when one module is, and drives them all.",
    surfaces: {
      "light on two modules": {
        tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
        phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
        row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
        card: ['Light (On/Off) >> Turn off: state="OFF"', 'Light (On/Off) >> Turn on: state="ON"'],
        page: [
          'Light (On/Off) | Controls | On >> On: state="OFF"',
          'Light (On/Off) | Controls | Off >> Off: state="ON"',
        ],
      },
      "light on two identical modules": {
        tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
        phone: ['On | , toggle >> tap: state="OFF"', 'Off | , toggle >> tap: state="ON"'],
        row: [' >> Turn off: state="OFF"', ' >> Turn on: state="ON"'],
        card: ['Light (On/Off) >> Turn off: state="OFF"', 'Light (On/Off) >> Turn on: state="ON"'],
        page: [
          'Light (On/Off) | Controls | On >> On: state="OFF"',
          'Light (On/Off) | Controls | Off >> Off: state="ON"',
        ],
      },
      "dimmable light on two modules": {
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
      "light on both channels of a relay": {
        tile: 'Off >> Turn on: state="ON"',
        phone: 'Off | , toggle >> tap: state="ON"',
        row: ' >> Turn on: state="ON"',
        card: 'Light (On/Off) >> Turn on: state="ON"',
        page: 'Light (On/Off) | Controls | Off >> Off: state="ON"',
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
      "light on a Tasmota channel, created by the API": {
        tile: "Off",
        phone: 'Off | , toggle >> tap: power1="ON"',
        row: ' >> Turn on: power1="ON"',
        card: 'Light (On/Off) >> Turn on: power1="ON"',
        page: 'Light (On/Off) | Controls | Off >> Off: power1="ON"',
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
      "light on two modules, created by the API": {
        tile: ['On >> Turn off: state="OFF"', 'Off >> Turn on: state="ON"'],
        phone: ['On | , toggle >> tap: power1="OFF"', 'Off | , toggle >> tap: power1="ON"'],
        row: [' >> Turn off: power1="OFF"', ' >> Turn on: power1="ON"'],
        card: [
          'Light (On/Off) >> Turn off: power1="OFF"',
          'Light (On/Off) >> Turn on: power1="ON"',
        ],
        page: [
          'Light (On/Off) | Controls | On >> On: power1="OFF"',
          'Light (On/Off) | Controls | Off >> Off: power1="ON"',
        ],
      },
    },
    core: {
      "light on two modules": {
        orders: ['state="OFF" -> z2mRelay.state="OFF"', 'state="ON" -> z2mRelay.state="ON"'],
        lightHelpers: [
          "isAnyLightOn -> true when on, false when off",
          'turnOnLights -> z2mRelay.state="ON"',
          'turnOffLights -> z2mRelay.state="OFF"',
          "setLightsBrightness(64) -> nothing",
        ],
      },
      "light on two identical modules": {
        orders: ['state="OFF" -> z2mRelay.state="OFF"', 'state="ON" -> z2mRelay.state="ON"'],
        lightHelpers: [
          "isAnyLightOn -> true when on, false when off",
          'turnOnLights -> z2mRelay.state="ON"',
          'turnOffLights -> z2mRelay.state="OFF"',
          "setLightsBrightness(64) -> nothing",
        ],
      },
      "dimmable light on two modules": {
        orders: [
          "brightness=64 -> z2mDimmer.brightness=64",
          'state="OFF" -> z2mDimmer.state="OFF"',
          'state="ON" -> z2mDimmer.state="ON"',
        ],
        zoneOrders: [
          'allLightsOn -> z2mDimmer.state="ON" and legrandDimmer.on="ON"',
          'allLightsOff -> z2mDimmer.state="OFF" and legrandDimmer.on="OFF"',
          "allLightsBrightness=64 -> z2mDimmer.brightness=64",
        ],
        lightHelpers: [
          "isAnyLightOn -> true when on, false when off",
          'turnOnLights -> z2mDimmer.state="ON"',
          'turnOffLights -> z2mDimmer.state="OFF"',
          "setLightsBrightness(64) -> z2mDimmer.brightness=64",
        ],
      },
      "light on both channels of a relay": {
        orders: ['state="ON" -> z2mTwoRelays.state_l1="ON"'],
        lightHelpers: [
          "isAnyLightOn -> false when on, false when off",
          'turnOnLights -> z2mTwoRelays.state_l1="ON"',
          'turnOffLights -> z2mTwoRelays.state_l1="OFF"',
          "setLightsBrightness(64) -> nothing",
        ],
      },
      "light on a Tasmota channel, created by the API": {
        orders: ['power1="ON" -> tasmotaFourRelays.power1="ON"'],
        lightHelpers: [
          "isAnyLightOn -> false when on, false when off",
          'turnOnLights -> tasmotaFourRelays.power1="ON"',
          'turnOffLights -> tasmotaFourRelays.power1="OFF"',
          "setLightsBrightness(64) -> nothing",
        ],
      },
      "light on two modules, created by the API": {
        orders: [
          'state="OFF" -> z2mRelay.state="OFF"',
          'power1="OFF" -> tasmotaRelay.power1="OFF"',
          'state="ON" -> z2mRelay.state="ON"',
          'power1="ON" -> tasmotaRelay.power1="ON"',
        ],
        lightHelpers: [
          "isAnyLightOn -> true when on, false when off",
          'turnOnLights -> tasmotaRelay.power1="ON"',
          'turnOffLights -> tasmotaRelay.power1="OFF"',
          "setLightsBrightness(64) -> nothing",
        ],
      },
    },
  },
  {
    issue: "#1623",
    today:
      "A meter that declares two powers shows its half-hour demand, 600 W, where the house draws 1500 W.",
    expected: "The reading bound as `power` comes first.",
    surfaces: {
      "main meter": {
        tile: ["– | Today | 600 | W", "– | Today | 200 | W"],
        phone: ["600 W", "200 W"],
        row: ["600 | W", "200 | W"],
        page: [
          "Energy Meter (main) | Energy | Electrical metering | Power | 600 | W",
          "Energy Meter (main) | Energy | Electrical metering | Power | 200 | W",
        ],
      },
    },
  },
  {
    issue: "#1623",
    today:
      "A light bound without a category: a phone tap always switches it on, the zone neither counts it nor drives it, and under another name than `state` it is always shown off.",
    expected: "Each surface finds the reading and the order, category or not.",
    surfaces: {
      "light on a relay without a category": {
        phone: ['On | , toggle >> tap: state="ON"', 'Off | , toggle >> tap: state="ON"'],
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
      "dimmable light bound before the order categories": {
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
      "light bound before the order categories": {
        card: "Light (On/Off) >> Turn on: on=true",
        page: "Light (On/Off) | Controls | Off >> Off: on=true",
        phone: "Off",
        row: " >> Turn on: on=true",
        tile: "Off >> Turn on: on=true",
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
      "light on a relay without a category, created by the API": {
        tile: "Off",
        phone: "Off",
        row: "",
        card: "Light (On/Off)",
        page: "Light (On/Off)",
        zone: "Room | 0 | / | 1 >> All lights on: allLightsOn; All lights off: allLightsOff",
        zonePhone: "Room | 0/1 | , open details",
        zoneSheet:
          "Room | 0 | / | 1 | lights | All lights on | All lights off >> All lights on: allLightsOn; All lights off: allLightsOff",
      },
    },
    core: {
      "light on a relay without a category": { zoneOrders: [], zoneTotals: "" },
      "dimmable light bound before the order categories": { zoneOrders: [], zoneTotals: "" },
      "light bound before the order categories": {
        orders: ["on=true -> relayBeforeCategories.on=true"],
        zoneOrders: [],
        intents: [],
        lightHelpers: [
          "isAnyLightOn -> false when on, false when off",
          "turnOnLights -> no order found",
          "turnOffLights -> no order found",
          "setLightsBrightness(64) -> nothing",
        ],
        zoneTotals: "",
      },
      "light on a relay without a category, created by the API": {
        zoneOrders: [],
        intents: [],
        lightHelpers: [
          "isAnyLightOn -> false when on, false when off",
          "turnOnLights -> no order found",
          "turnOffLights -> no order found",
          "setLightsBrightness(64) -> nothing",
        ],
        zoneTotals: "",
      },
    },
  },
  {
    issue: "#1623",
    today:
      "A shutter or a pool cover bound without a category shows no position and has no slider, though it is driven by its buttons. The zone neither counts the shutter nor drives it.",
    expected: "Its position is found by its alias, as its orders are, and the zone drives it.",
    surfaces: {
      "shutter bound before the order categories": {
        tile: '– >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        phone: ", open details",
        sheet:
          'Open the page | › >> button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
        row: ' >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        card: 'Shutter >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        page: 'Shutter | Controls | Open | Stop | Close >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        zone: "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
        zonePhone: "Room | , open details",
        zoneSheet:
          "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      },
      "pool cover bound before the order categories": {
        tile: '– >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        phone: ", open details",
        sheet:
          'Open the page | › >> button: shutter_state="OPEN"; button: shutter_state="STOP"; button: shutter_state="CLOSE"',
        row: ' >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
        page: 'Pool cover | Controls | Open | Stop | Close >> Open: shutter_state="OPEN"; Stop: shutter_state="STOP"; Close: shutter_state="CLOSE"',
      },
    },
    core: {
      "shutter bound before the order categories": {
        orders: [
          'shutter_state="CLOSE" -> coverBeforeCategories.shutter_state="CLOSE"',
          'shutter_state="OPEN" -> coverBeforeCategories.shutter_state="OPEN"',
          'shutter_state="STOP" -> coverBeforeCategories.shutter_state="STOP"',
        ],
        zoneOrders: [],
        zoneTotals: "",
      },
      "pool cover bound before the order categories": {
        orders: [
          'shutter_state="CLOSE" -> coverBeforeCategories.shutter_state="CLOSE"',
          'shutter_state="OPEN" -> coverBeforeCategories.shutter_state="OPEN"',
          'shutter_state="STOP" -> coverBeforeCategories.shutter_state="STOP"',
        ],
      },
    },
  },
  {
    issue: "#1623",
    today:
      "An equipment whose aliases are the device's own keys, as the API creates them: some surfaces find a reading or an order by its category, others show nothing.",
    expected: "Each surface finds it by its category, whatever its alias.",
    surfaces: {
      "air conditioner, created by the API": {
        tile: ["– >> Turn off: power=false", "– >> Turn on: power=true"],
        phone: ", open details",
        sheet: [
          '– | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (7) | Open the page | › >> Turn off: power=false; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
          '– | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (7) | Open the page | › >> Turn on: power=true; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
        ],
        row: [" >> Turn off: power=false", " >> Turn on: power=true"],
        card: ["Thermostat >> Turn off: power=false", "Thermostat >> Turn on: power=true"],
        page: [
          'Thermostat | Controls | – | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (7) >> Turn off: power=false; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
          'Thermostat | Controls | – | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (7) >> Turn on: power=true; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
        ],
        zone: [
          "Room | – >> Turn off: allThermostatsPowerOff",
          "Room | – >> Turn on: allThermostatsPowerOn",
        ],
        zonePhone: "Room | , open details",
        zoneSheet: [
          "Room | – | Turn off >> Turn off: allThermostatsPowerOff",
          "Room | – | Turn on >> Turn on: allThermostatsPowerOn",
        ],
      },
      "air conditioner beside its metering plug, created by the API": {
        tile: ["– >> Turn off: power=false", "– >> Turn on: power=true"],
        phone: ", open details",
        sheet: [
          '– | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (14) | Open the page | › >> Turn off: power=false; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
          '– | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (14) | Open the page | › >> Turn on: power=true; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
        ],
        row: [" >> Turn off: power=false", " >> Turn on: power=true"],
        card: ["Thermostat >> Turn off: power=false", "Thermostat >> Turn on: power=true"],
        page: [
          'Thermostat | Controls | – | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (14) | Energy | Electrical metering | Voltage | 230 | V | Current | 0.3 | A >> Turn off: power=false; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
          'Thermostat | Controls | – | °C | Outside | : | 5.0 °C | Mode | Auto | Dry | Cool | Heat | Fan | Other settings (14) | Energy | Electrical metering | Voltage | 230 | V | Current | 0 | A >> Turn on: power=true; Auto: operationMode="auto"; Dry: operationMode="dry"; Cool: operationMode="cool"; Heat: operationMode="heat"; Fan: operationMode="fan"; Left: airSwingLR="left"; Right: airSwingLR="right"; Mid: airSwingLR="mid"; Right-Mid: airSwingLR="rightMid"; Left-Mid: airSwingLR="leftMid"; Up: airSwingUD="up"; Down: airSwingUD="down"; Mid: airSwingUD="mid"; Up-Mid: airSwingUD="upMid"; Down-Mid: airSwingUD="downMid"; Turn on: child_lock=true; Auto: ecoMode="auto"; Powerful: ecoMode="powerful"; Quiet: ecoMode="quiet"; Auto: fanSpeed="auto"; Low: fanSpeed="low"; Low-Mid: fanSpeed="lowMid"; Mid: fanSpeed="mid"; High-Mid: fanSpeed="highMid"; High: fanSpeed="high"; Unavailable: nanoe="unavailable"; Off: nanoe="off"; On: nanoe="on"; Mode G: nanoe="modeG"; All: nanoe="all"; off: power_on_behavior="off"; on: power_on_behavior="on"; toggle: power_on_behavior="toggle"; previous: power_on_behavior="previous"; State: state=true; Target temperature: decrease: targetTemperature=20; Target temperature: increase: targetTemperature=21',
        ],
        zone: [
          "Room | – >> Turn off: allThermostatsPowerOff",
          "Room | – >> Turn on: allThermostatsPowerOn",
        ],
        zonePhone: "Room | , open details",
        zoneSheet: [
          "Room | – | Turn off >> Turn off: allThermostatsPowerOff",
          "Room | – | Turn on >> Turn on: allThermostatsPowerOn",
        ],
      },
      "thermostat without a switch, created by the API": {
        tile: "19.5°",
        phone: "19.5° | , open details",
        sheet: [
          '19.5 | °C | Other settings (5) | Open the page | › >> auto: mode="auto"; heat: mode="heat"; off: mode="off"; Temperature setpoint: decrease: temperature_setpoint=20; Temperature setpoint: increase: temperature_setpoint=21',
          '19.5 | °C | Other settings (5) | Open the page | › >> auto: mode="auto"; heat: mode="heat"; off: mode="off"; Temperature setpoint: decrease: temperature_setpoint=16; Temperature setpoint: increase: temperature_setpoint=17',
        ],
        row: "19.5°",
        card: "Thermostat | 19.5°",
        page: [
          'Thermostat | Controls | 19.5 | °C | Other settings (5) >> auto: mode="auto"; heat: mode="heat"; off: mode="off"; Temperature setpoint: decrease: temperature_setpoint=20; Temperature setpoint: increase: temperature_setpoint=21',
          'Thermostat | Controls | 19.5 | °C | Other settings (5) >> auto: mode="auto"; heat: mode="heat"; off: mode="off"; Temperature setpoint: decrease: temperature_setpoint=16; Temperature setpoint: increase: temperature_setpoint=17',
        ],
        zone: "Room | 19.5° >> Turn on: allThermostatsPowerOn",
        zoneSheet: "Room | 19.5 °C | Turn on >> Turn on: allThermostatsPowerOn",
      },
      "coop door, created by the API": {
        tile: '– >> Open: door="OPEN"; Stop: door="STOP"; Close: door="CLOSE"',
        phone: ", open details",
        sheet:
          'Open the page | › >> button: door="OPEN"; button: door="STOP"; button: door="CLOSE"',
        row: ' >> Open: door="OPEN"; Stop: door="STOP"; Close: door="CLOSE"',
        card: 'Door >> Open: door="OPEN"; Stop: door="STOP"; Close: door="CLOSE"',
        page: 'Door | Controls | Open | Stop | Close >> Open: door="OPEN"; Stop: door="STOP"; Close: door="CLOSE"',
      },
      "water valve on a relay, created by the API": { zone: "Room | 0 | / | 1 | Close all" },
      "pool heat pump, created by the API": {
        phone: ["– → 28.0° | , open details", "off | , open details"],
      },
    },
    core: {
      "air conditioner, created by the API": {
        orders: [
          "power=false -> panasonicAc.power=false",
          'operationMode="auto" -> panasonicAc.operationMode="auto"',
          'operationMode="dry" -> panasonicAc.operationMode="dry"',
          'operationMode="cool" -> panasonicAc.operationMode="cool"',
          'operationMode="heat" -> panasonicAc.operationMode="heat"',
          'operationMode="fan" -> panasonicAc.operationMode="fan"',
          'ecoMode="auto" -> panasonicAc.ecoMode="auto"',
          'ecoMode="powerful" -> panasonicAc.ecoMode="powerful"',
          'ecoMode="quiet" -> panasonicAc.ecoMode="quiet"',
          'airSwingLR="left" -> panasonicAc.airSwingLR="left"',
          'airSwingLR="right" -> panasonicAc.airSwingLR="right"',
          'airSwingLR="mid" -> panasonicAc.airSwingLR="mid"',
          'airSwingLR="rightMid" -> panasonicAc.airSwingLR="rightMid"',
          'airSwingLR="leftMid" -> panasonicAc.airSwingLR="leftMid"',
          'airSwingUD="up" -> panasonicAc.airSwingUD="up"',
          'airSwingUD="down" -> panasonicAc.airSwingUD="down"',
          'airSwingUD="mid" -> panasonicAc.airSwingUD="mid"',
          'airSwingUD="upMid" -> panasonicAc.airSwingUD="upMid"',
          'airSwingUD="downMid" -> panasonicAc.airSwingUD="downMid"',
          'nanoe="unavailable" -> panasonicAc.nanoe="unavailable"',
          'nanoe="off" -> panasonicAc.nanoe="off"',
          'nanoe="on" -> panasonicAc.nanoe="on"',
          'nanoe="modeG" -> panasonicAc.nanoe="modeG"',
          'nanoe="all" -> panasonicAc.nanoe="all"',
          'fanSpeed="auto" -> panasonicAc.fanSpeed="auto"',
          'fanSpeed="low" -> panasonicAc.fanSpeed="low"',
          'fanSpeed="lowMid" -> panasonicAc.fanSpeed="lowMid"',
          'fanSpeed="mid" -> panasonicAc.fanSpeed="mid"',
          'fanSpeed="highMid" -> panasonicAc.fanSpeed="highMid"',
          'fanSpeed="high" -> panasonicAc.fanSpeed="high"',
          "targetTemperature=20 -> panasonicAc.targetTemperature=20",
          "targetTemperature=21 -> panasonicAc.targetTemperature=21",
          "power=true -> panasonicAc.power=true",
        ],
      },
      "air conditioner beside its metering plug, created by the API": {
        orders: [
          "power=false -> panasonicAc.power=false",
          'operationMode="auto" -> panasonicAc.operationMode="auto"',
          'operationMode="dry" -> panasonicAc.operationMode="dry"',
          'operationMode="cool" -> panasonicAc.operationMode="cool"',
          'operationMode="heat" -> panasonicAc.operationMode="heat"',
          'operationMode="fan" -> panasonicAc.operationMode="fan"',
          'child_lock=true -> z2mPlug.child_lock="LOCK"',
          'ecoMode="auto" -> panasonicAc.ecoMode="auto"',
          'ecoMode="powerful" -> panasonicAc.ecoMode="powerful"',
          'ecoMode="quiet" -> panasonicAc.ecoMode="quiet"',
          'airSwingLR="left" -> panasonicAc.airSwingLR="left"',
          'airSwingLR="right" -> panasonicAc.airSwingLR="right"',
          'airSwingLR="mid" -> panasonicAc.airSwingLR="mid"',
          'airSwingLR="rightMid" -> panasonicAc.airSwingLR="rightMid"',
          'airSwingLR="leftMid" -> panasonicAc.airSwingLR="leftMid"',
          'airSwingUD="up" -> panasonicAc.airSwingUD="up"',
          'airSwingUD="down" -> panasonicAc.airSwingUD="down"',
          'airSwingUD="mid" -> panasonicAc.airSwingUD="mid"',
          'airSwingUD="upMid" -> panasonicAc.airSwingUD="upMid"',
          'airSwingUD="downMid" -> panasonicAc.airSwingUD="downMid"',
          'nanoe="unavailable" -> panasonicAc.nanoe="unavailable"',
          'nanoe="off" -> panasonicAc.nanoe="off"',
          'nanoe="on" -> panasonicAc.nanoe="on"',
          'nanoe="modeG" -> panasonicAc.nanoe="modeG"',
          'nanoe="all" -> panasonicAc.nanoe="all"',
          'fanSpeed="auto" -> panasonicAc.fanSpeed="auto"',
          'fanSpeed="low" -> panasonicAc.fanSpeed="low"',
          'fanSpeed="lowMid" -> panasonicAc.fanSpeed="lowMid"',
          'fanSpeed="mid" -> panasonicAc.fanSpeed="mid"',
          'fanSpeed="highMid" -> panasonicAc.fanSpeed="highMid"',
          'fanSpeed="high" -> panasonicAc.fanSpeed="high"',
          'power_on_behavior="off" -> z2mPlug.power_on_behavior="off"',
          'power_on_behavior="on" -> z2mPlug.power_on_behavior="on"',
          'power_on_behavior="toggle" -> z2mPlug.power_on_behavior="toggle"',
          'power_on_behavior="previous" -> z2mPlug.power_on_behavior="previous"',
          'state=true -> z2mPlug.state="ON"',
          "targetTemperature=20 -> panasonicAc.targetTemperature=20",
          "targetTemperature=21 -> panasonicAc.targetTemperature=21",
          "power=true -> panasonicAc.power=true",
        ],
      },
      "thermostat without a switch, created by the API": {
        orders: [
          'mode="auto" -> suplaThermostat.mode="auto"',
          'mode="heat" -> suplaThermostat.mode="heat"',
          'mode="off" -> suplaThermostat.mode="off"',
          "temperature_setpoint=20 -> suplaThermostat.temperature_setpoint=20",
          "temperature_setpoint=21 -> suplaThermostat.temperature_setpoint=21",
          "temperature_setpoint=16 -> suplaThermostat.temperature_setpoint=16",
          "temperature_setpoint=17 -> suplaThermostat.temperature_setpoint=17",
        ],
      },
      "coop door, created by the API": {
        orders: [
          'door="OPEN" -> loraDoor.door="OPEN"',
          'door="STOP" -> loraDoor.door="STOP"',
          'door="CLOSE" -> loraDoor.door="CLOSE"',
        ],
        zoneTotals: "doorsTotal 1",
      },
      "water valve on a relay, created by the API": { zoneTotals: "waterValvesTotal 1" },
    },
  },
  {
    issue: "#1624",
    today:
      "A gate created by the API on a Zigbee relay: its command is bound to `power_on_behavior`, so operating the gate writes a setting of the relay and the gate never moves.",
    expected:
      "The command is bound to the relay's `state`. An existing gate needs a repair, not only new ones.",
    surfaces: {
      "gate on an ON/OFF relay, created by the API": {
        tile: [
          'Open | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
          'Closed | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
        ],
        sheet: [
          'Open | off | on | toggle | previous | Open the page | › >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
          'Closed | off | on | toggle | previous | Open the page | › >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
        ],
        row: ["Open >> Command: command=null", "Closed >> Command: command=null"],
        card: ["Gate | Open >> Command: command=null", "Gate | Closed >> Command: command=null"],
        page: [
          'Gate | Controls | Open | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
          'Gate | Controls | Closed | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
        ],
      },
    },
    core: {
      "gate on an ON/OFF relay, created by the API": {
        orders: [
          'command="off" -> z2mRelay.power_on_behavior="off"',
          'command="on" -> z2mRelay.power_on_behavior="on"',
          'command="toggle" -> z2mRelay.power_on_behavior="toggle"',
          'command="previous" -> z2mRelay.power_on_behavior="previous"',
          'command=null -> z2mRelay.power_on_behavior="off"',
        ],
        intents: [],
      },
    },
  },
  {
    issue: "#1624",
    today:
      "A dimmer with two channels loses its brightness: the plan names it `brightness_l2`, which nothing reads.",
    expected: "The brightness of the chosen channel is bound as `brightness`.",
    uiPlans: {
      "dimmable light on a two-channel dimmer": {
        data: [
          "brightness_l1 <- z2mTwoDimmers.brightness_l1 (generic)",
          "brightness_l2 <- z2mTwoDimmers.brightness_l2 (generic)",
          "state <- z2mTwoDimmers.state_l2 (on_off_state)",
        ],
        orders: [
          "brightness_l1 <- z2mTwoDimmers.brightness_l1 (no category)",
          "brightness_l2 <- z2mTwoDimmers.brightness_l2 (no category)",
          "state <- z2mTwoDimmers.state_l2 (toggle_power)",
        ],
      },
    },
  },
  {
    issue: "#1624",
    today:
      "« New bindings available » offers the other channel of the device, which belongs to another light or another panel.",
    expected: "Only points of the channel the equipment owns, or of no channel.",
    offered: {
      "dimmable light on a two-channel dimmer": {
        data: ["state_2 <- z2mTwoDimmers.state_l1 (on_off_state)"],
        orders: ["state_2 <- z2mTwoDimmers.state_l1 (toggle_power)"],
      },
      "second panel of an inverter": {
        data: [
          "ch1_current <- apsystemsInverter.ch1_current (current)",
          "ch1_energy <- apsystemsInverter.ch1_energy (energy)",
          "ch1_power <- apsystemsInverter.ch1_power (power)",
          "ch1_voltage <- apsystemsInverter.ch1_voltage (voltage)",
        ],
        orders: [],
      },
    },
  },
  {
    issue: "#1642",
    today:
      "A valve or a heater on a Tasmota relay gets its reading and no order: it cannot be commanded.",
    expected: "The order is bound as `state`.",
    uiPlans: {
      "heater on a Tasmota relay": {
        data: ["state <- tasmotaRelay.power1 (on_off_state)"],
        orders: [],
      },
      "water valve on a relay": {
        data: ["state <- tasmotaRelay.power1 (on_off_state)"],
        orders: [],
      },
    },
  },
  {
    issue: "#1642",
    today: "A Zigbee module with two motors: nothing is bound.",
    expected: "The form offers its two motors.",
    uiPlans: { "shutter on a two-motor Zigbee module": { data: [], orders: [] } },
  },
  {
    issue: "#1642",
    today:
      "An ESPHome relay sends its state without a category: it is bound under the device's own name, so every surface shows it off and can only switch it on.",
    expected: "The reading beside the order is bound as `state`.",
    uiPlans: {
      "ESPHome relay": {
        data: ["rele_pompa <- esphomeSwitch.rele_pompa (generic)"],
        orders: ["state <- esphomeSwitch.rele_pompa (toggle_power)"],
      },
    },
  },
  {
    issue: "#1642",
    today: "A relay and a metering clamp chosen together: the clamp is dropped without a word.",
    expected: "The clamp's power is bound.",
    uiPlans: {
      "relay with a metering clamp": {
        data: ["state <- z2mRelay.state (on_off_state)"],
        orders: ["state <- z2mRelay.state (toggle_power)"],
      },
    },
  },
  {
    issue: "#1642",
    today:
      "The dashboard tile and the phone sheet of a pool heat pump show no water temperature; its page and its row do.",
    expected: "They all show it.",
    surfaces: {
      "pool heat pump": {
        tile: "– | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
        sheet:
          "– | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      },
      "pool heat pump, created by the API": {
        tile: "– | Target | 28.0° >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
        sheet:
          "– | Target | 28.0 °C | Open the page | › >> Lower the setpoint: setpoint=27.5; Raise the setpoint: setpoint=28",
      },
    },
  },
  {
    issue: "#1642",
    today:
      "The zone tile of the lights takes every dimmer for a 0 to 254 one: a light at 40 % reads 16 %, and a quarter of the slider sends 64 to a lamp that counts in percent.",
    expected: "Each lamp's own scale, as its own surfaces do.",
    surfaces: {
      "dimmable Legrand light": {
        zone: "Room | [40] | 16 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        zoneSheet: [
          "Room | 1 | / | 1 | lights | [40] | 16% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
          "Room | 0 | / | 1 | lights | [40] | 16% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        ],
      },
      "dimmable ESPHome light": {
        zone: "Room | [50] | 20 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        zoneSheet: [
          "Room | 1 | / | 1 | lights | [50] | 20% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
          "Room | 0 | / | 1 | lights | [50] | 20% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        ],
      },
      "dimmable ESPHome light, created by the API": {
        zone: "Room | [50] | 20 | % >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        zoneSheet: [
          "Room | 1 | / | 1 | lights | [50] | 20% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
          "Room | 0 | / | 1 | lights | [50] | 20% | All lights on | All lights off >> slider: allLightsBrightness=64; All lights on: allLightsOn; All lights off: allLightsOff",
        ],
      },
    },
  },
  {
    issue: "#1642",
    today:
      "A zone offers « Turn on » to thermostats that have no switch, and sends STOP to a shutter that has none.",
    expected: "A zone offers and sends what its equipments accept.",
    surfaces: {
      "thermostat without a switch": {
        zone: [
          "Room | 19.5° | Target | 21.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
          "Room | 19.5° | Target | 17.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
        ],
        zoneSheet: [
          "Room | 19.5 °C | Target | 21.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21; Turn on: allThermostatsPowerOn",
          "Room | 19.5 °C | Target | 17.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17; Turn on: allThermostatsPowerOn",
        ],
      },
      "thermostat without a switch, beside a plug": {
        zone: [
          "Room | 19.5° | Target | 21.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21",
          "Room | 19.5° | Target | 17.0° >> Turn on: allThermostatsPowerOn; Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17",
        ],
        zoneSheet: [
          "Room | 19.5 °C | Target | 21.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=20.5; Raise the setpoint: allThermostatsSetpoint=21; Turn on: allThermostatsPowerOn",
          "Room | 19.5 °C | Target | 17.0 °C | Turn on >> Lower the setpoint: allThermostatsSetpoint=16.5; Raise the setpoint: allThermostatsSetpoint=17; Turn on: allThermostatsPowerOn",
        ],
      },
      "radiator valve": {
        zone: "Room | – >> Turn on: allThermostatsPowerOn",
        zoneSheet: "Room | – | Turn on >> Turn on: allThermostatsPowerOn",
      },
    },
    core: {
      "Legrand shutter": {
        zoneOrders: [
          'allShuttersOpen -> legrandShutter.state="OPEN"',
          'allShuttersStop -> legrandShutter.state="STOP"',
          'allShuttersClose -> legrandShutter.state="CLOSE"',
        ],
      },
      "Legrand shutter, created by the API": {
        zoneOrders: [
          'allShuttersOpen -> legrandShutter.state="OPEN"',
          'allShuttersStop -> legrandShutter.state="STOP"',
          'allShuttersClose -> legrandShutter.state="CLOSE"',
        ],
      },
    },
  },
  {
    issue: "#1642",
    today: "A shutter bound to two motors counts as two shutters in its zone.",
    expected: "It counts as one.",
    core: {
      "shutter on the second motor of a Tasmota, created by the API": {
        zoneTotals: [
          "shuttersOpen 2, shuttersTotal 2, averageShutterPosition 55",
          "shuttersTotal 2",
        ],
      },
    },
  },
  {
    issue: "#1642",
    today:
      "The phone's card of a sensor that never reported is empty; every other surface shows a dash.",
    expected: "The dash, as on the computer's tile (#1631).",
    surfaces: {
      "smoke detector that never reported": { phone: ", open details" },
      "leak detector that never reported": { phone: ", open details" },
      "opening sensor that never reported": { phone: ", open details" },
      "motion sensor that never reported": { phone: ", open details" },
    },
  },
  {
    issue: "#1641",
    today:
      "The zone's Sensors tile shows a dash while a smoke or leak detector is in alert. Only its sheet tells it.",
    expected: "The tile tells the alert.",
    surfaces: {
      "smoke detector": {
        zone: "Room | Room, | – | , open details",
        zonePhone: "Room | , open details",
      },
      "leak detector": {
        zone: "Room | Room, | – | , open details",
        zonePhone: "Room | , open details",
      },
    },
  },
  {
    issue: "#1642",
    today: "The zone page's row of a television that is on and names no source shows nothing.",
    expected: "On, as on every other surface.",
    surfaces: { "television that only switches": { row: ["", "Off"] } },
  },
];

/**
 * #1624: `POST /equipments` with `deviceIds` ignores the plan of the form. It
 * binds every channel and every setting of a device under the device's own
 * keys, and drops a second reading of the same name without a word (the second
 * module of a light, the second contact of a gate, the power of the plug beside
 * an air conditioner). Expected: the plan of the form, whose case then leaves
 * this list. A case that is not listed gets the plan of the form already.
 */
export const API_PLANS: Record<string, Bindings> = {
  "light on a relay": {
    data: [
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "smart bulb beside its metering plug": {
    data: [
      "brightness <- z2mColorBulb.brightness (light_brightness)",
      "color_temp <- z2mColorBulb.color_temp (light_color_temp)",
      "energy <- z2mPlugAlwaysOn.energy (energy)",
      "power <- z2mPlugAlwaysOn.power (power)",
      "state <- z2mColorBulb.state (on_off_state)",
      "x <- z2mColorBulb.x (generic)",
      "y <- z2mColorBulb.y (generic)",
    ],
    orders: [
      "brightness <- z2mColorBulb.brightness (set_brightness)",
      "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
      "effect <- z2mColorBulb.effect (no category)",
      "state <- z2mColorBulb.state (toggle_power)",
      "x <- z2mColorBulb.x (no category)",
      "y <- z2mColorBulb.y (no category)",
    ],
  },
  "smart bulb behind its metering plug, the plug first": {
    data: [
      "brightness <- z2mColorBulb.brightness (light_brightness)",
      "color_temp <- z2mColorBulb.color_temp (light_color_temp)",
      "energy <- z2mPlugAlwaysOn.energy (energy)",
      "power <- z2mPlugAlwaysOn.power (power)",
      "state <- z2mPlugAlwaysOn.state (on_off_state)",
      "x <- z2mColorBulb.x (generic)",
      "y <- z2mColorBulb.y (generic)",
    ],
    orders: [
      "brightness <- z2mColorBulb.brightness (set_brightness)",
      "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
      "effect <- z2mColorBulb.effect (no category)",
      "state <- z2mPlugAlwaysOn.state (toggle_power)",
      "x <- z2mColorBulb.x (no category)",
      "y <- z2mColorBulb.y (no category)",
    ],
  },
  "light on a relay beside a metering plug": {
    data: [
      "energy <- z2mPlugAlwaysOn.energy (energy)",
      "power <- z2mPlugAlwaysOn.power (power)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "light on a relay beside a metering plug, the plug first": {
    data: [
      "energy <- z2mPlugAlwaysOn.energy (energy)",
      "power <- z2mPlugAlwaysOn.power (power)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mPlugAlwaysOn.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mPlugAlwaysOn.state (toggle_power)",
    ],
  },
  "light on the second channel of a relay": {
    data: [
      "state_l1 <- z2mTwoRelays.state_l1 (on_off_state)",
      "state_l2 <- z2mTwoRelays.state_l2 (on_off_state)",
    ],
    orders: [
      "state_l1 <- z2mTwoRelays.state_l1 (toggle_power)",
      "state_l2 <- z2mTwoRelays.state_l2 (toggle_power)",
    ],
  },
  "light on a Tasmota channel": {
    data: [
      "power1 <- tasmotaFourRelays.power1 (on_off_state)",
      "power2 <- tasmotaFourRelays.power2 (on_off_state)",
      "power3 <- tasmotaFourRelays.power3 (on_off_state)",
    ],
    orders: [
      "power1 <- tasmotaFourRelays.power1 (toggle_power)",
      "power2 <- tasmotaFourRelays.power2 (toggle_power)",
      "power3 <- tasmotaFourRelays.power3 (toggle_power)",
    ],
  },
  "light on a LoRa relay": {
    data: ["R1 <- loraRelay.R1 (on_off_state)"],
    orders: ["R1 <- loraRelay.R1 (toggle_power)"],
  },
  "light on a relay without a category": {
    data: ["R1 <- loraRelayBeforeCategories.R1 (generic)"],
    orders: ["R1 <- loraRelayBeforeCategories.R1 (no category)"],
  },
  "light on a Legrand switch": {
    data: ["on <- legrandSwitch.on (on_off_state)"],
    orders: ["on <- legrandSwitch.on (toggle_power)"],
  },
  "dimmable Legrand light": {
    data: [
      "brightness <- legrandDimmer.brightness (light_brightness)",
      "on <- legrandDimmer.on (on_off_state)",
    ],
    orders: [
      "brightness <- legrandDimmer.brightness (set_brightness)",
      "on <- legrandDimmer.on (toggle_power)",
    ],
  },
  "dimmable ESPHome light": {
    data: [
      "luce_studio <- esphomeLight.luce_studio (on_off_state)",
      "luce_studio_brightness <- esphomeLight.luce_studio_brightness (light_brightness)",
    ],
    orders: [
      "luce_studio <- esphomeLight.luce_studio (toggle_power)",
      "luce_studio_brightness <- esphomeLight.luce_studio_brightness (set_brightness)",
    ],
  },
  "colour light": {
    data: [
      "brightness <- z2mColorBulb.brightness (light_brightness)",
      "color_temp <- z2mColorBulb.color_temp (light_color_temp)",
      "state <- z2mColorBulb.state (on_off_state)",
      "x <- z2mColorBulb.x (generic)",
      "y <- z2mColorBulb.y (generic)",
    ],
    orders: [
      "brightness <- z2mColorBulb.brightness (set_brightness)",
      "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
      "effect <- z2mColorBulb.effect (no category)",
      "state <- z2mColorBulb.state (toggle_power)",
      "x <- z2mColorBulb.x (no category)",
      "y <- z2mColorBulb.y (no category)",
    ],
  },
  "light on two modules": {
    data: [
      "power1 <- tasmotaRelay.power1 (on_off_state)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power1 <- tasmotaRelay.power1 (toggle_power)",
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "light on two identical modules": {
    data: [
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "dimmable light on two modules": {
    data: [
      "brightness <- z2mDimmer.brightness (light_brightness)",
      "on <- legrandDimmer.on (on_off_state)",
      "state <- z2mDimmer.state (on_off_state)",
    ],
    orders: [
      "brightness <- z2mDimmer.brightness (set_brightness)",
      "on <- legrandDimmer.on (toggle_power)",
      "state <- z2mDimmer.state (toggle_power)",
    ],
  },
  "dimmable light on a two-channel dimmer": {
    data: [
      "brightness_l1 <- z2mTwoDimmers.brightness_l1 (generic)",
      "brightness_l2 <- z2mTwoDimmers.brightness_l2 (generic)",
      "state_l1 <- z2mTwoDimmers.state_l1 (on_off_state)",
      "state_l2 <- z2mTwoDimmers.state_l2 (on_off_state)",
    ],
    orders: [
      "brightness_l1 <- z2mTwoDimmers.brightness_l1 (no category)",
      "brightness_l2 <- z2mTwoDimmers.brightness_l2 (no category)",
      "state_l1 <- z2mTwoDimmers.state_l1 (toggle_power)",
      "state_l2 <- z2mTwoDimmers.state_l2 (toggle_power)",
    ],
  },
  "bay shutter": {
    data: [
      "position <- z2mShutter.position (shutter_position)",
      "state <- z2mShutter.state (generic)",
    ],
    orders: [
      "position <- z2mShutter.position (set_shutter_position)",
      "state <- z2mShutter.state (shutter_move)",
    ],
  },
  "shutter on Tasmota": {
    data: ["shutter_position <- tasmotaShutter.shutter_position (shutter_position)"],
    orders: [
      "shutter_position <- tasmotaShutter.shutter_position (set_shutter_position)",
      "shutter_state <- tasmotaShutter.shutter_state (shutter_move)",
    ],
  },
  "shutter on the second motor of a Tasmota": {
    data: [
      "shutter1_position <- tasmotaTwoShutters.shutter1_position (shutter_position)",
      "shutter2_position <- tasmotaTwoShutters.shutter2_position (shutter_position)",
    ],
    orders: [
      "shutter1_position <- tasmotaTwoShutters.shutter1_position (set_shutter_position)",
      "shutter1_state <- tasmotaTwoShutters.shutter1_state (shutter_move)",
      "shutter2_position <- tasmotaTwoShutters.shutter2_position (set_shutter_position)",
      "shutter2_state <- tasmotaTwoShutters.shutter2_state (shutter_move)",
    ],
  },
  "Legrand shutter": {
    data: ["current_position <- legrandShutter.current_position (shutter_position)"],
    orders: [
      "state <- legrandShutter.state (shutter_move)",
      "target_position <- legrandShutter.target_position (set_shutter_position)",
    ],
  },
  "shutter on a two-motor Zigbee module": {
    data: [
      "position_left <- z2mTwoShutters.position_left (generic)",
      "position_right <- z2mTwoShutters.position_right (generic)",
      "state_left <- z2mTwoShutters.state_left (generic)",
      "state_right <- z2mTwoShutters.state_right (generic)",
    ],
    orders: [
      "position_left <- z2mTwoShutters.position_left (no category)",
      "position_right <- z2mTwoShutters.position_right (no category)",
      "state_left <- z2mTwoShutters.state_left (no category)",
      "state_right <- z2mTwoShutters.state_right (no category)",
    ],
  },
  "terrace awning": {
    data: ["shutter_position <- somfyShutter.shutter_position (shutter_position)"],
    orders: [
      "shutter_position <- somfyShutter.shutter_position (set_shutter_position)",
      "shutter_state <- somfyShutter.shutter_state (shutter_move)",
    ],
  },
  "coop door": {
    data: ["door <- loraDoor.door (generic)"],
    orders: ["door <- loraDoor.door (shutter_move)"],
  },
  "cover of the pool": {
    data: ["shutter_position <- tasmotaShutter.shutter_position (shutter_position)"],
    orders: [
      "shutter_position <- tasmotaShutter.shutter_position (set_shutter_position, stored as pool_cover_position)",
      "shutter_state <- tasmotaShutter.shutter_state (shutter_move, stored as pool_cover_move)",
    ],
  },
  "metering plug": {
    data: [
      "child_lock <- z2mPlug.child_lock (generic)",
      "current <- z2mPlug.current (current)",
      "energy <- z2mPlug.energy (energy)",
      "energy_total <- z2mPlug.energy_total (generic)",
      "power <- z2mPlug.power (power)",
      "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
      "state <- z2mPlug.state (on_off_state)",
      "voltage <- z2mPlug.voltage (voltage)",
    ],
    orders: [
      "child_lock <- z2mPlug.child_lock (no category)",
      "power_on_behavior <- z2mPlug.power_on_behavior (no category)",
      "state <- z2mPlug.state (toggle_power)",
    ],
  },
  "first channel of a Tasmota": {
    data: [
      "power1 <- tasmotaFourRelays.power1 (on_off_state)",
      "power2 <- tasmotaFourRelays.power2 (on_off_state)",
      "power3 <- tasmotaFourRelays.power3 (on_off_state)",
    ],
    orders: [
      "power1 <- tasmotaFourRelays.power1 (toggle_power)",
      "power2 <- tasmotaFourRelays.power2 (toggle_power)",
      "power3 <- tasmotaFourRelays.power3 (toggle_power)",
    ],
  },
  "relay with a metering clamp": {
    data: [
      "current <- z2mClamp.current (current)",
      "energy <- z2mClamp.energy (energy)",
      "energy_flow <- z2mClamp.energy_flow (generic)",
      "energy_forward <- z2mClamp.energy_forward (energy)",
      "energy_reverse <- z2mClamp.energy_reverse (energy)",
      "power <- z2mClamp.power (power)",
      "power_factor <- z2mClamp.power_factor (generic)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mClamp.voltage (voltage)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "Smart Life plug": {
    data: [
      "current <- smartLifePlug.current (current)",
      "energy <- smartLifePlug.energy (energy)",
      "power <- smartLifePlug.power (power)",
      "switch_1 <- smartLifePlug.switch_1 (on_off_state)",
      "voltage <- smartLifePlug.voltage (voltage)",
    ],
    orders: ["switch_1 <- smartLifePlug.switch_1 (toggle_power)"],
  },
  "ESPHome relay": {
    data: ["rele_pompa <- esphomeSwitch.rele_pompa (generic)"],
    orders: ["rele_pompa <- esphomeSwitch.rele_pompa (toggle_power)"],
  },
  "opening sensor": {
    data: [
      "battery <- z2mContact.battery (battery)",
      "battery_low <- z2mContact.battery_low (generic)",
      "contact <- z2mContact.contact (contact_door)",
      "voltage <- z2mContact.voltage (voltage)",
    ],
    orders: [],
  },
  "air conditioner": {
    data: [
      "airSwingLR <- panasonicAc.airSwingLR (generic)",
      "airSwingUD <- panasonicAc.airSwingUD (generic)",
      "ecoMode <- panasonicAc.ecoMode (generic)",
      "fanSpeed <- panasonicAc.fanSpeed (generic)",
      "insideTemperature <- panasonicAc.insideTemperature (temperature)",
      "nanoe <- panasonicAc.nanoe (generic)",
      "operationMode <- panasonicAc.operationMode (generic)",
      "outsideTemperature <- panasonicAc.outsideTemperature (temperature_outdoor)",
      "power <- panasonicAc.power (on_off_state)",
      "targetTemperature <- panasonicAc.targetTemperature (setpoint)",
    ],
    orders: [
      "airSwingLR <- panasonicAc.airSwingLR (no category)",
      "airSwingUD <- panasonicAc.airSwingUD (no category)",
      "ecoMode <- panasonicAc.ecoMode (no category)",
      "fanSpeed <- panasonicAc.fanSpeed (no category)",
      "nanoe <- panasonicAc.nanoe (no category)",
      "operationMode <- panasonicAc.operationMode (no category)",
      "power <- panasonicAc.power (toggle_power)",
      "targetTemperature <- panasonicAc.targetTemperature (set_setpoint)",
    ],
  },
  "pellet stove": {
    data: [
      "ecoMode <- mczStove.ecoMode (generic)",
      "ignitionCount <- mczStove.ignitionCount (generic)",
      "insideTemperature <- mczStove.insideTemperature (temperature)",
      "pelletSensor <- mczStove.pelletSensor (generic)",
      "power <- mczStove.power (on_off_state)",
      "profile <- mczStove.profile (generic)",
      "sparkPlug <- mczStove.sparkPlug (generic)",
      "stoveState <- mczStove.stoveState (generic)",
      "targetTemperature <- mczStove.targetTemperature (setpoint)",
    ],
    orders: [
      "ecoMode <- mczStove.ecoMode (no category)",
      "power <- mczStove.power (toggle_power)",
      "profile <- mczStove.profile (no category)",
      "resetAlarm <- mczStove.resetAlarm (no category)",
      "targetTemperature <- mczStove.targetTemperature (set_setpoint)",
    ],
  },
  "thermostat without a switch": {
    data: [
      "action <- suplaThermostat.action (generic)",
      "humidity <- suplaThermostat.humidity (humidity)",
      "is_on <- suplaThermostat.is_on (generic)",
      "mode <- suplaThermostat.mode (generic)",
      "temperature <- suplaThermostat.temperature (temperature)",
      "temperature_setpoint <- suplaThermostat.temperature_setpoint (setpoint)",
    ],
    orders: [
      "mode <- suplaThermostat.mode (no category)",
      "temperature_setpoint <- suplaThermostat.temperature_setpoint (set_setpoint)",
    ],
  },
  "Tuya thermostat": {
    data: [
      "child_lock <- ledluxThermostat.child_lock (generic)",
      "switch <- ledluxThermostat.switch (on_off_state)",
      "temp_current <- ledluxThermostat.temp_current (temperature)",
      "temp_set <- ledluxThermostat.temp_set (setpoint)",
    ],
    orders: [
      "child_lock <- ledluxThermostat.child_lock (generic)",
      "switch <- ledluxThermostat.switch (toggle_power)",
      "temp_set <- ledluxThermostat.temp_set (set_setpoint)",
    ],
  },
  "air conditioner beside its metering plug": {
    data: [
      "airSwingLR <- panasonicAc.airSwingLR (generic)",
      "airSwingUD <- panasonicAc.airSwingUD (generic)",
      "child_lock <- z2mPlug.child_lock (generic)",
      "current <- z2mPlug.current (current)",
      "ecoMode <- panasonicAc.ecoMode (generic)",
      "energy <- z2mPlug.energy (energy)",
      "energy_total <- z2mPlug.energy_total (generic)",
      "fanSpeed <- panasonicAc.fanSpeed (generic)",
      "insideTemperature <- panasonicAc.insideTemperature (temperature)",
      "nanoe <- panasonicAc.nanoe (generic)",
      "operationMode <- panasonicAc.operationMode (generic)",
      "outsideTemperature <- panasonicAc.outsideTemperature (temperature_outdoor)",
      "power <- panasonicAc.power (on_off_state)",
      "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
      "targetTemperature <- panasonicAc.targetTemperature (setpoint)",
      "voltage <- z2mPlug.voltage (voltage)",
    ],
    orders: [
      "airSwingLR <- panasonicAc.airSwingLR (no category)",
      "airSwingUD <- panasonicAc.airSwingUD (no category)",
      "child_lock <- z2mPlug.child_lock (no category)",
      "ecoMode <- panasonicAc.ecoMode (no category)",
      "fanSpeed <- panasonicAc.fanSpeed (no category)",
      "nanoe <- panasonicAc.nanoe (no category)",
      "operationMode <- panasonicAc.operationMode (no category)",
      "power <- panasonicAc.power (toggle_power)",
      "power_on_behavior <- z2mPlug.power_on_behavior (no category)",
      "state <- z2mPlug.state (toggle_power, hidden)",
      "targetTemperature <- panasonicAc.targetTemperature (set_setpoint)",
    ],
  },
  "thermostat without a switch, beside a plug": {
    data: [
      "action <- suplaThermostat.action (generic)",
      "child_lock <- z2mPlug.child_lock (generic)",
      "current <- z2mPlug.current (current)",
      "energy <- z2mPlug.energy (energy)",
      "energy_total <- z2mPlug.energy_total (generic)",
      "humidity <- suplaThermostat.humidity (humidity)",
      "is_on <- suplaThermostat.is_on (generic)",
      "mode <- suplaThermostat.mode (generic)",
      "power <- z2mPlug.power (power)",
      "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
      "temperature <- suplaThermostat.temperature (temperature)",
      "temperature_setpoint <- suplaThermostat.temperature_setpoint (setpoint)",
      "voltage <- z2mPlug.voltage (voltage)",
    ],
    orders: [
      "child_lock <- z2mPlug.child_lock (no category)",
      "mode <- suplaThermostat.mode (no category)",
      "power_on_behavior <- z2mPlug.power_on_behavior (no category)",
      "state <- z2mPlug.state (toggle_power, hidden)",
      "temperature_setpoint <- suplaThermostat.temperature_setpoint (set_setpoint)",
    ],
  },
  "radiator valve": {
    data: [
      "battery <- z2mRadiatorValve.battery (battery)",
      "local_temperature <- z2mRadiatorValve.local_temperature (generic)",
      "occupied_heating_setpoint <- z2mRadiatorValve.occupied_heating_setpoint (generic)",
      "system_mode <- z2mRadiatorValve.system_mode (generic)",
    ],
    orders: [
      "occupied_heating_setpoint <- z2mRadiatorValve.occupied_heating_setpoint (no category)",
      "system_mode <- z2mRadiatorValve.system_mode (no category)",
    ],
  },
  "heater on a relay": {
    data: [
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "heater on a Tasmota relay": {
    data: ["power1 <- tasmotaRelay.power1 (on_off_state)"],
    orders: ["power1 <- tasmotaRelay.power1 (toggle_power)"],
  },
  "water heater": {
    data: [
      "current <- z2mClamp.current (current)",
      "energy <- z2mClamp.energy (energy)",
      "energy_flow <- z2mClamp.energy_flow (generic)",
      "energy_forward <- z2mClamp.energy_forward (energy)",
      "energy_reverse <- z2mClamp.energy_reverse (energy)",
      "power <- z2mClamp.power (power)",
      "power_factor <- z2mClamp.power_factor (generic)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mClamp.voltage (voltage)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "water heater on a metering plug": {
    data: [
      "child_lock <- z2mPlug.child_lock (generic)",
      "current <- z2mPlug.current (current)",
      "energy <- z2mPlug.energy (energy)",
      "energy_total <- z2mPlug.energy_total (generic)",
      "power <- z2mPlug.power (power)",
      "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
      "state <- z2mPlug.state (on_off_state)",
      "voltage <- z2mPlug.voltage (voltage)",
    ],
    orders: [
      "child_lock <- z2mPlug.child_lock (no category)",
      "power_on_behavior <- z2mPlug.power_on_behavior (no category)",
      "state <- z2mPlug.state (toggle_power)",
    ],
  },
  "weather station": {
    data: [
      "battery <- netatmoOutdoor.battery (battery)",
      "gust_angle <- netatmoWind.gust_angle (wind)",
      "gust_strength <- netatmoWind.gust_strength (wind)",
      "humidity <- netatmoOutdoor.humidity (humidity_outdoor)",
      "temperature <- netatmoOutdoor.temperature (temperature_outdoor)",
      "wind_angle <- netatmoWind.wind_angle (wind)",
      "wind_strength <- netatmoWind.wind_strength (wind)",
    ],
    orders: [],
  },
  "weather station with its indoor module": {
    data: [
      "battery <- netatmoIndoor.battery (battery)",
      "co2 <- netatmoIndoor.co2 (co2)",
      "humidity <- netatmoIndoor.humidity (humidity)",
      "temperature <- netatmoIndoor.temperature (temperature)",
    ],
    orders: [],
  },
  "weather forecast": {
    data: [
      "irradiance_120h <- openMeteo.irradiance_120h (generic)",
      "irradiance_history <- openMeteo.irradiance_history (generic)",
      "j1_condition <- openMeteo.j1_condition (weather_condition)",
      "j1_confidence <- openMeteo.j1_confidence (generic)",
      "j1_rain_prob <- openMeteo.j1_rain_prob (rain)",
      "j1_temp_max <- openMeteo.j1_temp_max (temperature_outdoor)",
      "j1_temp_max_spread <- openMeteo.j1_temp_max_spread (temperature_outdoor)",
      "j1_temp_min <- openMeteo.j1_temp_min (temperature_outdoor)",
      "j1_wind_gusts <- openMeteo.j1_wind_gusts (wind)",
      "j2_condition <- openMeteo.j2_condition (weather_condition)",
      "j2_confidence <- openMeteo.j2_confidence (generic)",
      "j2_rain_prob <- openMeteo.j2_rain_prob (rain)",
      "j2_temp_max <- openMeteo.j2_temp_max (temperature_outdoor)",
      "j2_temp_max_spread <- openMeteo.j2_temp_max_spread (temperature_outdoor)",
      "j2_temp_min <- openMeteo.j2_temp_min (temperature_outdoor)",
      "j2_wind_gusts <- openMeteo.j2_wind_gusts (wind)",
      "j3_condition <- openMeteo.j3_condition (weather_condition)",
      "j3_confidence <- openMeteo.j3_confidence (generic)",
      "j3_rain_prob <- openMeteo.j3_rain_prob (rain)",
      "j3_temp_max <- openMeteo.j3_temp_max (temperature_outdoor)",
      "j3_temp_max_spread <- openMeteo.j3_temp_max_spread (temperature_outdoor)",
      "j3_temp_min <- openMeteo.j3_temp_min (temperature_outdoor)",
      "j3_wind_gusts <- openMeteo.j3_wind_gusts (wind)",
      "j4_condition <- openMeteo.j4_condition (weather_condition)",
      "j4_confidence <- openMeteo.j4_confidence (generic)",
      "j4_rain_prob <- openMeteo.j4_rain_prob (rain)",
      "j4_temp_max <- openMeteo.j4_temp_max (temperature_outdoor)",
      "j4_temp_max_spread <- openMeteo.j4_temp_max_spread (temperature_outdoor)",
      "j4_temp_min <- openMeteo.j4_temp_min (temperature_outdoor)",
      "j4_wind_gusts <- openMeteo.j4_wind_gusts (wind)",
      "j5_condition <- openMeteo.j5_condition (weather_condition)",
      "j5_confidence <- openMeteo.j5_confidence (generic)",
      "j5_rain_prob <- openMeteo.j5_rain_prob (rain)",
      "j5_temp_max <- openMeteo.j5_temp_max (temperature_outdoor)",
      "j5_temp_max_spread <- openMeteo.j5_temp_max_spread (temperature_outdoor)",
      "j5_temp_min <- openMeteo.j5_temp_min (temperature_outdoor)",
      "j5_wind_gusts <- openMeteo.j5_wind_gusts (wind)",
      "model_used <- openMeteo.model_used (generic)",
    ],
    orders: [],
  },
  "gate with a reed switch": {
    data: ["R1 <- loraGate.R1 (generic)", "RS1 <- loraGate.RS1 (generic)"],
    orders: ["command <- loraGate.R1 (gate_trigger)"],
  },
  "gate on an ON/OFF relay": {
    data: [
      "battery <- z2mContact.battery (battery)",
      "battery_low <- z2mContact.battery_low (generic)",
      "contact <- z2mContact.contact (contact_door)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mContact.voltage (voltage)",
    ],
    orders: [
      "command <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "gate with two contacts": {
    data: [
      "battery <- z2mContact.battery (battery)",
      "battery_low <- z2mContact.battery_low (generic)",
      "contact <- z2mContact.contact (contact_door)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mContact.voltage (voltage)",
    ],
    orders: [
      "command <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "meter of the workshop": {
    data: [
      "current <- shellyMeter.current (current)",
      "energy <- shellyMeter.energy (energy)",
      "energy_forward <- shellyMeter.energy_forward (energy)",
      "energy_reverse <- shellyMeter.energy_reverse (energy)",
      "power <- shellyMeter.power (power)",
      "voltage <- shellyMeter.voltage (voltage)",
    ],
    orders: [],
  },
  "submeter on a clamp": {
    data: [
      "current <- z2mClamp.current (current)",
      "energy <- z2mClamp.energy (energy)",
      "energy_flow <- z2mClamp.energy_flow (generic)",
      "energy_forward <- z2mClamp.energy_forward (energy)",
      "energy_reverse <- z2mClamp.energy_reverse (energy)",
      "power <- z2mClamp.power (power)",
      "power_factor <- z2mClamp.power_factor (generic)",
      "voltage <- z2mClamp.voltage (voltage)",
    ],
    orders: [],
  },
  "production meter": {
    data: [
      "current <- shellyMeter.current (current)",
      "energy <- shellyMeter.energy (energy)",
      "energy_forward <- shellyMeter.energy_forward (energy)",
      "energy_reverse <- shellyMeter.energy_reverse (energy)",
      "power <- shellyMeter.power (power)",
      "voltage <- shellyMeter.voltage (voltage)",
    ],
    orders: [],
  },
  "roof panel": {
    data: [
      "ac_voltage <- enphaseInverter.ac_voltage (voltage)",
      "dc_current <- enphaseInverter.dc_current (current)",
      "dc_voltage <- enphaseInverter.dc_voltage (voltage)",
      "energy <- enphaseInverter.energy (energy)",
      "energy_today <- enphaseInverter.energy_today (generic)",
      "energy_total <- enphaseInverter.energy_total (generic)",
      "last_report <- enphaseInverter.last_report (generic)",
      "max_power <- enphaseInverter.max_power (generic)",
      "power <- enphaseInverter.power (power)",
      "serial <- enphaseInverter.serial (generic)",
      "temperature <- enphaseInverter.temperature (temperature_device)",
    ],
    orders: [],
  },
  "second panel of an inverter": {
    data: [
      "ac_voltage <- apsystemsInverter.ac_voltage (voltage)",
      "ch1_current <- apsystemsInverter.ch1_current (current)",
      "ch1_energy <- apsystemsInverter.ch1_energy (energy)",
      "ch1_power <- apsystemsInverter.ch1_power (power)",
      "ch1_voltage <- apsystemsInverter.ch1_voltage (voltage)",
      "ch2_current <- apsystemsInverter.ch2_current (current)",
      "ch2_energy <- apsystemsInverter.ch2_energy (energy)",
      "ch2_power <- apsystemsInverter.ch2_power (power)",
      "ch2_voltage <- apsystemsInverter.ch2_voltage (voltage)",
      "energy <- apsystemsInverter.energy (energy)",
      "frequency <- apsystemsInverter.frequency (generic)",
      "inverter_temp <- apsystemsInverter.inverter_temp (temperature_device)",
      "power <- apsystemsInverter.power (power)",
      "serial <- apsystemsInverter.serial (generic)",
      "signal <- apsystemsInverter.signal (rssi)",
    ],
    orders: [],
  },
  "garden valve": {
    data: [
      "auto_close_when_water_shortage <- z2mValve.auto_close_when_water_shortage (generic)",
      "battery <- z2mValve.battery (battery)",
      "current_device_status <- z2mValve.current_device_status (generic)",
      "flow <- z2mValve.flow (generic)",
      "irrigation_capacity <- z2mValve.irrigation_capacity (generic)",
      "irrigation_duration <- z2mValve.irrigation_duration (generic)",
      "irrigation_interval <- z2mValve.irrigation_interval (generic)",
      "state <- z2mValve.state (on_off_state)",
      "total_number <- z2mValve.total_number (generic)",
    ],
    orders: [
      "auto_close_when_water_shortage <- z2mValve.auto_close_when_water_shortage (no category)",
      "irrigation_capacity <- z2mValve.irrigation_capacity (no category)",
      "irrigation_duration <- z2mValve.irrigation_duration (no category)",
      "irrigation_interval <- z2mValve.irrigation_interval (no category)",
      "state <- z2mValve.state (toggle_power)",
      "total_number <- z2mValve.total_number (no category)",
    ],
  },
  "water valve on a relay": {
    data: ["power1 <- tasmotaRelay.power1 (on_off_state)"],
    orders: ["power1 <- tasmotaRelay.power1 (toggle_power)"],
  },
  "pump of the pool": {
    data: [
      "power1 <- tasmotaFourRelays.power1 (on_off_state)",
      "power2 <- tasmotaFourRelays.power2 (on_off_state)",
      "power3 <- tasmotaFourRelays.power3 (on_off_state)",
    ],
    orders: [
      "power1 <- tasmotaFourRelays.power1 (toggle_power)",
      "power2 <- tasmotaFourRelays.power2 (toggle_power)",
      "power3 <- tasmotaFourRelays.power3 (toggle_power)",
    ],
  },
  "pool pump on a Zigbee relay": {
    data: [
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
      "state <- z2mRelay.state (on_off_state)",
    ],
    orders: [
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
      "state <- z2mRelay.state (toggle_power)",
    ],
  },
  "pool heat pump": {
    data: [
      "mode <- poolHeatPump.mode (appliance_state)",
      "outdoor_temperature <- poolHeatPump.outdoor_temperature (temperature_outdoor)",
      "power1 <- tasmotaFourRelays.power1 (on_off_state)",
      "power2 <- tasmotaFourRelays.power2 (on_off_state)",
      "power3 <- tasmotaFourRelays.power3 (on_off_state)",
      "setpoint <- poolHeatPump.setpoint (pool_temperature_setpoint)",
      "water_temperature <- poolHeatPump.water_temperature (pool_water_temperature)",
    ],
    orders: [
      "power1 <- tasmotaFourRelays.power1 (toggle_power)",
      "power2 <- tasmotaFourRelays.power2 (toggle_power)",
      "power3 <- tasmotaFourRelays.power3 (toggle_power)",
      "setpoint <- poolHeatPump.setpoint (set_pool_temperature_setpoint)",
    ],
  },
  "front camera": {
    data: [
      "detection <- netatmoCamera.detection (camera_detection)",
      "light_mode <- netatmoCamera.light_mode (camera_light_mode)",
      "monitoring <- netatmoCamera.monitoring (camera_monitoring)",
      "snapshot_url <- netatmoCamera.snapshot_url (camera_snapshot_url)",
      "stream_url <- netatmoCamera.stream_url (camera_stream_url)",
    ],
    orders: [
      "light_mode <- netatmoCamera.light_mode (set_camera_light_mode)",
      "monitoring <- netatmoCamera.monitoring (set_camera_monitoring)",
    ],
  },
  "ventilation with one speed": {
    data: [
      "low <- z2mRelay.state (on_off_state)",
      "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
    ],
    orders: [
      "low <- z2mRelay.state (toggle_power)",
      "power_on_behavior <- z2mRelay.power_on_behavior (no category)",
    ],
  },
  "rack power supply": {
    data: [
      "alarm <- upsEaton.alarm (generic)",
      "battery_charge <- upsEaton.battery_charge (battery)",
      "battery_runtime <- upsEaton.battery_runtime (battery_runtime)",
      "battery_temperature <- upsEaton.battery_temperature (temperature_device)",
      "battery_voltage <- upsEaton.battery_voltage (voltage)",
      "calibrating <- upsEaton.calibrating (generic)",
      "charging <- upsEaton.charging (generic)",
      "discharging <- upsEaton.discharging (generic)",
      "input_frequency <- upsEaton.input_frequency (generic)",
      "input_voltage <- upsEaton.input_voltage (voltage)",
      "load <- upsEaton.load (ups_load)",
      "output_voltage <- upsEaton.output_voltage (voltage)",
      "real_power <- upsEaton.real_power (generic)",
      "replace_battery <- upsEaton.replace_battery (generic)",
      "serial <- upsEaton.serial (generic)",
      "status <- upsEaton.status (ups_status)",
      "status_flags <- upsEaton.status_flags (generic)",
      "ups_temperature <- upsEaton.ups_temperature (temperature_device)",
    ],
    orders: [],
  },
  "garage charger": {
    data: [
      "alarm <- depowCharger.alarm (generic)",
      "charge_current <- depowCharger.currentSetpoint (ev_charge_current)",
      "charger_temperature <- depowCharger.temperature (temperature_device)",
      "current <- depowCharger.current (current)",
      "energy <- depowCharger.energy (energy)",
      "lastSessionEnergy <- depowCharger.lastSessionEnergy (generic)",
      "maxCurrent <- depowCharger.maxCurrent (generic)",
      "plugInAction <- depowCharger.plugInAction (generic)",
      "power <- depowCharger.power (power)",
      "sessionDuration <- depowCharger.sessionDuration (generic)",
      "session_energy <- depowCharger.sessionEnergy (ev_session_energy)",
      "state <- depowCharger.charge (appliance_state)",
      "status <- depowCharger.status (generic)",
      "vehicle <- depowCharger.vehicle (ev_vehicle_state)",
      "voltage <- depowCharger.voltage (voltage)",
    ],
    orders: [
      "charge_current <- depowCharger.current (set_ev_charge_current)",
      "plugInAction <- depowCharger.plugInAction (no category)",
      "state <- depowCharger.charge (toggle_power)",
    ],
  },
};
