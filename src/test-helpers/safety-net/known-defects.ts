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
    issue: "#1623",
    today:
      "A light bound without a category: the zone neither counts it nor drives it, and under another name than `state` the recipes and the intents do not find it. Its own screens do (spec 266).",
    expected: "Each surface finds the reading and the order, category or not.",
    surfaces: {
      "light on a relay without a category": {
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
      "A shutter bound without a category: the zone neither counts it nor drives it. Its own screens show and drive it (spec 266).",
    expected: "Its position is found by its alias, as its orders are, and the zone drives it.",
    surfaces: {
      "shutter bound before the order categories": {
        zone: "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
        zonePhone: "Room | , open details",
        zoneSheet:
          "Room | – >> Open all shutters: allShuttersOpen; Stop: allShuttersStop; Close all shutters: allShuttersClose",
      },
    },
    core: {
      "shutter bound before the order categories": {
        zoneOrders: [],
        zoneTotals: "",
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
      "The command is bound to the relay's `state`. An existing gate is not repaired by itself, it would start to move: its page says so and offers the repair (spec 267).",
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
          'Gate | This command does not move the gate | It changes a setting of the module instead. An administrator can repair it. | Controls | Open | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
          'Gate | This command does not move the gate | It changes a setting of the module instead. An administrator can repair it. | Controls | Closed | off | on | toggle | previous >> off: command="off"; on: command="on"; toggle: command="toggle"; previous: command="previous"',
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
    issue: "#1642",
    today: "A Zigbee module with two motors: nothing is bound.",
    expected: "The form offers its two motors.",
    uiPlans: { "shutter on a two-motor Zigbee module": { data: [], orders: [] } },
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
 * `POST /equipments` with `deviceIds` and nothing said of the channels: the plan
 * of the form, and what that plan leaves of a device it takes nothing from (spec
 * 267). Only the cases where something is left are listed.
 */
export const API_PLANS: Record<string, Bindings> = {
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

  "relay with a metering clamp": {
    data: [
      "current <- z2mClamp.current (current)",
      "energy <- z2mClamp.energy (energy)",
      "energy_flow <- z2mClamp.energy_flow (generic)",
      "energy_forward <- z2mClamp.energy_forward (energy)",
      "energy_reverse <- z2mClamp.energy_reverse (energy)",
      "power <- z2mClamp.power (power)",
      "power_factor <- z2mClamp.power_factor (generic)",
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mClamp.voltage (voltage)",
    ],
    orders: ["state <- z2mRelay.state (toggle_power)"],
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
      "state <- z2mRelay.state (on_off_state)",
      "voltage <- z2mClamp.voltage (voltage)",
    ],
    orders: ["state <- z2mRelay.state (toggle_power)"],
  },
};
