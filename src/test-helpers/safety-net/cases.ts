// ============================================================
// The equipment safety net: the equipments
//
// A binding is `alias <- device.key (category)`: see `view.ts`.
// ============================================================

import type { EquipmentType } from "../../shared/types.js";
import { completed } from "./added.js";
import type { NetDeviceName } from "./devices.js";
import type { Bindings } from "./view.js";

export interface NetEquipment {
  name: string;
  type: EquipmentType;
  /** How it stands in the database. Never rewrite it: such installations exist. */
  bindings: Bindings;
  /** Its devices used for their measures only (spec 263), set once it is bound. */
  measuresOnly?: readonly string[];
  /** What Sowel derives for a gate or a pool cover, on, then off: null when it cannot tell. */
  derived?: readonly [on: string | null, off: string | null];
}

export interface NetCase extends NetEquipment {
  devices: readonly NetDeviceName[];
  /** The channel chosen in the form, when the device has several. */
  pick?: string;
}

/**
 * Equipments created with the form: from these devices, it plans these bindings
 * today. A lot that improves a plan changes the expected plan in
 * `known-defects.ts`, not the equipment as installed here.
 */
export const CASES: readonly NetCase[] = [
  {
    name: "light on a relay",
    type: "light_onoff",
    devices: ["z2mRelay"],
    bindings: {
      data: ["state <- z2mRelay.state (on_off_state)"],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "light on the second channel of a relay",
    type: "light_onoff",
    devices: ["z2mTwoRelays"],
    pick: "state_l2",
    bindings: {
      data: ["state <- z2mTwoRelays.state_l2 (on_off_state)"],
      orders: ["state <- z2mTwoRelays.state_l2 (toggle_power)"],
    },
  },
  {
    name: "light on a Tasmota channel",
    type: "light_onoff",
    devices: ["tasmotaFourRelays"],
    pick: "power2",
    bindings: {
      data: ["state <- tasmotaFourRelays.power2 (on_off_state)"],
      orders: ["state <- tasmotaFourRelays.power2 (toggle_power)"],
    },
  },
  {
    name: "light on a LoRa relay",
    type: "light_onoff",
    devices: ["loraRelay"],
    bindings: {
      data: ["state <- loraRelay.R1 (on_off_state)"],
      orders: ["state <- loraRelay.R1 (toggle_power)"],
    },
  },
  {
    name: "light on a relay without a category",
    type: "light_onoff",
    devices: ["loraRelayBeforeCategories"],
    bindings: {
      data: ["state <- loraRelayBeforeCategories.R1 (generic)"],
      orders: ["state <- loraRelayBeforeCategories.R1 (no category)"],
    },
  },
  {
    name: "light on a Legrand switch",
    type: "light_onoff",
    devices: ["legrandSwitch"],
    bindings: {
      data: ["state <- legrandSwitch.on (on_off_state)"],
      orders: ["state <- legrandSwitch.on (toggle_power)"],
    },
  },
  {
    name: "dimmable light",
    type: "light_dimmable",
    devices: ["z2mDimmer"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "state <- z2mDimmer.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "state <- z2mDimmer.state (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable Legrand light",
    type: "light_dimmable",
    devices: ["legrandDimmer"],
    bindings: {
      data: [
        "brightness <- legrandDimmer.brightness (light_brightness)",
        "state <- legrandDimmer.on (on_off_state)",
      ],
      orders: [
        "brightness <- legrandDimmer.brightness (set_brightness)",
        "state <- legrandDimmer.on (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable ESPHome light",
    type: "light_dimmable",
    devices: ["esphomeLight"],
    bindings: {
      data: [
        "brightness <- esphomeLight.luce_studio_brightness (light_brightness)",
        "state <- esphomeLight.luce_studio (on_off_state)",
      ],
      orders: [
        "brightness <- esphomeLight.luce_studio_brightness (set_brightness)",
        "state <- esphomeLight.luce_studio (toggle_power)",
      ],
    },
  },
  {
    name: "colour light",
    type: "light_color",
    devices: ["z2mColorBulb"],
    bindings: {
      data: [
        "brightness <- z2mColorBulb.brightness (light_brightness)",
        "state <- z2mColorBulb.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mColorBulb.brightness (set_brightness)",
        "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
        "state <- z2mColorBulb.state (toggle_power)",
      ],
    },
  },
  {
    name: "light on two modules",
    type: "light_onoff",
    devices: ["z2mRelay", "tasmotaRelay"],
    bindings: {
      data: [
        "state <- z2mRelay.state (on_off_state)",
        "state_2 <- tasmotaRelay.power1 (on_off_state)",
      ],
      orders: [
        "state <- z2mRelay.state (toggle_power)",
        "state_2 <- tasmotaRelay.power1 (toggle_power)",
      ],
    },
  },
  {
    name: "light on two identical modules",
    type: "light_onoff",
    devices: ["z2mRelay", "z2mRelay"],
    bindings: {
      data: [
        "state <- z2mRelay.state (on_off_state)",
        "state_2 <- z2mRelay#2.state (on_off_state)",
      ],
      orders: [
        "state <- z2mRelay.state (toggle_power)",
        "state_2 <- z2mRelay#2.state (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable light on two modules",
    type: "light_dimmable",
    devices: ["z2mDimmer", "legrandDimmer"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "brightness_2 <- legrandDimmer.brightness (light_brightness)",
        "state <- z2mDimmer.state (on_off_state)",
        "state_2 <- legrandDimmer.on (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "brightness_2 <- legrandDimmer.brightness (set_brightness)",
        "state <- z2mDimmer.state (toggle_power)",
        "state_2 <- legrandDimmer.on (toggle_power)",
      ],
    },
  },
  {
    name: "smart bulb beside its metering plug",
    type: "light_color",
    devices: ["z2mColorBulb", "z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "brightness <- z2mColorBulb.brightness (light_brightness)",
        "state <- z2mColorBulb.state (on_off_state)",
        "state_2 <- z2mPlugAlwaysOn.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mColorBulb.brightness (set_brightness)",
        "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
        "state <- z2mColorBulb.state (toggle_power)",
        "state_2 <- z2mPlugAlwaysOn.state (toggle_power)",
      ],
    },
  },
  {
    name: "smart bulb behind its metering plug, the plug first",
    type: "light_color",
    devices: ["z2mPlugAlwaysOn", "z2mColorBulb"],
    bindings: {
      data: [
        "brightness <- z2mColorBulb.brightness (light_brightness)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mColorBulb.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mColorBulb.brightness (set_brightness)",
        "color_temp <- z2mColorBulb.color_temp (set_color_temp)",
        "state <- z2mPlugAlwaysOn.state (toggle_power)",
        "state_2 <- z2mColorBulb.state (toggle_power)",
      ],
    },
  },
  {
    name: "light on a relay beside a metering plug",
    type: "light_onoff",
    devices: ["z2mRelay", "z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "state <- z2mRelay.state (on_off_state)",
        "state_2 <- z2mPlugAlwaysOn.state (on_off_state)",
      ],
      orders: [
        "state <- z2mRelay.state (toggle_power)",
        "state_2 <- z2mPlugAlwaysOn.state (toggle_power)",
      ],
    },
  },
  {
    name: "light on a relay beside a metering plug, the plug first",
    type: "light_onoff",
    devices: ["z2mPlugAlwaysOn", "z2mRelay"],
    bindings: {
      data: [
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mRelay.state (on_off_state)",
      ],
      orders: [
        "state <- z2mPlugAlwaysOn.state (toggle_power)",
        "state_2 <- z2mRelay.state (toggle_power)",
      ],
    },
  },
  {
    name: "two bulbs behind their metering plug, the plug first",
    type: "light_dimmable",
    devices: ["z2mPlugAlwaysOn", "z2mDimmer", "z2mDimmer"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (light_brightness)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mDimmer.state (on_off_state)",
        "state_3 <- z2mDimmer#2.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (set_brightness)",
        "state <- z2mPlugAlwaysOn.state (toggle_power)",
        "state_2 <- z2mDimmer.state (toggle_power)",
        "state_3 <- z2mDimmer#2.state (toggle_power)",
      ],
    },
  },
  {
    name: "two bulbs beside their metering plug",
    type: "light_dimmable",
    devices: ["z2mDimmer", "z2mDimmer", "z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (light_brightness)",
        "state <- z2mDimmer.state (on_off_state)",
        "state_2 <- z2mDimmer#2.state (on_off_state)",
        "state_3 <- z2mPlugAlwaysOn.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (set_brightness)",
        "state <- z2mDimmer.state (toggle_power)",
        "state_2 <- z2mDimmer#2.state (toggle_power)",
        "state_3 <- z2mPlugAlwaysOn.state (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable light on three modules, the one that measures first",
    type: "light_dimmable",
    devices: ["z2mMeteringDimmer", "z2mDimmer", "z2mDimmer"],
    bindings: {
      data: [
        "brightness <- z2mMeteringDimmer.brightness (light_brightness)",
        "brightness_2 <- z2mDimmer.brightness (light_brightness)",
        "brightness_3 <- z2mDimmer#2.brightness (light_brightness)",
        "state <- z2mMeteringDimmer.state (on_off_state)",
        "state_2 <- z2mDimmer.state (on_off_state)",
        "state_3 <- z2mDimmer#2.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mMeteringDimmer.brightness (set_brightness)",
        "brightness_2 <- z2mDimmer.brightness (set_brightness)",
        "brightness_3 <- z2mDimmer#2.brightness (set_brightness)",
        "state <- z2mMeteringDimmer.state (toggle_power)",
        "state_2 <- z2mDimmer.state (toggle_power)",
        "state_3 <- z2mDimmer#2.state (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable light on three modules, the one that measures last",
    type: "light_dimmable",
    devices: ["z2mDimmer", "z2mDimmer", "z2mMeteringDimmer"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (light_brightness)",
        "brightness_3 <- z2mMeteringDimmer.brightness (light_brightness)",
        "state <- z2mDimmer.state (on_off_state)",
        "state_2 <- z2mDimmer#2.state (on_off_state)",
        "state_3 <- z2mMeteringDimmer.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "brightness_2 <- z2mDimmer#2.brightness (set_brightness)",
        "brightness_3 <- z2mMeteringDimmer.brightness (set_brightness)",
        "state <- z2mDimmer.state (toggle_power)",
        "state_2 <- z2mDimmer#2.state (toggle_power)",
        "state_3 <- z2mMeteringDimmer.state (toggle_power)",
      ],
    },
  },
  {
    name: "bulb that measures, beside its metering plug",
    type: "light_dimmable",
    devices: ["z2mMeteringDimmer", "z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "brightness <- z2mMeteringDimmer.brightness (light_brightness)",
        "state <- z2mMeteringDimmer.state (on_off_state)",
        "state_2 <- z2mPlugAlwaysOn.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mMeteringDimmer.brightness (set_brightness)",
        "state <- z2mMeteringDimmer.state (toggle_power)",
        "state_2 <- z2mPlugAlwaysOn.state (toggle_power)",
      ],
    },
  },
  {
    name: "bulb that measures, behind its metering plug, the plug first",
    type: "light_dimmable",
    devices: ["z2mPlugAlwaysOn", "z2mMeteringDimmer"],
    bindings: {
      data: [
        "brightness <- z2mMeteringDimmer.brightness (light_brightness)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mMeteringDimmer.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mMeteringDimmer.brightness (set_brightness)",
        "state <- z2mPlugAlwaysOn.state (toggle_power)",
        "state_2 <- z2mMeteringDimmer.state (toggle_power)",
      ],
    },
  },
  {
    name: "dimmable light on a two-channel dimmer",
    type: "light_dimmable",
    devices: ["z2mTwoDimmers"],
    pick: "state_l2",
    bindings: {
      data: [
        "brightness <- z2mTwoDimmers.brightness_l2 (generic)",
        "state <- z2mTwoDimmers.state_l2 (on_off_state)",
      ],
      orders: [
        "brightness <- z2mTwoDimmers.brightness_l2 (no category)",
        "state <- z2mTwoDimmers.state_l2 (toggle_power)",
      ],
    },
  },
  {
    name: "bay shutter",
    type: "shutter",
    devices: ["z2mShutter"],
    bindings: {
      data: ["position <- z2mShutter.position (shutter_position)"],
      orders: [
        "position <- z2mShutter.position (set_shutter_position)",
        "state <- z2mShutter.state (shutter_move)",
      ],
    },
  },
  {
    name: "shutter on Tasmota",
    type: "shutter",
    devices: ["tasmotaShutter"],
    bindings: {
      data: ["position <- tasmotaShutter.shutter_position (shutter_position)"],
      orders: [
        "position <- tasmotaShutter.shutter_position (set_shutter_position)",
        "state <- tasmotaShutter.shutter_state (shutter_move)",
      ],
    },
  },
  {
    name: "shutter on the second motor of a Tasmota",
    type: "shutter",
    devices: ["tasmotaTwoShutters"],
    pick: "shutter2",
    bindings: {
      data: ["position <- tasmotaTwoShutters.shutter2_position (shutter_position)"],
      orders: [
        "position <- tasmotaTwoShutters.shutter2_position (set_shutter_position)",
        "state <- tasmotaTwoShutters.shutter2_state (shutter_move)",
      ],
    },
  },
  {
    name: "Legrand shutter",
    type: "shutter",
    devices: ["legrandShutter"],
    bindings: {
      data: ["position <- legrandShutter.current_position (shutter_position)"],
      orders: [
        "position <- legrandShutter.target_position (set_shutter_position)",
        "state <- legrandShutter.state (shutter_move)",
      ],
    },
  },
  {
    name: "shutter on a two-motor Zigbee module",
    type: "shutter",
    devices: ["z2mTwoShutters"],
    bindings: { data: [], orders: [] },
  },
  {
    name: "terrace awning",
    type: "awning",
    devices: ["somfyShutter"],
    bindings: {
      data: ["position <- somfyShutter.shutter_position (shutter_position)"],
      orders: [
        "position <- somfyShutter.shutter_position (set_shutter_position)",
        "state <- somfyShutter.shutter_state (shutter_move)",
      ],
    },
  },
  {
    name: "coop door",
    type: "door",
    devices: ["loraDoor"],
    bindings: {
      data: ["state <- loraDoor.door (generic, stored as opening_state)"],
      orders: ["state <- loraDoor.door (shutter_move)"],
    },
  },
  {
    name: "motorised window",
    type: "window",
    devices: ["z2mShutter"],
    bindings: {
      data: [
        "position <- z2mShutter.position (shutter_position)",
        "state <- z2mShutter.state (generic, stored as opening_state)",
      ],
      orders: [
        "position <- z2mShutter.position (set_shutter_position)",
        "state <- z2mShutter.state (shutter_move)",
      ],
    },
  },
  {
    name: "cover of the pool",
    type: "pool_cover",
    devices: ["tasmotaShutter"],
    derived: ["PARTIAL", "CLOSED"],
    bindings: {
      data: ["position <- tasmotaShutter.shutter_position (shutter_position)"],
      orders: [
        "position <- tasmotaShutter.shutter_position (set_shutter_position, stored as pool_cover_position)",
        "state <- tasmotaShutter.shutter_state (shutter_move, stored as pool_cover_move)",
      ],
    },
  },
  {
    name: "metering plug",
    type: "switch",
    devices: ["z2mPlug"],
    bindings: {
      data: [
        "current <- z2mPlug.current (current)",
        "energy <- z2mPlug.energy (energy)",
        "power <- z2mPlug.power (power)",
        "state <- z2mPlug.state (on_off_state)",
        "voltage <- z2mPlug.voltage (voltage)",
      ],
      orders: ["state <- z2mPlug.state (toggle_power)"],
    },
  },
  {
    name: "first channel of a Tasmota",
    type: "switch",
    devices: ["tasmotaFourRelays"],
    bindings: {
      data: ["state <- tasmotaFourRelays.power1 (on_off_state)"],
      orders: ["state <- tasmotaFourRelays.power1 (toggle_power)"],
    },
  },
  {
    name: "relay with a metering clamp",
    type: "switch",
    devices: ["z2mRelay", "z2mClamp"],
    bindings: {
      data: ["state <- z2mRelay.state (on_off_state)"],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "Smart Life plug",
    type: "switch",
    devices: ["smartLifePlug"],
    bindings: {
      data: [
        "current <- smartLifePlug.current (current)",
        "energy <- smartLifePlug.energy (energy)",
        "power <- smartLifePlug.power (power)",
        "state <- smartLifePlug.switch_1 (on_off_state)",
        "voltage <- smartLifePlug.voltage (voltage)",
      ],
      orders: ["state <- smartLifePlug.switch_1 (toggle_power)"],
    },
  },
  {
    name: "ESPHome relay",
    type: "switch",
    devices: ["esphomeSwitch"],
    bindings: {
      data: ["state <- esphomeSwitch.rele_pompa (generic)"],
      orders: ["state <- esphomeSwitch.rele_pompa (toggle_power)"],
    },
  },
  {
    name: "motion sensor",
    type: "sensor",
    devices: ["z2mMotion"],
    bindings: {
      data: [
        "battery <- z2mMotion.battery (battery)",
        "illuminance <- z2mMotion.illuminance (luminosity)",
        "occupancy <- z2mMotion.occupancy (motion)",
        "sensitivity <- z2mMotion.sensitivity (motion_sensitivity)",
      ],
      orders: ["sensitivity <- z2mMotion.sensitivity (set_motion_sensitivity)"],
    },
  },
  {
    name: "opening sensor",
    type: "sensor",
    devices: ["z2mContact"],
    bindings: {
      data: [
        "battery <- z2mContact.battery (battery)",
        "contact <- z2mContact.contact (contact_door)",
      ],
      orders: [],
    },
  },
  {
    name: "smoke detector",
    type: "sensor",
    devices: ["z2mSmoke"],
    bindings: {
      data: ["battery <- z2mSmoke.battery (battery)", "smoke <- z2mSmoke.smoke (smoke)"],
      orders: [],
    },
  },
  {
    name: "smoke detector that never reported",
    type: "sensor",
    devices: ["z2mSmokeSilent"],
    bindings: {
      data: [
        "battery <- z2mSmokeSilent.battery (battery)",
        "smoke <- z2mSmokeSilent.smoke (smoke)",
      ],
      orders: [],
    },
  },
  {
    name: "leak detector",
    type: "sensor",
    devices: ["z2mLeak"],
    bindings: {
      data: [
        "battery <- z2mLeak.battery (battery)",
        "water_leak <- z2mLeak.water_leak (water_leak)",
      ],
      orders: [],
    },
  },
  {
    name: "leak detector that never reported",
    type: "sensor",
    devices: ["z2mLeakSilent"],
    bindings: {
      data: [
        "battery <- z2mLeakSilent.battery (battery)",
        "water_leak <- z2mLeakSilent.water_leak (water_leak)",
      ],
      orders: [],
    },
  },
  {
    name: "opening sensor that never reported",
    type: "sensor",
    devices: ["z2mContactSilent"],
    bindings: {
      data: ["contact <- z2mContactSilent.contact (contact_door)"],
      orders: [],
    },
  },
  {
    name: "motion sensor that never reported",
    type: "sensor",
    devices: ["z2mMotionSilent"],
    bindings: {
      data: ["occupancy <- z2mMotionSilent.occupancy (motion)"],
      orders: [],
    },
  },
  {
    name: "climate sensor",
    type: "sensor",
    devices: ["z2mClimate"],
    bindings: {
      data: [
        "battery <- z2mClimate.battery (battery)",
        "humidity <- z2mClimate.humidity (humidity)",
        "temperature <- z2mClimate.temperature (temperature)",
      ],
      orders: [],
    },
  },
  {
    name: "wall button",
    type: "button",
    devices: ["z2mButton"],
    bindings: {
      data: ["action <- z2mButton.action (action)", "battery <- z2mButton.battery (battery)"],
      orders: [],
    },
  },
  {
    name: "air conditioner",
    type: "thermostat",
    devices: ["panasonicAc"],
    bindings: {
      data: [
        "airSwingLR <- panasonicAc.airSwingLR (generic)",
        "airSwingUD <- panasonicAc.airSwingUD (generic)",
        "ecoMode <- panasonicAc.ecoMode (generic)",
        "fanSpeed <- panasonicAc.fanSpeed (generic)",
        "nanoe <- panasonicAc.nanoe (generic)",
        "operationMode <- panasonicAc.operationMode (generic)",
        "outsideTemperature <- panasonicAc.outsideTemperature (temperature_outdoor)",
        "setpoint <- panasonicAc.targetTemperature (setpoint)",
        "state <- panasonicAc.power (on_off_state)",
        "temperature <- panasonicAc.insideTemperature (temperature)",
      ],
      orders: [
        "airSwingLR <- panasonicAc.airSwingLR (no category)",
        "airSwingUD <- panasonicAc.airSwingUD (no category)",
        "ecoMode <- panasonicAc.ecoMode (no category)",
        "fanSpeed <- panasonicAc.fanSpeed (no category)",
        "nanoe <- panasonicAc.nanoe (no category)",
        "operationMode <- panasonicAc.operationMode (no category)",
        "power <- panasonicAc.power (toggle_power)",
        "setpoint <- panasonicAc.targetTemperature (set_setpoint)",
      ],
    },
  },
  {
    name: "pellet stove",
    type: "thermostat",
    devices: ["mczStove"],
    bindings: {
      data: [
        "ecoMode <- mczStove.ecoMode (generic)",
        "ignitionCount <- mczStove.ignitionCount (generic)",
        "pelletSensor <- mczStove.pelletSensor (generic)",
        "profile <- mczStove.profile (generic)",
        "setpoint <- mczStove.targetTemperature (setpoint)",
        "sparkPlug <- mczStove.sparkPlug (generic)",
        "state <- mczStove.power (on_off_state)",
        "stoveState <- mczStove.stoveState (generic)",
        "temperature <- mczStove.insideTemperature (temperature)",
      ],
      orders: [
        "ecoMode <- mczStove.ecoMode (no category)",
        "power <- mczStove.power (toggle_power)",
        "profile <- mczStove.profile (no category)",
        "resetAlarm <- mczStove.resetAlarm (no category)",
        "setpoint <- mczStove.targetTemperature (set_setpoint)",
      ],
    },
  },
  {
    name: "thermostat without a switch",
    type: "thermostat",
    devices: ["suplaThermostat"],
    bindings: {
      data: [
        "action <- suplaThermostat.action (generic)",
        "is_on <- suplaThermostat.is_on (generic)",
        "mode <- suplaThermostat.mode (generic)",
        "setpoint <- suplaThermostat.temperature_setpoint (setpoint)",
        "temperature <- suplaThermostat.temperature (temperature)",
      ],
      orders: [
        "mode <- suplaThermostat.mode (no category)",
        "setpoint <- suplaThermostat.temperature_setpoint (set_setpoint)",
      ],
    },
  },
  {
    name: "Tuya thermostat",
    type: "thermostat",
    devices: ["ledluxThermostat"],
    bindings: {
      data: [
        "child_lock <- ledluxThermostat.child_lock (generic)",
        "setpoint <- ledluxThermostat.temp_set (setpoint)",
        "state <- ledluxThermostat.switch (on_off_state)",
        "temperature <- ledluxThermostat.temp_current (temperature)",
      ],
      orders: [
        "child_lock <- ledluxThermostat.child_lock (generic)",
        "power <- ledluxThermostat.switch (toggle_power)",
        "setpoint <- ledluxThermostat.temp_set (set_setpoint)",
      ],
    },
  },
  {
    name: "air conditioner beside its metering plug",
    type: "thermostat",
    devices: ["panasonicAc", "z2mPlug"],
    bindings: {
      data: [
        "airSwingLR <- panasonicAc.airSwingLR (generic)",
        "airSwingUD <- panasonicAc.airSwingUD (generic)",
        "child_lock <- z2mPlug.child_lock (generic)",
        "ecoMode <- panasonicAc.ecoMode (generic)",
        "energy_total <- z2mPlug.energy_total (generic)",
        "fanSpeed <- panasonicAc.fanSpeed (generic)",
        "nanoe <- panasonicAc.nanoe (generic)",
        "operationMode <- panasonicAc.operationMode (generic)",
        "outsideTemperature <- panasonicAc.outsideTemperature (temperature_outdoor)",
        "power <- z2mPlug.power (power)",
        "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
        "setpoint <- panasonicAc.targetTemperature (setpoint)",
        "state <- panasonicAc.power (on_off_state)",
        "temperature <- panasonicAc.insideTemperature (temperature)",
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
        "setpoint <- panasonicAc.targetTemperature (set_setpoint)",
        "state <- z2mPlug.state (toggle_power, hidden)",
      ],
    },
  },
  {
    name: "thermostat without a switch, beside a plug",
    type: "thermostat",
    devices: ["suplaThermostat", "z2mPlug"],
    bindings: {
      data: [
        "action <- suplaThermostat.action (generic)",
        "child_lock <- z2mPlug.child_lock (generic)",
        "energy_total <- z2mPlug.energy_total (generic)",
        "is_on <- suplaThermostat.is_on (generic)",
        "mode <- suplaThermostat.mode (generic)",
        "power <- z2mPlug.power (power)",
        "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
        "setpoint <- suplaThermostat.temperature_setpoint (setpoint)",
        "temperature <- suplaThermostat.temperature (temperature)",
      ],
      orders: [
        "child_lock <- z2mPlug.child_lock (no category)",
        "mode <- suplaThermostat.mode (no category)",
        "power_on_behavior <- z2mPlug.power_on_behavior (no category)",
        "setpoint <- suplaThermostat.temperature_setpoint (set_setpoint)",
        "state <- z2mPlug.state (toggle_power, hidden)",
      ],
    },
  },
  {
    name: "radiator valve",
    type: "thermostat",
    devices: ["z2mRadiatorValve"],
    bindings: {
      data: [
        "local_temperature <- z2mRadiatorValve.local_temperature (generic)",
        "occupied_heating_setpoint <- z2mRadiatorValve.occupied_heating_setpoint (generic)",
        "system_mode <- z2mRadiatorValve.system_mode (generic)",
      ],
      orders: [
        "occupied_heating_setpoint <- z2mRadiatorValve.occupied_heating_setpoint (no category)",
        "system_mode <- z2mRadiatorValve.system_mode (no category)",
      ],
    },
  },
  {
    name: "heater on a relay",
    type: "heater",
    devices: ["z2mRelay"],
    bindings: {
      data: [
        "power_on_behavior <- z2mRelay.power_on_behavior (generic)",
        "state <- z2mRelay.state (on_off_state)",
      ],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "pilot-wire heater",
    type: "heater",
    devices: ["z2mPilotWire"],
    bindings: {
      data: [
        "energy <- z2mPilotWire.energy (energy)",
        "pilot_wire_mode <- z2mPilotWire.pilot_wire_mode (pilot_wire_mode)",
        "power <- z2mPilotWire.power (power)",
      ],
      orders: ["pilot_wire_mode <- z2mPilotWire.pilot_wire_mode (set_pilot_wire_mode)"],
    },
  },
  {
    name: "heater on a Tasmota relay",
    type: "heater",
    devices: ["tasmotaRelay"],
    bindings: {
      data: ["state <- tasmotaRelay.power1 (on_off_state)"],
      orders: ["state <- tasmotaRelay.power1 (toggle_power)"],
    },
  },
  {
    name: "water heater",
    type: "water_heater",
    devices: ["z2mRelay", "z2mClamp"],
    bindings: {
      data: ["state <- z2mRelay.state (on_off_state)"],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "water heater on a metering plug",
    type: "water_heater",
    devices: ["z2mPlug"],
    bindings: {
      data: [
        "current <- z2mPlug.current (current)",
        "energy <- z2mPlug.energy (energy)",
        "power <- z2mPlug.power (power)",
        "state <- z2mPlug.state (on_off_state)",
        "voltage <- z2mPlug.voltage (voltage)",
      ],
      orders: ["state <- z2mPlug.state (toggle_power)"],
    },
  },
  {
    name: "weather station",
    type: "weather",
    devices: ["netatmoOutdoor", "netatmoWind"],
    bindings: {
      data: [
        "battery <- netatmoOutdoor.battery (battery)",
        "battery_2 <- netatmoWind.battery (battery)",
        "gust_angle <- netatmoWind.gust_angle (wind)",
        "gust_strength <- netatmoWind.gust_strength (wind)",
        "humidity <- netatmoOutdoor.humidity (humidity_outdoor)",
        "temperature <- netatmoOutdoor.temperature (temperature_outdoor)",
        "wind_angle <- netatmoWind.wind_angle (wind)",
        "wind_strength <- netatmoWind.wind_strength (wind)",
      ],
      orders: [],
    },
  },
  {
    name: "weather station with its indoor module",
    type: "weather",
    devices: ["netatmoIndoor", "netatmoOutdoor"],
    bindings: {
      data: [
        "battery <- netatmoIndoor.battery (battery)",
        "battery_2 <- netatmoOutdoor.battery (battery)",
        "humidity <- netatmoIndoor.humidity (humidity)",
        "humidity_2 <- netatmoOutdoor.humidity (humidity_outdoor)",
        "temperature <- netatmoIndoor.temperature (temperature)",
        "temperature_2 <- netatmoOutdoor.temperature (temperature_outdoor)",
      ],
      orders: [],
    },
  },
  {
    name: "weather forecast",
    type: "weather_forecast",
    devices: ["openMeteo"],
    bindings: {
      data: [
        "j1_condition <- openMeteo.j1_condition (weather_condition)",
        "j1_rain_prob <- openMeteo.j1_rain_prob (rain)",
        "j1_temp_max <- openMeteo.j1_temp_max (temperature_outdoor)",
        "j1_temp_max_spread <- openMeteo.j1_temp_max_spread (temperature_outdoor)",
        "j1_temp_min <- openMeteo.j1_temp_min (temperature_outdoor)",
        "j1_wind_gusts <- openMeteo.j1_wind_gusts (wind)",
        "j2_condition <- openMeteo.j2_condition (weather_condition)",
        "j2_rain_prob <- openMeteo.j2_rain_prob (rain)",
        "j2_temp_max <- openMeteo.j2_temp_max (temperature_outdoor)",
        "j2_temp_max_spread <- openMeteo.j2_temp_max_spread (temperature_outdoor)",
        "j2_temp_min <- openMeteo.j2_temp_min (temperature_outdoor)",
        "j2_wind_gusts <- openMeteo.j2_wind_gusts (wind)",
        "j3_condition <- openMeteo.j3_condition (weather_condition)",
        "j3_rain_prob <- openMeteo.j3_rain_prob (rain)",
        "j3_temp_max <- openMeteo.j3_temp_max (temperature_outdoor)",
        "j3_temp_max_spread <- openMeteo.j3_temp_max_spread (temperature_outdoor)",
        "j3_temp_min <- openMeteo.j3_temp_min (temperature_outdoor)",
        "j3_wind_gusts <- openMeteo.j3_wind_gusts (wind)",
        "j4_condition <- openMeteo.j4_condition (weather_condition)",
        "j4_rain_prob <- openMeteo.j4_rain_prob (rain)",
        "j4_temp_max <- openMeteo.j4_temp_max (temperature_outdoor)",
        "j4_temp_max_spread <- openMeteo.j4_temp_max_spread (temperature_outdoor)",
        "j4_temp_min <- openMeteo.j4_temp_min (temperature_outdoor)",
        "j4_wind_gusts <- openMeteo.j4_wind_gusts (wind)",
        "j5_condition <- openMeteo.j5_condition (weather_condition)",
        "j5_rain_prob <- openMeteo.j5_rain_prob (rain)",
        "j5_temp_max <- openMeteo.j5_temp_max (temperature_outdoor)",
        "j5_temp_max_spread <- openMeteo.j5_temp_max_spread (temperature_outdoor)",
        "j5_temp_min <- openMeteo.j5_temp_min (temperature_outdoor)",
        "j5_wind_gusts <- openMeteo.j5_wind_gusts (wind)",
      ],
      orders: [],
    },
  },
  {
    name: "gate with a reed switch",
    type: "gate",
    devices: ["loraGate"],
    derived: ["open", "closed"],
    bindings: {
      data: ["RS1 <- loraGate.RS1 (generic)"],
      orders: ["command <- loraGate.R1 (gate_trigger)"],
    },
  },
  {
    name: "gate without a sensor",
    type: "gate",
    devices: ["somfyGate"],
    derived: ["unknown", "unknown"],
    bindings: { data: [], orders: ["command <- somfyGate.gate_trigger (gate_trigger)"] },
  },
  {
    name: "gate on an ON/OFF relay",
    type: "gate",
    devices: ["z2mRelay", "z2mContact"],
    derived: ["open", "closed"],
    bindings: {
      data: ["contact <- z2mContact.contact (contact_door)"],
      orders: ["command <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "gate with two contacts",
    type: "gate",
    devices: ["z2mRelay", "z2mContact", "z2mContact"],
    derived: ["open", "closed"],
    bindings: {
      data: [
        "contact <- z2mContact.contact (contact_door)",
        "contact_2 <- z2mContact#2.contact (contact_door)",
      ],
      orders: ["command <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "meter of the workshop",
    type: "energy_meter",
    devices: ["shellyMeter"],
    bindings: {
      data: [
        "energy <- shellyMeter.energy (energy)",
        "energy_forward <- shellyMeter.energy_forward (energy)",
        "energy_reverse <- shellyMeter.energy_reverse (energy)",
        "power <- shellyMeter.power (power)",
      ],
      orders: [],
    },
  },
  {
    name: "submeter on a clamp",
    type: "energy_meter",
    devices: ["z2mClamp"],
    bindings: {
      data: [
        "energy <- z2mClamp.energy (energy)",
        "energy_forward <- z2mClamp.energy_forward (energy)",
        "energy_reverse <- z2mClamp.energy_reverse (energy)",
        "power <- z2mClamp.power (power)",
      ],
      orders: [],
    },
  },
  {
    name: "submeter without an energy counter",
    type: "energy_meter",
    devices: ["legrandClamp"],
    bindings: { data: ["power <- legrandClamp.power (power)"], orders: [] },
  },
  {
    name: "main meter",
    type: "main_energy_meter",
    devices: ["legrandMeter"],
    bindings: {
      data: [
        "autoconso <- legrandMeter.autoconso (energy)",
        "demand_30min <- legrandMeter.demand_30min (power)",
        "energy <- legrandMeter.energy (energy)",
        "injection <- legrandMeter.injection (energy)",
        "power <- legrandMeter.power (power)",
      ],
      orders: [],
    },
  },
  {
    name: "production meter",
    type: "energy_production_meter",
    devices: ["shellyMeter"],
    bindings: {
      data: [
        "energy <- shellyMeter.energy (energy)",
        "energy_forward <- shellyMeter.energy_forward (energy)",
        "energy_reverse <- shellyMeter.energy_reverse (energy)",
        "power <- shellyMeter.power (power)",
      ],
      orders: [],
    },
  },
  {
    name: "roof panel",
    type: "solar_panel",
    devices: ["enphaseInverter"],
    bindings: {
      data: [
        "dc_current <- enphaseInverter.dc_current (current)",
        "dc_voltage <- enphaseInverter.dc_voltage (voltage)",
        "energy <- enphaseInverter.energy (energy)",
        "power <- enphaseInverter.power (power)",
        "temperature <- enphaseInverter.temperature (temperature_device)",
      ],
      orders: [],
    },
  },
  {
    name: "second panel of an inverter",
    type: "solar_panel",
    devices: ["apsystemsInverter"],
    pick: "ch2",
    bindings: {
      data: [
        "ch2_current <- apsystemsInverter.ch2_current (current)",
        "ch2_energy <- apsystemsInverter.ch2_energy (energy)",
        "ch2_power <- apsystemsInverter.ch2_power (power)",
        "ch2_voltage <- apsystemsInverter.ch2_voltage (voltage)",
        "inverter_temp <- apsystemsInverter.inverter_temp (temperature_device)",
      ],
      orders: [],
    },
  },
  {
    name: "television",
    type: "media_player",
    devices: ["samsungTv"],
    bindings: {
      data: [
        "input_source <- samsungTv.input_source (media_input)",
        "mute <- samsungTv.mute (media_mute)",
        "picture_mode <- samsungTv.picture_mode (generic)",
        "state <- samsungTv.power (on_off_state)",
        "volume <- samsungTv.volume (media_volume)",
      ],
      orders: [
        "input_source <- samsungTv.input_source (set_input)",
        "mute <- samsungTv.mute (toggle_mute)",
        "state <- samsungTv.power (toggle_power)",
      ],
    },
  },
  {
    name: "television beside its metering plug",
    type: "media_player",
    devices: ["samsungTv", "z2mPlug"],
    bindings: {
      data: [
        "child_lock <- z2mPlug.child_lock (generic)",
        "energy <- z2mPlug.energy (energy)",
        "energy_total <- z2mPlug.energy_total (generic)",
        "input_source <- samsungTv.input_source (media_input)",
        "mute <- samsungTv.mute (media_mute)",
        "picture_mode <- samsungTv.picture_mode (generic)",
        "power <- z2mPlug.power (power)",
        "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
        "state <- samsungTv.power (on_off_state)",
        "volume <- samsungTv.volume (media_volume)",
      ],
      orders: [
        "input_source <- samsungTv.input_source (set_input)",
        "mute <- samsungTv.mute (toggle_mute)",
        "state <- samsungTv.power (toggle_power)",
        "state_2 <- z2mPlug.state (toggle_power, hidden)",
      ],
    },
  },
  {
    name: "laundry dryer",
    type: "appliance",
    devices: ["samsungDryer"],
    bindings: { data: ["on <- samsungDryer.power (on_off_state)"], orders: [] },
  },
  {
    name: "dishwasher on a metering plug",
    type: "appliance",
    devices: ["z2mPlug"],
    bindings: {
      data: [
        "child_lock <- z2mPlug.child_lock (generic)",
        "energy <- z2mPlug.energy (energy)",
        "energy_total <- z2mPlug.energy_total (generic)",
        "power <- z2mPlug.power (power)",
        "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
      ],
      orders: [],
    },
  },
  {
    name: "washing machine",
    type: "washing_machine",
    devices: ["samsungWasher"],
    bindings: {
      data: [
        "energy <- samsungWasher.energy (energy)",
        "on <- samsungWasher.power (on_off_state)",
        "phase <- samsungWasher.job_phase (cycle_phase)",
        "progress <- samsungWasher.progress (cycle_progress)",
        "remaining_time <- samsungWasher.remaining_time (cycle_remaining_time)",
        "remaining_time_str <- samsungWasher.remaining_time_str (generic)",
        "state <- samsungWasher.state (appliance_state)",
      ],
      orders: [],
    },
  },
  {
    name: "Miele washing machine",
    type: "washing_machine",
    devices: ["mieleWasher"],
    bindings: {
      data: [
        "cycle_energy <- mieleWasher.cycle_energy (session_energy)",
        "cycle_water <- mieleWasher.cycle_water (cycle_water)",
        "detergent_level_1 <- mieleWasher.detergent_level_1 (generic)",
        "detergent_level_2 <- mieleWasher.detergent_level_2 (generic)",
        "door <- mieleWasher.door (appliance_door)",
        "energy <- mieleWasher.energy (energy)",
        "phase <- mieleWasher.job_phase (cycle_phase)",
        "program <- mieleWasher.program (generic)",
        "progress <- mieleWasher.progress (cycle_progress)",
        "remaining_time <- mieleWasher.remaining_time (cycle_remaining_time)",
        "spin_speed <- mieleWasher.spin_speed (generic)",
        "state <- mieleWasher.state (appliance_state)",
      ],
      orders: [],
    },
  },
  {
    name: "washing machine beside its metering plug",
    type: "washing_machine",
    devices: ["samsungWasher", "z2mPlug"],
    bindings: {
      data: [
        "child_lock <- z2mPlug.child_lock (generic)",
        "energy <- samsungWasher.energy (energy)",
        "energy_2 <- z2mPlug.energy (energy)",
        "energy_total <- z2mPlug.energy_total (generic)",
        "on <- samsungWasher.power (on_off_state)",
        "phase <- samsungWasher.job_phase (cycle_phase)",
        "power <- z2mPlug.power (power)",
        "power_on_behavior <- z2mPlug.power_on_behavior (generic)",
        "progress <- samsungWasher.progress (cycle_progress)",
        "remaining_time <- samsungWasher.remaining_time (cycle_remaining_time)",
        "remaining_time_str <- samsungWasher.remaining_time_str (generic)",
        "state <- samsungWasher.state (appliance_state)",
      ],
      orders: [],
    },
  },
  {
    name: "garden valve",
    type: "water_valve",
    devices: ["z2mValve"],
    bindings: {
      data: [
        "autoCloseOnShortage <- z2mValve.auto_close_when_water_shortage (generic)",
        "battery <- z2mValve.battery (battery)",
        "capacity <- z2mValve.irrigation_capacity (generic)",
        "cycles <- z2mValve.total_number (generic)",
        "duration <- z2mValve.irrigation_duration (generic)",
        "flow <- z2mValve.flow (generic)",
        "interval <- z2mValve.irrigation_interval (generic)",
        "state <- z2mValve.state (on_off_state)",
        "status <- z2mValve.current_device_status (generic)",
      ],
      orders: [
        "autoCloseOnShortage <- z2mValve.auto_close_when_water_shortage (no category)",
        "capacity <- z2mValve.irrigation_capacity (no category)",
        "cycles <- z2mValve.total_number (no category)",
        "duration <- z2mValve.irrigation_duration (no category)",
        "interval <- z2mValve.irrigation_interval (no category)",
        "state <- z2mValve.state (toggle_power)",
      ],
    },
  },
  {
    name: "water valve on a relay",
    type: "water_valve",
    devices: ["tasmotaRelay"],
    bindings: {
      data: ["state <- tasmotaRelay.power1 (on_off_state)"],
      orders: ["state <- tasmotaRelay.power1 (toggle_power)"],
    },
  },
  {
    name: "pump of the pool",
    type: "pool_pump",
    devices: ["tasmotaFourRelays"],
    pick: "power3",
    bindings: {
      data: ["state <- tasmotaFourRelays.power3 (on_off_state)"],
      orders: ["state <- tasmotaFourRelays.power3 (toggle_power)"],
    },
  },
  {
    name: "pool pump on a Zigbee relay",
    type: "pool_pump",
    devices: ["z2mRelay"],
    bindings: {
      data: ["state <- z2mRelay.state (on_off_state)"],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "pool heat pump",
    type: "pool_heat_pump",
    devices: ["poolHeatPump", "tasmotaFourRelays"],
    pick: "power3",
    bindings: {
      data: [
        "mode <- poolHeatPump.mode (appliance_state, stored as operation_mode)",
        "outdoor_temperature <- poolHeatPump.outdoor_temperature (temperature_outdoor)",
        "setpoint <- poolHeatPump.setpoint (setpoint)",
        "state <- tasmotaFourRelays.power3 (on_off_state)",
        "temperature <- poolHeatPump.water_temperature (temperature_water)",
      ],
      orders: ["setpoint <- poolHeatPump.setpoint (set_setpoint)"],
    },
  },
  {
    name: "kitchen display",
    type: "display",
    devices: ["energyDisplay"],
    bindings: {
      data: [
        "brightness <- energyDisplay.brightness (display_brightness)",
        "firmware_version <- energyDisplay.firmware_version (firmware_version)",
        "hostname <- energyDisplay.hostname (generic)",
        "ip_address <- energyDisplay.ip_address (generic)",
        "language <- energyDisplay.language (language)",
        "rssi <- energyDisplay.rssi (rssi)",
        "sleep_s <- energyDisplay.sleep_s (generic)",
        "uptime <- energyDisplay.uptime (uptime)",
      ],
      orders: [
        "brightness <- energyDisplay.brightness (set_display_brightness)",
        "language <- energyDisplay.language (set_language)",
        "wake <- energyDisplay.wake (wake)",
      ],
    },
  },
  {
    name: "front camera",
    type: "camera",
    devices: ["netatmoCamera"],
    bindings: {
      data: [
        "monitoring <- netatmoCamera.monitoring (camera_monitoring)",
        "snapshot_url <- netatmoCamera.snapshot_url (camera_snapshot_url)",
        "stream_url <- netatmoCamera.stream_url (camera_stream_url)",
      ],
      orders: ["monitoring <- netatmoCamera.monitoring (set_camera_monitoring)"],
    },
  },
  {
    name: "camera that moves",
    type: "camera",
    devices: ["movingCamera"],
    bindings: {
      data: [
        "monitoring <- movingCamera.monitoring (camera_monitoring)",
        "own_detection <- movingCamera.own_detection (camera_detection_enabled)",
        "presets <- movingCamera.presets (camera_presets)",
        "snapshot_url <- movingCamera.snapshot_url (camera_snapshot_url)",
      ],
      orders: [
        "monitoring <- movingCamera.monitoring (set_camera_monitoring)",
        "own_detection <- movingCamera.own_detection (set_camera_detection_enabled)",
        "preset_delete <- movingCamera.preset_delete (delete_camera_preset)",
        "preset_go <- movingCamera.preset_go (go_to_camera_preset)",
        "preset_save <- movingCamera.preset_save (save_camera_preset)",
        "ptz <- movingCamera.ptz (move_camera)",
      ],
    },
  },
  {
    name: "two-speed ventilation",
    type: "vmc",
    devices: ["z2mTwoRelays"],
    bindings: {
      data: [
        "high <- z2mTwoRelays.state_l2 (on_off_state)",
        "low <- z2mTwoRelays.state_l1 (on_off_state)",
      ],
      orders: [
        "high <- z2mTwoRelays.state_l2 (toggle_power)",
        "low <- z2mTwoRelays.state_l1 (toggle_power)",
      ],
    },
  },
  {
    name: "ventilation with one speed",
    type: "vmc",
    devices: ["z2mRelay"],
    bindings: {
      data: ["low <- z2mRelay.state (on_off_state)"],
      orders: ["low <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "rack power supply",
    type: "ups",
    devices: ["upsEaton"],
    bindings: {
      data: [
        "alarm <- upsEaton.alarm (generic)",
        "battery <- upsEaton.battery_charge (battery)",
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
  },
  {
    name: "battery of the house",
    type: "home_battery",
    devices: ["zendureBattery"],
    bindings: {
      data: [
        "battery_level <- zendureBattery.battery_level (battery_level)",
        "battery_power <- zendureBattery.battery_power (battery_power)",
        "battery_setpoint <- zendureBattery.battery_setpoint (battery_setpoint)",
        "calibrating <- zendureBattery.calibrating (generic)",
        "cell_voltage_max <- zendureBattery.cell_voltage_max (battery_cell_voltage)",
        "cell_voltage_min <- zendureBattery.cell_voltage_min (battery_cell_voltage)",
        "min_level <- zendureBattery.min_level (generic)",
        "pack_power <- zendureBattery.pack_power (generic)",
        "pack_voltage <- zendureBattery.pack_voltage (generic)",
        "temperature <- zendureBattery.temperature (temperature_device)",
      ],
      orders: ["battery_setpoint <- zendureBattery.battery_setpoint (set_battery_power)"],
    },
  },
  {
    name: "home battery behind a meter",
    type: "home_battery",
    devices: ["shellyMeter"],
    pick: "power",
    bindings: {
      data: ["battery_power <- shellyMeter.power (power, stored as battery_power)"],
      orders: [],
    },
  },
  {
    name: "garage charger",
    type: "ev_charger",
    devices: ["depowCharger"],
    bindings: {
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
        "session_energy <- depowCharger.sessionEnergy (session_energy)",
        "state <- depowCharger.charge (on_off_state)",
        "status <- depowCharger.status (generic)",
        "vehicle <- depowCharger.vehicle (ev_vehicle_state)",
        "voltage <- depowCharger.voltage (voltage)",
      ],
      orders: [
        "charge_current <- depowCharger.current (set_ev_charge_current)",
        "state <- depowCharger.charge (toggle_power)",
      ],
    },
  },
  {
    name: "family car",
    type: "electric_vehicle",
    devices: ["renaultCar"],
    bindings: {
      data: [
        "at_home <- renaultCar.at_home (ev_at_home)",
        "battery_level <- renaultCar.battery_level (battery_level)",
        "charge_limit <- renaultCar.charge_limit (ev_charge_limit)",
        "charge_power <- renaultCar.charge_power (ev_charge_power)",
        "charging_state <- renaultCar.charging_state (ev_charging_state)",
        "fuel_quantity <- renaultCar.fuel_quantity (generic)",
        "fuel_range <- renaultCar.fuel_range (generic)",
        "mileage <- renaultCar.mileage (ev_mileage)",
        "plugged <- renaultCar.plugged (ev_plugged)",
        "range <- renaultCar.range (ev_range)",
        "reported_at <- renaultCar.reported_at (ev_reported_at)",
      ],
      orders: [
        "charge_limit <- renaultCar.charge_limit (set_ev_charge_limit)",
        "charge_start <- renaultCar.charge_start (ev_charge_start)",
        "refresh <- renaultCar.refresh (ev_refresh)",
        "wake <- renaultCar.wake (wake)",
      ],
    },
  },
];

/** Shapes no form produces today, or that only the API does, as they stand in databases. */
export const INSTALLED: readonly NetEquipment[] = [
  {
    name: "dimmable light bound before the order categories",
    type: "light_dimmable",
    bindings: {
      data: [
        "brightness <- dimmerBeforeCategories.brightness (generic)",
        "state <- dimmerBeforeCategories.state (generic)",
      ],
      orders: [
        "brightness <- dimmerBeforeCategories.brightness (no category)",
        "state <- dimmerBeforeCategories.state (no category)",
      ],
    },
  },
  {
    name: "shutter bound before the order categories",
    type: "shutter",
    bindings: {
      data: ["shutter_position <- coverBeforeCategories.shutter_position (generic)"],
      orders: [
        "shutter_position <- coverBeforeCategories.shutter_position (no category)",
        "shutter_state <- coverBeforeCategories.shutter_state (no category)",
      ],
    },
  },
  {
    name: "pool cover bound before the order categories",
    type: "pool_cover",
    derived: [null, null],
    bindings: {
      data: ["shutter_position <- coverBeforeCategories.shutter_position (generic)"],
      orders: [
        "shutter_position <- coverBeforeCategories.shutter_position (no category, stored as pool_cover_position)",
        "shutter_state <- coverBeforeCategories.shutter_state (no category, stored as pool_cover_move)",
      ],
    },
  },
  {
    name: "light bound before the order categories",
    type: "light_onoff",
    bindings: {
      data: ["on <- relayBeforeCategories.on (generic)"],
      orders: ["on <- relayBeforeCategories.on (no category)"],
    },
  },
  {
    name: "relay whose clamp was bound by hand",
    type: "switch",
    bindings: {
      data: [
        "energy <- z2mClamp.energy (energy)",
        "power <- z2mClamp.power (power)",
        "state <- z2mRelay.state (on_off_state)",
      ],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "light on both channels of a relay",
    type: "light_onoff",
    bindings: {
      data: [
        "state <- z2mTwoRelays.state_l1 (on_off_state)",
        "state_2 <- z2mTwoRelays.state_l2 (on_off_state)",
      ],
      orders: [
        "state <- z2mTwoRelays.state_l1 (toggle_power)",
        "state_2 <- z2mTwoRelays.state_l2 (toggle_power)",
      ],
    },
  },
  {
    name: "water heater on two relays, mains and solar",
    type: "water_heater",
    bindings: {
      data: [
        "solar_state <- z2mTwoRelays.state_l2 (on_off_state, stored as solar_state)",
        "state <- z2mTwoRelays.state_l1 (on_off_state)",
      ],
      orders: [
        "solar <- z2mTwoRelays.state_l2 (toggle_power, stored as solar_toggle)",
        "state <- z2mTwoRelays.state_l1 (toggle_power)",
      ],
    },
  },
  {
    name: "water heater on its solar relay only",
    type: "water_heater",
    bindings: {
      data: ["solar_state <- z2mRelay.state (on_off_state, stored as solar_state)"],
      orders: ["solar <- z2mRelay.state (toggle_power, stored as solar_toggle)"],
    },
  },
  {
    name: "water heater with a temperature probe",
    type: "water_heater",
    bindings: {
      data: [
        "state <- z2mRelay.state (on_off_state)",
        "water_temperature <- z2mClimate.temperature (temperature, stored as temperature_water)",
      ],
      orders: ["state <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "submeter on a clamp and a plug",
    type: "energy_meter",
    bindings: {
      data: ["power <- legrandClamp.power (power)", "power_2 <- z2mPlug.power (power)"],
      orders: [],
    },
  },
  {
    name: "light on a Tasmota channel, created by the API",
    type: "light_onoff",
    bindings: {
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
  },
  {
    name: "light on a relay without a category, created by the API",
    type: "light_onoff",
    bindings: {
      data: ["R1 <- loraRelayBeforeCategories.R1 (generic)"],
      orders: ["R1 <- loraRelayBeforeCategories.R1 (no category)"],
    },
  },
  {
    name: "light on two modules, created by the API",
    type: "light_onoff",
    bindings: {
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
  },
  {
    name: "dimmable ESPHome light, created by the API",
    type: "light_dimmable",
    bindings: {
      data: [
        "luce_studio <- esphomeLight.luce_studio (on_off_state)",
        "luce_studio_brightness <- esphomeLight.luce_studio_brightness (light_brightness)",
      ],
      orders: [
        "luce_studio <- esphomeLight.luce_studio (toggle_power)",
        "luce_studio_brightness <- esphomeLight.luce_studio_brightness (set_brightness)",
      ],
    },
  },
  {
    name: "colour light, created by the API",
    type: "light_color",
    bindings: {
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
  },
  {
    name: "shutter on Tasmota, created by the API",
    type: "shutter",
    bindings: {
      data: ["shutter_position <- tasmotaShutter.shutter_position (shutter_position)"],
      orders: [
        "shutter_position <- tasmotaShutter.shutter_position (set_shutter_position)",
        "shutter_state <- tasmotaShutter.shutter_state (shutter_move)",
      ],
    },
  },
  {
    name: "shutter on the second motor of a Tasmota, created by the API",
    type: "shutter",
    bindings: {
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
  },
  {
    name: "Legrand shutter, created by the API",
    type: "shutter",
    bindings: {
      data: ["current_position <- legrandShutter.current_position (shutter_position)"],
      orders: [
        "state <- legrandShutter.state (shutter_move)",
        "target_position <- legrandShutter.target_position (set_shutter_position)",
      ],
    },
  },
  {
    name: "coop door, created by the API",
    type: "door",
    bindings: {
      data: ["door <- loraDoor.door (generic)"],
      orders: ["door <- loraDoor.door (shutter_move)"],
    },
  },
  {
    name: "cover of the pool, created by the API",
    type: "pool_cover",
    derived: ["PARTIAL", "CLOSED"],
    bindings: {
      data: ["shutter_position <- tasmotaShutter.shutter_position (shutter_position)"],
      orders: [
        "shutter_position <- tasmotaShutter.shutter_position (set_shutter_position, stored as pool_cover_position)",
        "shutter_state <- tasmotaShutter.shutter_state (shutter_move, stored as pool_cover_move)",
      ],
    },
  },
  {
    name: "metering plug, created by the API",
    type: "switch",
    bindings: {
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
  },
  {
    name: "relay with a metering clamp, created by the API",
    type: "switch",
    bindings: {
      data: [
        "current <- z2mClamp.current (current)",
        "energy <- z2mClamp.energy (energy)",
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
  },
  {
    name: "air conditioner, created by the API",
    type: "thermostat",
    bindings: {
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
  },
  {
    name: "thermostat without a switch, created by the API",
    type: "thermostat",
    bindings: {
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
  },
  {
    name: "air conditioner beside its metering plug, created by the API",
    type: "thermostat",
    bindings: {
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
  },
  {
    name: "gate on an ON/OFF relay, created by the API",
    type: "gate",
    derived: ["open", "closed"],
    bindings: {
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
  },
  {
    name: "second panel of an inverter, created by the API",
    type: "solar_panel",
    bindings: {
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
  },
  {
    name: "garden valve, created by the API",
    type: "water_valve",
    bindings: {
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
  },
  {
    name: "water valve on a relay, created by the API",
    type: "water_valve",
    bindings: {
      data: ["power1 <- tasmotaRelay.power1 (on_off_state)"],
      orders: ["power1 <- tasmotaRelay.power1 (toggle_power)"],
    },
  },
  {
    name: "pump of the pool, created by the API",
    type: "pool_pump",
    bindings: {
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
  },
  {
    name: "pool heat pump, created by the API",
    type: "pool_heat_pump",
    bindings: {
      data: [
        "mode <- poolHeatPump.mode (appliance_state, stored as operation_mode)",
        "outdoor_temperature <- poolHeatPump.outdoor_temperature (temperature_outdoor)",
        "power1 <- tasmotaFourRelays.power1 (on_off_state)",
        "power2 <- tasmotaFourRelays.power2 (on_off_state)",
        "power3 <- tasmotaFourRelays.power3 (on_off_state)",
        "setpoint <- poolHeatPump.setpoint (setpoint)",
        "water_temperature <- poolHeatPump.water_temperature (temperature_water)",
      ],
      orders: [
        "power1 <- tasmotaFourRelays.power1 (toggle_power)",
        "power2 <- tasmotaFourRelays.power2 (toggle_power)",
        "power3 <- tasmotaFourRelays.power3 (toggle_power)",
        "setpoint <- poolHeatPump.setpoint (set_setpoint)",
      ],
    },
  },
  {
    name: "camera bound before its moves",
    type: "camera",
    bindings: {
      data: [
        "monitoring <- movingCamera.monitoring (camera_monitoring)",
        "snapshot_url <- movingCamera.snapshot_url (camera_snapshot_url)",
      ],
      orders: ["monitoring <- movingCamera.monitoring (set_camera_monitoring)"],
    },
  },
  {
    name: "television that only switches",
    type: "media_player",
    bindings: {
      data: ["state <- samsungTv.power (on_off_state)"],
      orders: ["state <- samsungTv.power (toggle_power)"],
    },
  },
  {
    name: "dimmable light on a two-channel dimmer, bound before 1.109",
    type: "light_dimmable",
    bindings: {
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
  {
    name: "heater on a Tasmota relay, bound before 1.109",
    type: "heater",
    bindings: { data: ["state <- tasmotaRelay.power1 (on_off_state)"], orders: [] },
  },
  {
    name: "water valve on a relay, bound before 1.109",
    type: "water_valve",
    bindings: { data: ["state <- tasmotaRelay.power1 (on_off_state)"], orders: [] },
  },
  {
    name: "ESPHome relay, bound before 1.109",
    type: "switch",
    bindings: {
      data: ["rele_pompa <- esphomeSwitch.rele_pompa (generic)"],
      orders: ["state <- esphomeSwitch.rele_pompa (toggle_power)"],
    },
  },
  // Spec 263: the first device is used for its measures only, and always on.
  {
    name: "bulb behind its plug, the plug in measures only",
    type: "light_dimmable",
    measuresOnly: ["z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mDimmer.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "state_2 <- z2mDimmer.state (toggle_power)",
      ],
    },
  },
  {
    name: "bulb behind its plug, created with the plug in measures only",
    type: "light_dimmable",
    measuresOnly: ["z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "brightness <- z2mDimmer.brightness (light_brightness)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mDimmer.state (on_off_state)",
      ],
      orders: [
        "brightness <- z2mDimmer.brightness (set_brightness)",
        "state <- z2mDimmer.state (toggle_power)",
      ],
    },
  },
  {
    name: "light on two relays, the first in measures only",
    type: "light_onoff",
    measuresOnly: ["z2mRelayAlwaysOn"],
    bindings: {
      data: [
        "state <- z2mRelayAlwaysOn.state (on_off_state)",
        "state_2 <- z2mRelay.state (on_off_state)",
      ],
      orders: ["state_2 <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "water valve on a relay, behind a plug in measures only",
    type: "water_valve",
    measuresOnly: ["z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mRelay.state (on_off_state)",
      ],
      orders: ["state_2 <- z2mRelay.state (toggle_power)"],
    },
  },
  {
    name: "water heater on a relay, behind a plug in measures only",
    type: "water_heater",
    measuresOnly: ["z2mPlugAlwaysOn"],
    bindings: {
      data: [
        "energy <- z2mPlugAlwaysOn.energy (energy)",
        "power <- z2mPlugAlwaysOn.power (power)",
        "state <- z2mPlugAlwaysOn.state (on_off_state)",
        "state_2 <- z2mRelay.state (on_off_state)",
      ],
      orders: ["state_2 <- z2mRelay.state (toggle_power)"],
    },
  },
];

export const EQUIPMENTS: readonly NetEquipment[] = [...CASES, ...INSTALLED, ...completed(CASES)];

/**
 * « New bindings available » on the equipment's page: points of its devices it
 * could take. An equipment that is not listed is offered nothing.
 */
export const OFFERED_BINDINGS: Record<string, Bindings> = {
  "camera bound before its moves": {
    data: [
      "own_detection <- movingCamera.own_detection (camera_detection_enabled)",
      "presets <- movingCamera.presets (camera_presets)",
    ],
    orders: [
      "own_detection <- movingCamera.own_detection (set_camera_detection_enabled)",
      "preset_delete <- movingCamera.preset_delete (delete_camera_preset)",
      "preset_go <- movingCamera.preset_go (go_to_camera_preset)",
      "preset_save <- movingCamera.preset_save (save_camera_preset)",
      "ptz <- movingCamera.ptz (move_camera)",
    ],
  },
  "television that only switches": {
    data: [
      "input_source <- samsungTv.input_source (media_input)",
      "mute <- samsungTv.mute (media_mute)",
      "picture_mode <- samsungTv.picture_mode (generic)",
      "volume <- samsungTv.volume (media_volume)",
    ],
    orders: [
      "input_source <- samsungTv.input_source (set_input)",
      "mute <- samsungTv.mute (toggle_mute)",
    ],
  },
  "submeter on a clamp and a plug": { data: ["energy <- z2mPlug.energy (energy)"], orders: [] },
  "air conditioner beside its metering plug, created by the API": {
    data: ["power_2 <- z2mPlug.power (power)"],
    orders: [],
  },
  "heater on a Tasmota relay, bound before 1.109": {
    data: [],
    orders: ["state <- tasmotaRelay.power1 (toggle_power)"],
  },
  "water valve on a relay, bound before 1.109": {
    data: [],
    orders: ["state <- tasmotaRelay.power1 (toggle_power)"],
  },
  "water valve on a relay, behind a plug in measures only": {
    data: ["power_on_behavior <- z2mRelay.power_on_behavior (generic)"],
    orders: [],
  },
};
