/**
 * Home battery contract: re-export of the single shared declaration (spec 258),
 * src/shared/home-battery-contract.ts, pure TS bundled by the UI.
 */
export {
  HOME_BATTERY_ALIASES,
  HOME_BATTERY_CATEGORY_ALIASES,
  HOME_BATTERY_LEVEL_CATEGORY,
  HOME_BATTERY_POWER_CATEGORY,
  homeBatteryActivity,
  homeBatteryPowerDevice,
  homeBatteryWatts,
  isHomeBatteryDevice,
  meterReadings,
  isHomeBatteryPower,
  readHomeBattery,
  type HomeBatteryActivity,
  type HomeBatteryReading,
} from "../../../src/shared/home-battery-contract";
