/**
 * Brightness scale: re-export of the single shared implementation, which the
 * core uses too for the `set_brightness` intent (spec 239).
 */

export {
  ZIGBEE_BRIGHTNESS_SCALE,
  brightnessPercent,
  brightnessRaw,
  brightnessScale,
} from "../../../src/shared/brightness";
export type { BrightnessScale } from "../../../src/shared/brightness";
